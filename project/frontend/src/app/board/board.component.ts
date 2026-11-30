import { DatePipe, NgClass, NgFor, NgIf } from '@angular/common';
import { Component, OnDestroy, OnInit, Signal, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  CreateOrderDto,
  ORDER_CREATE_ROLES,
  Order,
  OrderStatus,
  Role,
  orderTotal,
  canRoleSetOrderStatus,
  orderRoom,
} from '@restaurant/shared';
import { AuthService } from '../auth/auth.service';
import { ChatComponent } from '../chat/chat.component';
import { ConnectionStatus, ConnectionStatusService } from '../orders/connection-status.service';
import { LongPollingOrdersService } from '../orders/long-polling-orders.service';
import { canCancel, nextStatus } from '../orders/next-status';
import { OrderApiService } from '../orders/order-api.service';
import { BOARD_COLUMNS, STATUS_COLORS, advanceActionLabel, elapsedLabel } from '../orders/order-status-meta';
import { PollingOrdersService } from '../orders/polling-orders.service';
import { SseOrdersService } from '../orders/sse-orders.service';
import { RealtimeConnectionService } from '../realtime/realtime-connection.service';

type RefreshMode = 'polling' | 'long-polling' | 'sse' | 'socket.io';
type SidebarTab = 'general' | 'order';

const NOW_TICK_MS = 15_000;
const TOAST_MS = 4_500;

const ROLE_LABELS: Record<Role, string> = {
  [Role.Waiter]: 'Serveur',
  [Role.Cook]: 'Cuisine',
  [Role.Manager]: 'Responsable',
};

const ERROR_LABELS: Record<string, string> = {
  forbidden_role: 'Votre rôle ne permet pas cette action.',
  invalid_payload: 'Données invalides.',
  invalid_transition: 'Cette transition de statut n’est pas autorisée.',
  conflict: 'Quelqu’un a déjà modifié cette commande. Le tableau est à jour.',
  not_found: 'Commande introuvable.',
  rate_limited: 'Trop d’actions en peu de temps. Patientez un instant.',
};

const MODES: { id: RefreshMode; label: string; hint: string }[] = [
  { id: 'socket.io', label: 'Socket.IO', hint: 'Temps réel bidirectionnel (recommandé)' },
  { id: 'sse', label: 'SSE', hint: 'Flux du serveur vers le navigateur' },
  { id: 'long-polling', label: 'Long polling', hint: 'Requête HTTP différée par le serveur' },
  { id: 'polling', label: 'Polling (4 s)', hint: 'Interrogation périodique' },
];

/** Suggestions for the order form; typing one of these names pre-fills its price. */
const MENU: { name: string; price: number }[] = [
  { name: 'Burger végétarien', price: 14.5 },
  { name: 'Burger maison', price: 15.9 },
  { name: 'Salade César', price: 12.5 },
  { name: 'Risotto aux champignons', price: 16 },
  { name: 'Pizza Margherita', price: 11.5 },
  { name: 'Steak frites', price: 18.9 },
  { name: 'Frites', price: 4.5 },
  { name: 'Eau gazeuse', price: 3.5 },
  { name: 'Coca-Cola', price: 3.8 },
  { name: 'Tiramisu', price: 7 },
];

function emptyItem(): CreateOrderDto['items'][number] {
  return { name: '', price: 0, quantity: 1, comment: '' };
}

function emptyOrder(): CreateOrderDto {
  return { restaurantId: 'default', table: 1, items: [emptyItem()] };
}

@Component({
  selector: 'app-board',
  standalone: true,
  imports: [NgFor, NgIf, NgClass, DatePipe, FormsModule, RouterLink, ChatComponent],
  templateUrl: './board.component.html',
})
export class BoardComponent implements OnInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly polling = inject(PollingOrdersService);
  private readonly longPolling = inject(LongPollingOrdersService);
  private readonly sse = inject(SseOrdersService);
  private readonly realtime = inject(RealtimeConnectionService);
  private readonly connectionStatus = inject(ConnectionStatusService);
  private readonly api = inject(OrderApiService);

  readonly columns = BOARD_COLUMNS;
  readonly statusColors = STATUS_COLORS;
  readonly modes = MODES;
  readonly menu = MENU;

  readonly identity = this.auth.identity;
  readonly roleLabel = computed(() => {
    const identity = this.identity();
    return identity ? ROLE_LABELS[identity.role] : '';
  });
  readonly canCreate = computed(() => {
    const identity = this.identity();
    return !!identity && ORDER_CREATE_ROLES.includes(identity.role);
  });

  readonly mode = signal<RefreshMode>('socket.io');
  readonly modeMenuOpen = signal(false);
  readonly now = signal(Date.now());
  private readonly nowTimer = setInterval(() => this.now.set(Date.now()), NOW_TICK_MS);
  private toastTimer?: ReturnType<typeof setTimeout>;

  readonly orders = computed(() => {
    switch (this.mode()) {
      case 'polling':
        return this.polling.orders();
      case 'sse':
        return this.sse.orders();
      case 'socket.io':
        return this.realtime.orders();
      default:
        return this.longPolling.orders();
    }
  });
  readonly totalActive = computed(() => this.orders().length);

  readonly status: Signal<ConnectionStatus> = computed(() =>
    this.mode() === 'socket.io' ? this.realtime.status() : this.connectionStatus.status(),
  );
  readonly statusLabel = computed(() => {
    switch (this.status()) {
      case 'online':
        return 'En direct';
      case 'reconnecting':
        return 'Reconnexion…';
      case 'error':
        return 'Hors ligne';
      default:
        return 'Connexion…';
    }
  });
  readonly statusDotClass = computed(() => {
    switch (this.status()) {
      case 'online':
        return 'bg-success';
      case 'reconnecting':
        return 'bg-warning animate-pulse';
      case 'error':
        return 'bg-error';
      default:
        return 'bg-base-content/30 animate-pulse';
    }
  });
  readonly currentModeLabel = computed(() => MODES.find((m) => m.id === this.mode())?.label ?? '');

  readonly presence = this.realtime.presence;
  readonly sidebarTab = signal<SidebarTab>('general');
  readonly openOrderChatId = signal<string | null>(null);
  readonly orderChatChannel = computed(() => {
    const id = this.openOrderChatId();
    return id ? orderRoom(id) : '';
  });
  readonly openOrderChatTable = computed(() => {
    const id = this.openOrderChatId();
    const order = this.orders().find((o) => o.id === id);
    return order ? `Table ${order.table}` : 'Commande';
  });

  readonly showCreateForm = signal(false);
  readonly creating = signal(false);
  readonly toast = signal<{ kind: 'error' | 'success'; text: string } | null>(null);
  newOrder = emptyOrder();
  readonly busyOrderIds = signal<ReadonlySet<string>>(new Set());

  constructor() {
    effect(() => {
      if (this.realtime.authFailed()) {
        this.signOut();
      }
    });

    effect(() => {
      const mode = this.mode();
      const loggedIn = this.auth.token() !== null;
      // Restart on every mode change so each service picks up the current
      // JWT; REST/SSE modes only run for a logged-in user.
      this.polling.stop();
      this.longPolling.stop();
      this.sse.stop();
      if (!loggedIn) {
        return;
      }

      if (mode === 'polling') {
        this.polling.start();
      } else if (mode === 'sse') {
        void this.sse.start();
      } else if (mode === 'long-polling') {
        this.longPolling.start();
      }
      // 'socket.io' mode reads the connection opened in ngOnInit.
    });
  }

  ngOnInit(): void {
    const token = this.auth.token();
    const identity = this.auth.identity();
    if (token && identity) {
      // The socket stays connected in every mode: it carries the chat and the
      // presence list even when the board is fed by polling or SSE.
      this.realtime.connect(token, identity);
    }
  }

  ngOnDestroy(): void {
    this.polling.stop();
    this.longPolling.stop();
    this.sse.stop();
    this.realtime.disconnect();
    clearInterval(this.nowTimer);
    clearTimeout(this.toastTimer);
  }

  signOut(): void {
    this.auth.logout();
    void this.router.navigateByUrl('/login');
  }

  selectMode(mode: RefreshMode): void {
    this.mode.set(mode);
    this.modeMenuOpen.set(false);
  }

  ordersByStatus(status: OrderStatus): Order[] {
    return this.orders().filter((order) => order.status === status);
  }

  elapsed(order: Order): string {
    return elapsedLabel(order.time, this.now());
  }

  total(order: Order): number {
    return orderTotal(order.items);
  }

  itemCount(order: Order): number {
    return order.items.reduce((sum, item) => sum + item.quantity, 0);
  }

  formTotal(): number {
    return orderTotal(this.newOrder.items.filter((item) => item.price > 0 && item.quantity > 0));
  }

  trackByIndex(index: number): number {
    return index;
  }

  addItem(): void {
    this.newOrder.items = [...this.newOrder.items, emptyItem()];
  }

  removeItem(index: number): void {
    if (this.newOrder.items.length > 1) {
      this.newOrder.items = this.newOrder.items.filter((_, i) => i !== index);
    }
  }

  /** Picking a menu suggestion fills the price when none was typed yet. */
  onItemNameChange(index: number): void {
    const item = this.newOrder.items[index];
    const suggestion = MENU.find((entry) => entry.name.toLowerCase() === item.name.trim().toLowerCase());
    if (suggestion && !item.price) {
      item.price = suggestion.price;
    }
  }

  advanceLabel(order: Order): string | null {
    return advanceActionLabel(order.status);
  }

  canAdvance(order: Order): boolean {
    const next = nextStatus(order.status);
    const identity = this.identity();
    return next !== null && !!identity && canRoleSetOrderStatus(identity.role, next);
  }

  canCancelOrder(order: Order): boolean {
    const identity = this.identity();
    return canCancel(order.status) && !!identity && canRoleSetOrderStatus(identity.role, 'cancelled');
  }

  isBusy(order: Order): boolean {
    return this.busyOrderIds().has(order.id);
  }

  async advanceStatus(order: Order): Promise<void> {
    const target = nextStatus(order.status);
    if (target) {
      await this.applyStatus(order, target);
    }
  }

  async cancelOrder(order: Order): Promise<void> {
    await this.applyStatus(order, 'cancelled');
  }

  async openOrderChat(order: Order): Promise<void> {
    try {
      const ack = await this.realtime.joinOrderRoom(order.id);
      if (ack.accepted) {
        this.openOrderChatId.set(order.id);
        this.sidebarTab.set('order');
      } else {
        this.showToast('error', this.errorText(ack.errorCode));
      }
    } catch {
      this.showToast('error', 'Connexion au chat impossible pour le moment.');
    }
  }

  closeOrderChat(): void {
    this.openOrderChatId.set(null);
    this.sidebarTab.set('general');
  }

  openCreateForm(): void {
    this.newOrder = emptyOrder();
    this.showCreateForm.set(true);
  }

  async createOrder(): Promise<void> {
    this.creating.set(true);
    try {
      if (this.mode() === 'socket.io') {
        const ack = await this.realtime.createOrder(this.newOrder);
        if (!ack.accepted) {
          throw new Error(ack.errorCode);
        }
      } else {
        await this.api.createOrder(this.newOrder);
      }
      this.showCreateForm.set(false);
      this.showToast('success', `Commande créée pour la table ${this.newOrder.table}.`);
    } catch (error) {
      const code = error instanceof Error ? error.message : undefined;
      this.showToast('error', code && ERROR_LABELS[code] ? ERROR_LABELS[code] : 'La création de la commande a échoué. Vérifiez les champs.');
    } finally {
      this.creating.set(false);
    }
  }

  dismissToast(): void {
    clearTimeout(this.toastTimer);
    this.toast.set(null);
  }

  private async applyStatus(order: Order, status: OrderStatus): Promise<void> {
    this.setBusy(order.id, true);
    try {
      if (this.mode() === 'socket.io') {
        const ack = await this.realtime.updateOrderStatus({
          orderId: order.id,
          expectedStatus: order.status,
          requestedStatus: status,
        });
        if (!ack.accepted) {
          this.showToast('error', this.errorText(ack.errorCode));
        }
      } else {
        await this.api.updateOrderStatus(order.id, status);
      }
    } catch {
      this.showToast('error', 'La mise à jour du statut a échoué.');
    } finally {
      this.setBusy(order.id, false);
    }
  }

  private setBusy(id: string, busy: boolean): void {
    this.busyOrderIds.update((current) => {
      const next = new Set(current);
      if (busy) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }

  private errorText(code?: string): string {
    return (code && ERROR_LABELS[code]) || 'Action refusée par le serveur.';
  }

  private showToast(kind: 'error' | 'success', text: string): void {
    clearTimeout(this.toastTimer);
    this.toast.set({ kind, text });
    this.toastTimer = setTimeout(() => this.toast.set(null), TOAST_MS);
  }
}
