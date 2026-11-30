/**
 * Fixed-key sliding-window limiter, one instance per gateway event type.
 * Socket.IO events don't go through the HTTP throttler guard, so abusive
 * emit loops (a buggy or malicious client hammering order:create /
 * chat:message:create) need their own defense.
 */
export class SocketRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  consume(key: string): boolean {
    const now = Date.now();
    const windowStart = now - this.windowMs;
    const timestamps = (this.hits.get(key) ?? []).filter((t) => t > windowStart);

    if (timestamps.length >= this.limit) {
      this.hits.set(key, timestamps);
      return false;
    }

    timestamps.push(now);
    this.hits.set(key, timestamps);
    return true;
  }

  clear(key: string): void {
    this.hits.delete(key);
  }
}
