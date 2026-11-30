import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import {
  canRoleSeeOrder,
  canRoleSetOrderStatus,
  ChatHistory,
  ChatMessageAck,
  chatMessageCreateSchema,
  createOrderSchema,
  kitchenRoom,
  ORDER_CREATE_ROLES,
  Order,
  OrderAck,
  OrderCreatedEvent,
  orderJoinCommandSchema,
  orderRoom,
  orderStatusUpdateCommandSchema,
  OrderStatusUpdatedEvent,
  PresenceEvent,
  PresenceMember,
  PresenceSnapshot,
  restaurantRoom,
  Role,
  RoomAck,
  serviceRoom,
  SocketIdentity,
} from '@restaurant/shared';
import { Server, Socket } from 'socket.io';
import { AuthService } from '../auth/auth.service';
import { OrdersService } from '../orders/orders.service';
import { ChatService } from './chat.service';
import { SocketRateLimiter } from './socket-rate-limiter';

interface IdentifiedSocket extends Socket {
  data: { identity: SocketIdentity };
}

const CHAT_RATE_LIMIT = { limit: 5, windowMs: 5_000 };
const ORDER_RATE_LIMIT = { limit: 10, windowMs: 10_000 };
const MAX_RATE_LIMIT_VIOLATIONS = 5;

function extractClientMessageId(body: unknown): string {
  if (typeof body === 'object' && body !== null && 'clientMessageId' in body) {
    const value = (body as Record<string, unknown>)['clientMessageId'];
    return typeof value === 'string' ? value : '';
  }
  return '';
}

@WebSocketGateway({ cors: { origin: '*' } })
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Server;

  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly chatLimiter = new SocketRateLimiter(CHAT_RATE_LIMIT.limit, CHAT_RATE_LIMIT.windowMs);
  private readonly orderLimiter = new SocketRateLimiter(ORDER_RATE_LIMIT.limit, ORDER_RATE_LIMIT.windowMs);
  private readonly rateLimitViolations = new Map<string, number>();

  constructor(
    private readonly ordersService: OrdersService,
    private readonly authService: AuthService,
    private readonly chatService: ChatService,
  ) {}

  afterInit(server: Server): void {
    // Identity is never trusted from the client: the handshake only carries
    // a JWT issued by POST /auth/login, and the room/role assignment below
    // comes exclusively from what that token's signature verifies to.
    server.use((socket, next) => {
      const token = socket.handshake.auth?.['token'];
      if (typeof token !== 'string' || token.length === 0) {
        next(new Error('missing_token'));
        return;
      }
      this.authService
        .verify(token)
        .then((identity) => {
          (socket as IdentifiedSocket).data.identity = identity;
          next();
        })
        .catch(() => next(new Error('invalid_token')));
    });
  }

  async handleConnection(client: IdentifiedSocket): Promise<void> {
    const { identity } = client.data;

    await client.join(restaurantRoom(identity.restaurantId));
    if (identity.role === Role.Cook || identity.role === Role.Manager) {
      await client.join(kitchenRoom(identity.restaurantId));
    }
    if (identity.role === Role.Waiter || identity.role === Role.Manager) {
      await client.join(serviceRoom(identity.restaurantId));
    }

    const member: PresenceMember = { name: identity.name, role: identity.role };
    const others = this.membersOf(identity.restaurantId, client.id);
    client.emit('presence:snapshot', {
      type: 'presence:snapshot',
      members: others,
    } satisfies PresenceSnapshot);

    // Full resync: runs again on every (re)connection, so a client that was
    // offline gets the current board and the recent chat back in one go.
    const orders = await this.ordersService.findCurrentFor(identity);
    client.emit('orders:snapshot', orders);
    await this.sendHistory(client, restaurantRoom(identity.restaurantId));
    client.to(restaurantRoom(identity.restaurantId)).emit('presence:joined', {
      type: 'presence:joined',
      member,
    } satisfies PresenceEvent);

    this.logger.log(`${identity.name} (${identity.role}) joined restaurant "${identity.restaurantId}"`);
  }

  handleDisconnect(client: IdentifiedSocket): void {
    this.chatLimiter.clear(client.id);
    this.orderLimiter.clear(client.id);
    this.rateLimitViolations.delete(client.id);

    const identity = client.data?.identity;
    if (!identity) {
      return;
    }
    client.to(restaurantRoom(identity.restaurantId)).emit('presence:left', {
      type: 'presence:left',
      member: { name: identity.name, role: identity.role },
    } satisfies PresenceEvent);
    this.logger.log(`${identity.name} (${identity.role}) left restaurant "${identity.restaurantId}"`);
  }

  /**
   * Returns false (and, past a violation threshold, disconnects the abusive
   * socket) once a client exceeds the per-event rate limit — the anti-DDoS
   * counterpart to the HTTP ThrottlerGuard, which doesn't cover Socket.IO.
   */
  private checkRateLimit(client: IdentifiedSocket, limiter: SocketRateLimiter): boolean {
    if (limiter.consume(client.id)) {
      return true;
    }

    const violations = (this.rateLimitViolations.get(client.id) ?? 0) + 1;
    this.rateLimitViolations.set(client.id, violations);
    if (violations >= MAX_RATE_LIMIT_VIOLATIONS) {
      this.logger.warn(`Disconnecting socket ${client.id}: repeated rate-limit violations`);
      client.disconnect(true);
    }
    return false;
  }

  @SubscribeMessage('order:create')
  async handleCreateOrder(
    @ConnectedSocket() client: IdentifiedSocket,
    @MessageBody() body: unknown,
  ): Promise<OrderAck> {
    const { identity } = client.data;
    if (!this.checkRateLimit(client, this.orderLimiter)) {
      return { accepted: false, errorCode: 'rate_limited' };
    }
    if (!ORDER_CREATE_ROLES.includes(identity.role)) {
      return { accepted: false, errorCode: 'forbidden_role' };
    }

    const result = createOrderSchema.safeParse(body);
    if (!result.success) {
      return { accepted: false, errorCode: 'invalid_payload' };
    }

    // restaurantId and waiter come from the handshake identity, never from
    // the message body: a client could otherwise claim any restaurantId and
    // inject orders into a room it was never authorized for.
    const { order, eventId } = await this.ordersService.createFor(result.data, identity);
    const event: OrderCreatedEvent = {
      eventId,
      orderId: order.id,
      restaurantId: order.restaurantId,
      table: order.table,
      items: order.items,
      status: order.status,
      waiter: order.waiter,
      createdBy: identity.name,
      createdAt: order.time,
    };
    await this.emitToVisible(identity, order, 'order:created', event);
    return { accepted: true, orderId: order.id };
  }

  @SubscribeMessage('order:status:update')
  async handleUpdateStatus(
    @ConnectedSocket() client: IdentifiedSocket,
    @MessageBody() body: unknown,
  ): Promise<OrderAck> {
    const { identity } = client.data;
    if (!this.checkRateLimit(client, this.orderLimiter)) {
      return { accepted: false, errorCode: 'rate_limited' };
    }
    const result = orderStatusUpdateCommandSchema.safeParse(body);
    if (!result.success) {
      return { accepted: false, errorCode: 'invalid_payload' };
    }

    const command = result.data;
    if (!canRoleSetOrderStatus(identity.role, command.requestedStatus)) {
      return { accepted: false, errorCode: 'forbidden_role' };
    }

    const update = await this.ordersService.updateStatusIfMatches(
      command.orderId,
      identity,
      command.expectedStatus,
      command.requestedStatus,
    );
    if (!update.ok) {
      return { accepted: false, errorCode: update.errorCode };
    }

    const payload: OrderStatusUpdatedEvent = {
      eventId: update.eventId,
      orderId: update.order.id,
      previousStatus: update.previousStatus,
      status: update.order.status,
      updatedBy: identity.name,
      updatedAt: new Date(),
      order: update.order,
    };
    const eventName = update.order.status === 'cancelled' ? 'order:cancelled' : 'order:status-updated';
    await this.emitToVisible(identity, update.order, eventName, payload);

    return { accepted: true, orderId: update.order.id };
  }

  @SubscribeMessage('order:join')
  async handleJoinOrder(
    @ConnectedSocket() client: IdentifiedSocket,
    @MessageBody() body: unknown,
  ): Promise<RoomAck> {
    const { identity } = client.data;
    const result = orderJoinCommandSchema.safeParse(body);
    if (!result.success) {
      return { accepted: false, errorCode: 'invalid_payload' };
    }

    const order = await this.ordersService.findOneOrNull(result.data.orderId);
    if (!order || !this.ordersService.visibleTo(identity, order)) {
      return { accepted: false, errorCode: 'not_found' };
    }

    await client.join(orderRoom(order.id));
    await this.sendHistory(client, orderRoom(order.id));
    return { accepted: true };
  }

  @SubscribeMessage('chat:message:create')
  async handleChatMessage(
    @ConnectedSocket() client: IdentifiedSocket,
    @MessageBody() body: unknown,
  ): Promise<ChatMessageAck> {
    const { identity } = client.data;
    if (!this.checkRateLimit(client, this.chatLimiter)) {
      return {
        type: 'chat:message:ack',
        clientMessageId: extractClientMessageId(body),
        accepted: false,
        errorCode: 'rate_limited',
      };
    }

    const result = chatMessageCreateSchema.safeParse(body);
    if (!result.success) {
      return {
        type: 'chat:message:ack',
        clientMessageId: extractClientMessageId(body),
        accepted: false,
        errorCode: 'invalid_message',
      };
    }

    const { channelId, content, clientMessageId } = result.data;
    // A room membership check doubles as the access check the brief asks
    // for: general rooms are joined automatically by role, order rooms only
    // via `order:join` (which itself checks restaurant ownership).
    if (!client.rooms.has(channelId)) {
      return { type: 'chat:message:ack', clientMessageId, accepted: false, errorCode: 'forbidden_channel' };
    }

    const message = await this.chatService.save({
      restaurantId: identity.restaurantId,
      channelId,
      author: identity.name, // never taken from the payload
      content,
      clientMessageId,
    });

    this.server.to(channelId).emit('chat:message:created', message);
    return { type: 'chat:message:ack', clientMessageId, accepted: true, messageId: message.messageId };
  }

  /** Sends an order event only to the sockets of the restaurant whose role may see that order. */
  private async emitToVisible(
    identity: SocketIdentity,
    order: Order,
    eventName: string,
    payload: unknown,
  ): Promise<void> {
    const sockets = await this.server.in(restaurantRoom(identity.restaurantId)).fetchSockets();
    for (const socket of sockets) {
      const target = (socket.data as { identity?: SocketIdentity }).identity;
      if (target && canRoleSeeOrder(target, order)) {
        socket.emit(eventName, payload);
      }
    }
  }

  private async sendHistory(client: IdentifiedSocket, channelId: string): Promise<void> {
    const messages = await this.chatService.history(channelId);
    client.emit('chat:history', { type: 'chat:history', channelId, messages } satisfies ChatHistory);
  }

  private membersOf(restaurantId: string, excludeSocketId: string): PresenceMember[] {
    const room = this.server.sockets.adapter.rooms.get(restaurantRoom(restaurantId));
    if (!room) {
      return [];
    }
    const members: PresenceMember[] = [];
    for (const socketId of room) {
      if (socketId === excludeSocketId) {
        continue;
      }
      const socket = this.server.sockets.sockets.get(socketId) as IdentifiedSocket | undefined;
      if (socket?.data.identity) {
        members.push({ name: socket.data.identity.name, role: socket.data.identity.role });
      }
    }
    return members;
  }
}
