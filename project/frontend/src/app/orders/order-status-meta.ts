import { OrderStatus } from '@restaurant/shared';

export const BOARD_COLUMNS: { status: OrderStatus; label: string }[] = [
  { status: 'to_validate', label: 'À valider' },
  { status: 'validated', label: 'Validée' },
  { status: 'in_progress', label: 'En préparation' },
  { status: 'ready', label: 'Prête' },
];

export const STATUS_COLORS: Record<OrderStatus, string> = {
  to_validate: '#f59e0b',
  validated: '#3b82f6',
  in_progress: '#8b5cf6',
  ready: '#10b981',
  served: '#6b7280',
  cancelled: '#ef4444',
};

const ADVANCE_ACTION_LABELS: Partial<Record<OrderStatus, string>> = {
  to_validate: 'Valider',
  validated: 'Envoyer en cuisine',
  in_progress: 'Marquer prête',
  ready: 'Marquer servie',
};

export function advanceActionLabel(status: OrderStatus): string | null {
  return ADVANCE_ACTION_LABELS[status] ?? null;
}

export function elapsedLabel(time: Date, now: number): string {
  const minutes = Math.max(0, Math.floor((now - time.getTime()) / 60000));
  if (minutes < 1) {
    return "à l'instant";
  }
  if (minutes < 60) {
    return `il y a ${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  return `il y a ${hours} h ${minutes % 60}`;
}
