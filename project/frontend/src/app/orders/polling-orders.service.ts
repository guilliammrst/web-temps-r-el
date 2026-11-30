import { Injectable, signal } from '@angular/core';
import { Order } from '@restaurant/shared';
import { ConnectionStatusService } from './connection-status.service';
import { OrderApiService } from './order-api.service';

const POLL_INTERVAL_MS = 4000;

@Injectable({ providedIn: 'root' })
export class PollingOrdersService {
  readonly orders = signal<Order[]>([]);
  private timer?: ReturnType<typeof setTimeout>;
  private running = false;

  constructor(
    private readonly api: OrderApiService,
    private readonly connectionStatus: ConnectionStatusService,
  ) {}

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    void this.tick();
  }

  stop(): void {
    this.running = false;
    clearTimeout(this.timer);
  }

  private async tick(): Promise<void> {
    if (!this.running) {
      return;
    }
    try {
      const { orders } = await this.api.getCurrentOrders();
      this.orders.set(orders);
      this.connectionStatus.setOnline();
    } catch {
      this.connectionStatus.setError();
    } finally {
      if (this.running) {
        this.timer = setTimeout(() => this.tick(), POLL_INTERVAL_MS);
      }
    }
  }
}
