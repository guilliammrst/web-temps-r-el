import { Injectable, computed, signal } from '@angular/core';
import {
  ACTIVE_ORDER_STATUSES,
  ChatMessageAck,
  chatHistorySchema,
  ChatMessageCreated,
  chatMessageAckSchema,
  chatMessageCreatedSchema,
  chatMessageCreateSchema,
  CreateOrderDto,
  Order,
  OrderAck,
  orderAckSchema,
  orderJoinCommandSchema,
  orderCreatedEventSchema,
  orderSchema,
  ordersSnapshotSchema,
  OrderStatusUpdateCommand,
  OrderStatusUpdatedEvent,
  orderStatusUpdatedEventSchema,
  presenceEventSchema,
  presenceSnapshotSchema,
  PresenceMember,
  restaurantRoom,
  RoomAck,
  roomAckSchema,
  SocketIdentity,
  createOrderSchema,
  orderStatusUpdateCommandSchema,
} from '@restaurant/shared';
import { io, Socket } from 'socket.io-client';
import type { ZodType, ZodTypeDef } from 'zod';
import { ConnectionStatus } from '../orders/connection-status.service';

const SOCKET_URL = 'http://localhost:3847';

export interface ChatMessageView {
  messageId: string;
  channelId: string;
  author: string;
  content: string;
  createdAt: Date;
  self: boolean;
}

@Injectable({ providedIn: 'root' })
export class RealtimeConnectionService {
  readonly status = signal<ConnectionStatus>('connecting');
  readonly orders = signal<Order[]>([]);
  readonly presence = signal<PresenceMember[]>([]);
  readonly messagesByChannel = signal<Record<string, ChatMessageView[]>>({});

  private readonly identitySignal = signal<SocketIdentity | undefined>(undefined);
  readonly restaurantChannel = computed(() => {
    const identity = this.identitySignal();
    return identity ? restaurantRoom(identity.restaurantId) : '';
  });

  private socket?: Socket;
  /** Order chat rooms to re-join after a reconnection (rooms are lost with the socket). */
  private readonly joinedOrderRooms = new Set<string>();
  readonly authFailed = signal(false);

  connect(token: string, identity: SocketIdentity): void {
    this.disconnect();
    this.authFailed.set(false);
    this.identitySignal.set(identity);
    this.status.set('connecting');

    // The server derives name/role/restaurantId from the JWT itself; the
    // `identity` argument here is only used to render the UI optimistically
    // and to tag messages as "self" — it is never sent to the server.
    const socket = io(SOCKET_URL, { auth: { token } });
    this.socket = socket;

    socket.on('connect', () => {
      this.status.set('online');
      // On reconnection the server re-sends the board, presence and chat
      // history of the restaurant; order chat rooms must be re-joined.
      for (const orderId of this.joinedOrderRooms) {
        void this.joinOrderRoom(orderId);
      }
    });
    socket.on('disconnect', () => this.status.set('reconnecting'));
    socket.on('connect_error', (error) => {
      this.status.set('error');
      if (error.message === 'invalid_token' || error.message === 'missing_token') {
        // Expired or rejected JWT: the board sends the user back to the login page.
        this.authFailed.set(true);
        socket.close();
      }
    });

    socket.on('orders:snapshot', (payload: unknown) => {
      this.orders.set(ordersSnapshotSchema.parse(payload));
    });
    socket.on('order:created', (payload: unknown) => {
      const event = orderCreatedEventSchema.parse(payload);
      this.upsertOrder({
        id: event.orderId,
        restaurantId: event.restaurantId,
        table: event.table,
        waiter: event.waiter,
        status: event.status,
        items: event.items,
        time: event.createdAt,
      });
    });
    socket.on('order:status-updated', (payload: unknown) => {
      this.applyStatusEvent(orderStatusUpdatedEventSchema.parse(payload));
    });
    socket.on('order:cancelled', (payload: unknown) => {
      this.applyStatusEvent(orderStatusUpdatedEventSchema.parse(payload));
    });
    socket.on('chat:history', (payload: unknown) => {
      const history = chatHistorySchema.parse(payload);
      this.messagesByChannel.update((byChannel) => ({
        ...byChannel,
        [history.channelId]: history.messages.map((message) => this.toView(message, identity.name)),
      }));
    });

    socket.on('presence:snapshot', (payload: unknown) => {
      this.presence.set(presenceSnapshotSchema.parse(payload).members);
    });
    socket.on('presence:joined', (payload: unknown) => {
      const event = presenceEventSchema.parse(payload);
      this.presence.update((members) => [...members, event.member]);
    });
    socket.on('presence:left', (payload: unknown) => {
      const event = presenceEventSchema.parse(payload);
      this.presence.update((members) =>
        members.filter((m) => !(m.name === event.member.name && m.role === event.member.role)),
      );
    });

    socket.on('chat:message:created', (payload: unknown) => {
      const message = chatMessageCreatedSchema.parse(payload);
      this.messagesByChannel.update((byChannel) => {
        const existing = byChannel[message.channelId] ?? [];
        if (existing.some((m) => m.messageId === message.messageId)) {
          return byChannel; // duplicate after a reconnection
        }
        return {
          ...byChannel,
          [message.channelId]: [...existing, this.toView(message, identity.name)],
        };
      });
    });
  }

  private toView(message: ChatMessageCreated, selfName: string): ChatMessageView {
    return {
      messageId: message.messageId,
      channelId: message.channelId,
      author: message.author,
      content: message.content,
      createdAt: message.createdAt,
      self: message.author === selfName,
    };
  }

  disconnect(): void {
    this.socket?.close();
    this.socket = undefined;
    this.joinedOrderRooms.clear();
    this.identitySignal.set(undefined);
    this.orders.set([]);
    this.presence.set([]);
    this.messagesByChannel.set({});
    this.status.set('connecting');
  }

  createOrder(dto: CreateOrderDto): Promise<OrderAck> {
    return this.emitAck('order:create', createOrderSchema.parse(dto), orderAckSchema);
  }

  updateOrderStatus(command: OrderStatusUpdateCommand): Promise<OrderAck> {
    return this.emitAck(
      'order:status:update',
      orderStatusUpdateCommandSchema.parse(command),
      orderAckSchema,
    );
  }

  async joinOrderRoom(orderId: string): Promise<RoomAck> {
    const ack = await this.emitAck('order:join', orderJoinCommandSchema.parse({ orderId }), roomAckSchema);
    if (ack.accepted) {
      this.joinedOrderRooms.add(orderId);
    } else {
      this.joinedOrderRooms.delete(orderId);
    }
    return ack;
  }

  sendChatMessage(channelId: string, content: string): Promise<ChatMessageAck> {
    return this.emitAck(
      'chat:message:create',
      chatMessageCreateSchema.parse({
        type: 'chat:message:create',
        clientMessageId: crypto.randomUUID(),
        channelId,
        content,
      }),
      chatMessageAckSchema,
    );
  }

  private emitAck<T>(event: string, payload: unknown, ackSchema: ZodType<T, ZodTypeDef, unknown>): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.socket) {
        reject(new Error('Not connected'));
        return;
      }
      this.socket.emit(event, payload, (ack: unknown) => {
        const parsed = ackSchema.safeParse(ack);
        if (parsed.success) {
          resolve(parsed.data);
        } else {
          reject(new Error('Invalid ack from server'));
        }
      });
    });
  }

  private upsertOrder(order: Order): void {
    const byId = new Map(this.orders().map((existing) => [existing.id, existing]));
    if (ACTIVE_ORDER_STATUSES.includes(order.status)) {
      byId.set(order.id, order);
    } else {
      byId.delete(order.id);
    }
    this.orders.set([...byId.values()].sort((a, b) => a.time.getTime() - b.time.getTime()));
  }

  private applyStatusEvent(event: OrderStatusUpdatedEvent): void {
    const known = this.orders().find((order) => order.id === event.orderId);
    if (event.order) {
      this.upsertOrder(event.order);
    } else if (known) {
      this.upsertOrder({ ...known, status: event.status });
    }
  }
}
