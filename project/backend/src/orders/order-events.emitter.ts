import { Injectable } from '@nestjs/common';
import { EventEmitter } from 'events';

const CHANNEL = 'order-event';

@Injectable()
export class OrderEventsEmitter {
  private readonly emitter = new EventEmitter();

  notify(): void {
    this.emitter.emit(CHANNEL);
  }

  waitForNext(timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const onEvent = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.emitter.off(CHANNEL, onEvent);
        resolve();
      }, Math.max(timeoutMs, 0));
      this.emitter.once(CHANNEL, onEvent);
    });
  }

  subscribe(listener: () => void): void {
    this.emitter.on(CHANNEL, listener);
  }

  unsubscribe(listener: () => void): void {
    this.emitter.off(CHANNEL, listener);
  }
}
