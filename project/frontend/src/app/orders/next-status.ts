import { isValidOrderTransition, OrderStatus } from '@restaurant/shared';

const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  to_validate: 'validated',
  validated: 'in_progress',
  in_progress: 'ready',
  ready: 'served',
};

export function nextStatus(status: OrderStatus): OrderStatus | null {
  return NEXT_STATUS[status] ?? null;
}

export function canCancel(status: OrderStatus): boolean {
  return isValidOrderTransition(status, 'cancelled');
}
