import { BadRequestException, ForbiddenException, Injectable, MessageEvent, NotFoundException } from '@nestjs/common';
import { OrderEventType, OrderStatus as PrismaOrderStatus, Prisma } from '@prisma/client';
import {
  ACTIVE_ORDER_STATUSES,
  AuthIdentity,
  canRoleSeeOrder,
  canRoleSetOrderStatus,
  CreateOrderDto,
  isValidOrderTransition,
  ORDER_CREATE_ROLES,
  Order,
  OrderEvent,
  OrderSseEventName,
  OrdersListResponse,
  OrderStatus,
  OrderUpdatesResponse,
} from '@restaurant/shared';
import { Observable } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { OrderEventsEmitter } from './order-events.emitter';

type PrismaOrder = Prisma.OrderGetPayload<{ include: { items: true } }>;
const WITH_ITEMS = { items: { orderBy: { id: 'asc' } } } satisfies Prisma.OrderInclude;

const CURRENT_STATUSES = ACTIVE_ORDER_STATUSES as PrismaOrderStatus[];
const LONG_POLL_TIMEOUT_MS = 25_000;

export type CreateOrderResult = { order: Order; eventId: number };

export type UpdateStatusResult =
  | { ok: true; order: Order; previousStatus: OrderStatus; eventId: number }
  | { ok: false; errorCode: 'not_found' | 'conflict' | 'invalid_transition' };

function toOrder(order: PrismaOrder): Order {
  return {
    id: order.id,
    restaurantId: order.restaurantId,
    table: order.table,
    waiter: order.waiter,
    status: order.status,
    time: order.time,
    items: order.items.map((item) => ({
      name: item.name,
      price: item.price,
      quantity: item.quantity,
      comment: item.comment ?? undefined,
    })),
  };
}

function toSseEventName(event: OrderEvent): OrderSseEventName {
  if (event.type === 'created') {
    return 'order:created';
  }
  return event.order.status === 'cancelled' ? 'order:cancelled' : 'order:status-updated';
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orderEvents: OrderEventsEmitter,
  ) {}

  /**
   * restaurantId and waiter always come from the authenticated identity:
   * whatever the client put in the body is ignored. Role is checked by the
   * callers (REST: `create`, Socket.IO: the gateway).
   */
  async createFor(dto: CreateOrderDto, identity: AuthIdentity): Promise<CreateOrderResult> {
    const { created, eventId } = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          restaurantId: identity.restaurantId,
          table: dto.table,
          waiter: identity.name,
          items: {
            create: dto.items.map((item) => ({
              name: item.name,
              price: item.price,
              quantity: item.quantity,
              comment: item.comment || null,
            })),
          },
        },
        include: WITH_ITEMS,
      });
      const event = await tx.orderEvent.create({
        data: { orderId: order.id, type: OrderEventType.created },
      });
      return { created: order, eventId: event.id };
    });
    this.orderEvents.notify();
    return { order: toOrder(created), eventId };
  }

  async create(dto: CreateOrderDto, identity: AuthIdentity): Promise<Order> {
    if (!ORDER_CREATE_ROLES.includes(identity.role)) {
      throw new ForbiddenException('forbidden_role');
    }
    return (await this.createFor(dto, identity)).order;
  }

  async updateStatus(id: string, status: OrderStatus, identity: AuthIdentity): Promise<Order> {
    if (!canRoleSetOrderStatus(identity.role, status)) {
      throw new ForbiddenException('forbidden_role');
    }
    const order = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.order.findUnique({ where: { id }, include: WITH_ITEMS });
      if (!existing || !this.visibleTo(identity, toOrder(existing))) {
        throw new NotFoundException(`Order ${id} not found`);
      }
      if (!isValidOrderTransition(existing.status, status)) {
        throw new BadRequestException(`invalid_transition: ${existing.status} -> ${status}`);
      }
      const updated = await tx.order.update({
        where: { id },
        data: { status: status as PrismaOrderStatus },
        include: WITH_ITEMS,
      });
      await tx.orderEvent.create({
        data: { orderId: id, type: OrderEventType.status_updated },
      });
      return updated;
    });
    this.orderEvents.notify();
    return toOrder(order);
  }

  /**
   * Socket.IO variant: the caller supplies the status it last saw
   * (`expectedStatus`) so two clients racing to move the same order can't
   * silently clobber each other, and `restaurantId` so a client can never
   * touch another restaurant's order even if it guesses a valid orderId.
   */
  async updateStatusIfMatches(
    orderId: string,
    identity: AuthIdentity,
    expectedStatus: OrderStatus,
    requestedStatus: OrderStatus,
  ): Promise<UpdateStatusResult> {
    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.order.findUnique({ where: { id: orderId }, include: WITH_ITEMS });
      if (!existing || !this.visibleTo(identity, toOrder(existing))) {
        return { ok: false, errorCode: 'not_found' } as const;
      }
      if (existing.status !== expectedStatus) {
        return { ok: false, errorCode: 'conflict' } as const;
      }
      if (!isValidOrderTransition(existing.status, requestedStatus)) {
        return { ok: false, errorCode: 'invalid_transition' } as const;
      }
      const updated = await tx.order.update({
        where: { id: orderId },
        data: { status: requestedStatus as PrismaOrderStatus },
        include: WITH_ITEMS,
      });
      const createdEvent = await tx.orderEvent.create({
        data: { orderId, type: OrderEventType.status_updated },
      });
      return {
        ok: true,
        order: toOrder(updated),
        previousStatus: existing.status,
        eventId: createdEvent.id,
      } as const;
    });

    if (result.ok) {
      this.orderEvents.notify();
    }
    return result;
  }

  async findCurrent(identity: AuthIdentity): Promise<OrdersListResponse> {
    const [orders, lastEventId] = await Promise.all([
      this.findCurrentFor(identity),
      this.getLastEventId(identity.restaurantId),
    ]);
    return { orders, lastEventId };
  }

  async findCurrentFor(identity: AuthIdentity): Promise<Order[]> {
    const orders = await this.prisma.order.findMany({
      where: { restaurantId: identity.restaurantId, status: { in: CURRENT_STATUSES } },
      orderBy: { time: 'asc' },
      include: WITH_ITEMS,
    });
    return orders.map(toOrder).filter((order) => this.visibleTo(identity, order));
  }

  async findOne(id: string, identity: AuthIdentity): Promise<Order> {
    const found = await this.prisma.order.findUnique({ where: { id }, include: WITH_ITEMS });
    const order = found ? toOrder(found) : null;
    if (!order || !this.visibleTo(identity, order)) {
      throw new NotFoundException(`Order ${id} not found`);
    }
    return order;
  }

  /** Same restaurant AND allowed by the role's visibility rule. */
  visibleTo(identity: AuthIdentity, order: Order): boolean {
    return order.restaurantId === identity.restaurantId && canRoleSeeOrder(identity, order);
  }

  async findOneOrNull(id: string): Promise<Order | null> {
    const order = await this.prisma.order.findUnique({ where: { id }, include: WITH_ITEMS });
    return order ? toOrder(order) : null;
  }

  async waitForUpdates(after: number, identity: AuthIdentity): Promise<OrderUpdatesResponse> {
    const deadline = Date.now() + LONG_POLL_TIMEOUT_MS;

    while (Date.now() < deadline) {
      const events = await this.getEventsSince(after, identity);
      if (events.length > 0) {
        return { events, lastEventId: events[events.length - 1].eventId };
      }
      await this.orderEvents.waitForNext(deadline - Date.now());
    }

    return { events: [], lastEventId: after };
  }

  streamEvents(after: number, identity: AuthIdentity): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      let cursor = after;

      const pushNewEvents = async (): Promise<void> => {
        try {
          const events = await this.getEventsSince(cursor, identity);
          for (const event of events) {
            cursor = event.eventId;
            subscriber.next({
              id: String(event.eventId),
              type: toSseEventName(event),
              data: event.order,
            });
          }
        } catch (error) {
          subscriber.error(error);
        }
      };

      const onEvent = () => {
        void pushNewEvents();
      };

      void pushNewEvents();
      this.orderEvents.subscribe(onEvent);

      return () => {
        this.orderEvents.unsubscribe(onEvent);
      };
    });
  }

  private async getLastEventId(restaurantId: string): Promise<number> {
    const lastEvent = await this.prisma.orderEvent.findFirst({
      where: { order: { restaurantId } },
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    return lastEvent?.id ?? 0;
  }

  private async getEventsSince(after: number, identity: AuthIdentity): Promise<OrderEvent[]> {
    const events = await this.prisma.orderEvent.findMany({
      where: { id: { gt: after }, order: { restaurantId: identity.restaurantId } },
      orderBy: { id: 'asc' },
      include: { order: { include: WITH_ITEMS } },
    });
    return events
      .map((event) => ({
        eventId: event.id,
        type: event.type,
        order: toOrder(event.order),
        createdAt: event.createdAt,
      }))
      .filter((event) => canRoleSeeOrder(identity, event.order));
  }
}
