import { Injectable, signal } from '@angular/core';

export type ConnectionStatus = 'connecting' | 'online' | 'reconnecting' | 'error';

export function connectionStatusBadgeClass(status: ConnectionStatus): string {
  switch (status) {
    case 'online':
      return 'badge-success';
    case 'reconnecting':
      return 'badge-warning';
    case 'error':
      return 'badge-error';
    default:
      return 'badge-ghost';
  }
}

@Injectable({ providedIn: 'root' })
export class ConnectionStatusService {
  readonly status = signal<ConnectionStatus>('connecting');

  setOnline(): void {
    this.status.set('online');
  }

  setReconnecting(): void {
    this.status.set('reconnecting');
  }

  setError(): void {
    this.status.set('error');
  }
}
