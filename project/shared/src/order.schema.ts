import { z } from 'zod';
import { Role } from './role.enum';

export const orderStatusValues = [
  'to_validate',
  'validated',
  'in_progress',
  'ready',
  'served',
  'cancelled',
] as const;

export const orderStatusSchema = z.enum(orderStatusValues);
export type OrderStatus = z.infer<typeof orderStatusSchema>;

export const ACTIVE_ORDER_STATUSES: OrderStatus[] = [
  'to_validate',
  'validated',
  'in_progress',
  'ready',
];

/**
 * Order lifecycle from the README state diagram. The server is the authority
 * on these transitions; the front reuses them only to decide which buttons
 * to show.
 */
export const ORDER_STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  to_validate: ['validated', 'cancelled'],
  validated: ['in_progress', 'cancelled'],
  in_progress: ['ready'],
  ready: ['served'],
  served: [],
  cancelled: [],
};

export function isValidOrderTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_STATUS_TRANSITIONS[from].includes(to);
}

/**
 * Who may request each target status. README leaves the ownership of
 * to_validate -> validated and served/cancelled open; our reading of the
 * "Rôles proposés" table: front-of-house (waiter/manager) accepts and closes
 * out orders, back-of-house (cook/manager) cooks them.
 */
export const ORDER_STATUS_ROLES: Partial<Record<OrderStatus, Role[]>> = {
  validated: [Role.Waiter, Role.Manager],
  in_progress: [Role.Cook, Role.Manager],
  ready: [Role.Cook, Role.Manager],
  served: [Role.Waiter, Role.Manager],
  cancelled: [Role.Waiter, Role.Manager],
};

export const ORDER_CREATE_ROLES: Role[] = [Role.Waiter, Role.Manager];

export function canRoleSetOrderStatus(role: Role, status: OrderStatus): boolean {
  return (ORDER_STATUS_ROLES[status] ?? []).includes(role);
}

/**
 * README roles table: a waiter sees the orders of their own tables, the
 * kitchen sees validated orders onwards, a manager sees everything. Applied
 * by the server on every channel (REST, long polling, SSE, Socket.IO).
 */
const KITCHEN_VISIBLE_STATUSES: OrderStatus[] = ['validated', 'in_progress', 'ready', 'served', 'cancelled'];

export function canRoleSeeOrder(
  identity: { name: string; role: Role },
  order: { waiter: string; status: OrderStatus },
): boolean {
  switch (identity.role) {
    case Role.Manager:
      return true;
    case Role.Waiter:
      return order.waiter === identity.name;
    case Role.Cook:
      return KITCHEN_VISIBLE_STATUSES.includes(order.status);
    default:
      return false;
  }
}

/** One line of an order: what the customer asked for (e.g. "Burger végétarien", 2, "sans oignons"). */
export const orderItemSchema = z.object({
  name: z.string().trim().min(1).max(80),
  price: z.number().positive(),
  quantity: z.number().int().positive().max(99),
  comment: z.string().trim().max(200).optional(),
});
export type OrderItem = z.infer<typeof orderItemSchema>;

export const orderItemsSchema = z.array(orderItemSchema).min(1).max(30);

export function orderTotal(items: readonly OrderItem[]): number {
  return Math.round(items.reduce((sum, item) => sum + item.price * item.quantity, 0) * 100) / 100;
}

export const DEFAULT_RESTAURANT_ID = 'default';

export const createOrderSchema = z.object({
  restaurantId: z.string().min(1).default(DEFAULT_RESTAURANT_ID),
  table: z.number().int().positive(),
  /** Ignored by the server: the waiter is always the authenticated identity. */
  waiter: z.string().min(1).optional(),
  items: orderItemsSchema,
  clientOrderId: z.string().optional(),
});
export type CreateOrderDto = z.infer<typeof createOrderSchema>;

export const orderSchema = z.object({
  id: z.string(),
  restaurantId: z.string(),
  table: z.number().int().positive(),
  waiter: z.string(),
  status: orderStatusSchema,
  items: orderItemsSchema,
  time: z.coerce.date(),
});
export type Order = z.infer<typeof orderSchema>;

export const ordersSnapshotSchema = z.array(orderSchema);
export type OrdersSnapshot = z.infer<typeof ordersSnapshotSchema>;

export const orderEventTypeValues = ['created', 'status_updated'] as const;
export const orderEventTypeSchema = z.enum(orderEventTypeValues);
export type OrderEventType = z.infer<typeof orderEventTypeSchema>;

export const orderEventSchema = z.object({
  eventId: z.number().int(),
  type: orderEventTypeSchema,
  order: orderSchema,
  createdAt: z.coerce.date(),
});
export type OrderEvent = z.infer<typeof orderEventSchema>;

export const ordersListResponseSchema = z.object({
  orders: z.array(orderSchema),
  lastEventId: z.number().int(),
});
export type OrdersListResponse = z.infer<typeof ordersListResponseSchema>;

export const orderUpdatesResponseSchema = z.object({
  events: z.array(orderEventSchema),
  lastEventId: z.number().int(),
});
export type OrderUpdatesResponse = z.infer<typeof orderUpdatesResponseSchema>;

export const orderUpdatesQuerySchema = z.object({
  after: z.coerce.number().int().nonnegative().default(0),
});
export type OrderUpdatesQuery = z.infer<typeof orderUpdatesQuerySchema>;

export const updateOrderStatusSchema = z.object({
  status: orderStatusSchema,
});
export type UpdateOrderStatusDto = z.infer<typeof updateOrderStatusSchema>;

export const orderSseEventNameValues = [
  'order:created',
  'order:status-updated',
  'order:cancelled',
] as const;
export const orderSseEventNameSchema = z.enum(orderSseEventNameValues);
export type OrderSseEventName = z.infer<typeof orderSseEventNameSchema>;

/**
 * Socket.IO command: the client proposes a transition from the status it
 * last saw (`expectedStatus`). The server rejects the transition (errorCode
 * "conflict") if the order has since moved on, so two cooks racing to
 * update the same order can't silently overwrite each other.
 */
export const orderStatusUpdateCommandSchema = z.object({
  orderId: z.string().min(1),
  expectedStatus: orderStatusSchema,
  requestedStatus: orderStatusSchema,
});
export type OrderStatusUpdateCommand = z.infer<typeof orderStatusUpdateCommandSchema>;

/** Event published by the server once `order:create` has been accepted. */
export const orderCreatedEventSchema = z.object({
  eventId: z.number().int(),
  orderId: z.string(),
  restaurantId: z.string(),
  table: z.number().int().positive(),
  items: orderItemsSchema,
  status: orderStatusSchema,
  waiter: z.string(),
  createdBy: z.string(),
  createdAt: z.coerce.date(),
});
export type OrderCreatedEvent = z.infer<typeof orderCreatedEventSchema>;

export const orderStatusUpdatedEventSchema = z.object({
  eventId: z.number().int(),
  orderId: z.string(),
  previousStatus: orderStatusSchema,
  status: orderStatusSchema,
  updatedBy: z.string(),
  updatedAt: z.coerce.date(),
  /** Full order after the change, so a client that did not know it yet (e.g. the kitchen after validation) can add it. */
  order: orderSchema.optional(),
});
export type OrderStatusUpdatedEvent = z.infer<typeof orderStatusUpdatedEventSchema>;

export const orderAckSchema = z.object({
  accepted: z.boolean(),
  orderId: z.string().optional(),
  errorCode: z.string().optional(),
});
export type OrderAck = z.infer<typeof orderAckSchema>;
