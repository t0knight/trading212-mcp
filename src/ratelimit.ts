// Sliding-window rate limiter. One instance guards one Trading 212 endpoint.

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(ms, 0)));
}

export class RateLimiter {
  private timestamps: number[] = [];

  constructor(
    private readonly maxRequests: number,
    private readonly periodMs: number,
  ) {}

  // Resolves once a request slot is free, waiting out the window if needed.
  async acquire(): Promise<void> {
    for (;;) {
      const now = Date.now();
      this.timestamps = this.timestamps.filter((t) => now - t < this.periodMs);

      if (this.timestamps.length < this.maxRequests) {
        this.timestamps.push(now);
        return;
      }

      await sleep(this.timestamps[0] + this.periodMs - now);
    }
  }
}
