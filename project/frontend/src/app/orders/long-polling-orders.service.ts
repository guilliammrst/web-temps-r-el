import { Injectable, signal } from '@angular/core';
import { ACTIVE_ORDER_STATUSES, Order, OrderEvent } from '@restaurant/shared';
import { ConnectionStatusService } from './connection-status.service';
import { OrderApiService } from './order-api.service';

const RETRY_DELAY_MS = 2000;

@Injectable({ providedIn: 'root' })
export class LongPollingOrdersService {
  readonly orders = signal<Order[]>([]);
  private lastEventId = 0;
  private running = false;
  private abortController?: AbortController;

  constructor(
    private readonly api: OrderApiService,
    private readonly connectionStatus: ConnectionStatusService,
  ) {}

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    void this.run();
  }

  stop(): void {
    this.running = false;
    this.abortController?.abort();
  }

  private async run(): Promise<void> {
    try {
      const { orders, lastEventId } = await this.api.getCurrentOrders();
      this.orders.set(orders);
      this.lastEventId = lastEventId;
      this.connectionStatus.setOnline();
    } catch {
      this.connectionStatus.setError();
    }

    while (this.running) {
      this.abortController = new AbortController();
      try {
        const { events, lastEventId } = await this.api.getUpdates(
          this.lastEventId,
          this.abortController.signal,
        );
        this.lastEventId = lastEventId;
        this.connectionStatus.setOnline();
        if (events.length > 0) {
          this.applyEvents(events);
        }
      } catch {
        if (!this.running) {
          return;
        }
        this.connectionStatus.setReconnecting();
        await sleep(RETRY_DELAY_MS);
      }
    }
  }

  private applyEvents(events: OrderEvent[]): void {
    const byId = new Map(this.orders().map((order) => [order.id, order]));
    for (const event of events) {
      if (ACTIVE_ORDER_STATUSES.includes(event.order.status)) {
        byId.set(event.order.id, event.order);
      } else {
        byId.delete(event.order.id);
      }
    }
    this.orders.set([...byId.values()].sort((a, b) => a.time.getTime() - b.time.getTime()));
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
