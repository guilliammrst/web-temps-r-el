import { Injectable, signal } from '@angular/core';
import { ACTIVE_ORDER_STATUSES, Order, orderSchema } from '@restaurant/shared';
import { AuthService } from '../auth/auth.service';
import { ConnectionStatusService } from './connection-status.service';
import { API_BASE_URL, OrderApiService } from './order-api.service';

const SSE_EVENT_NAMES = ['order:created', 'order:status-updated', 'order:cancelled'];

@Injectable({ providedIn: 'root' })
export class SseOrdersService {
  readonly orders = signal<Order[]>([]);
  private eventSource?: EventSource;
  private running = false;

  constructor(
    private readonly api: OrderApiService,
    private readonly connectionStatus: ConnectionStatusService,
    private readonly auth: AuthService,
  ) {}

  async start(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;

    try {
      const { orders } = await this.api.getCurrentOrders();
      this.orders.set(orders);
    } catch {
      this.connectionStatus.setError();
    }

    if (!this.running) {
      return;
    }

    const eventSource = new EventSource(
      `${API_BASE_URL}/orders/stream?access_token=${encodeURIComponent(this.auth.token() ?? '')}`,
    );
    this.eventSource = eventSource;

    eventSource.onopen = () => this.connectionStatus.setOnline();
    eventSource.onerror = () => {
      if (this.running) {
        this.connectionStatus.setReconnecting();
      }
    };

    for (const eventName of SSE_EVENT_NAMES) {
      eventSource.addEventListener(eventName, (event) => this.upsertOrder(event as MessageEvent<string>));
    }
  }

  stop(): void {
    this.running = false;
    this.eventSource?.close();
    this.eventSource = undefined;
  }

  private upsertOrder(event: MessageEvent<string>): void {
    let order: Order;
    try {
      order = orderSchema.parse(JSON.parse(event.data));
    } catch {
      return;
    }
    const byId = new Map(this.orders().map((existing) => [existing.id, existing]));
    if (ACTIVE_ORDER_STATUSES.includes(order.status)) {
      byId.set(order.id, order);
    } else {
      byId.delete(order.id);
    }
    this.orders.set([...byId.values()].sort((a, b) => a.time.getTime() - b.time.getTime()));
  }
}
