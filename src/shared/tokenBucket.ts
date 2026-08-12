/**
 * Token bucket for pacing outbound SIP dials so a burst of caller-subagents
 * never slams the carrier's session border controller (SPEC.md §5).
 *
 * The clock is injectable for deterministic tests.
 */
export interface TokenBucketOptions {
  /** Maximum burst size. */
  capacity: number;
  /** Tokens added per second. */
  refillPerSecond: number;
  /** Clock returning milliseconds; defaults to Date.now. */
  now?: () => number;
}

export class TokenBucket {
  private readonly capacity: number;
  private readonly refillPerSecond: number;
  private readonly now: () => number;
  private tokens: number;
  private lastRefillMs: number;

  constructor(options: TokenBucketOptions) {
    if (options.capacity < 1 || !Number.isFinite(options.capacity)) {
      throw new Error(`TokenBucket capacity must be >= 1, got ${options.capacity}`);
    }
    if (options.refillPerSecond <= 0 || !Number.isFinite(options.refillPerSecond)) {
      throw new Error(`TokenBucket refillPerSecond must be > 0, got ${options.refillPerSecond}`);
    }
    this.capacity = options.capacity;
    this.refillPerSecond = options.refillPerSecond;
    this.now = options.now ?? Date.now;
    this.tokens = options.capacity;
    this.lastRefillMs = this.now();
  }

  private refill(): void {
    const nowMs = this.now();
    const elapsedMs = nowMs - this.lastRefillMs;
    if (elapsedMs <= 0) {
      return;
    }
    this.tokens = Math.min(this.capacity, this.tokens + (elapsedMs / 1000) * this.refillPerSecond);
    this.lastRefillMs = nowMs;
  }

  /** Take a token if one is available; returns false otherwise. Never blocks. */
  tryTake(): boolean {
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return true;
    }
    return false;
  }

  /** Milliseconds until the next token becomes available (0 if one is ready). */
  msUntilNextToken(): number {
    this.refill();
    if (this.tokens >= 1) {
      return 0;
    }
    return Math.ceil(((1 - this.tokens) / this.refillPerSecond) * 1000);
  }

  /**
   * Resolve once a token has been taken. Rejects if the signal aborts first.
   */
  async waitForToken(signal?: AbortSignal): Promise<void> {
    for (;;) {
      if (signal?.aborted) {
        throw new Error('TokenBucket wait aborted');
      }
      if (this.tryTake()) {
        return;
      }
      const delay = Math.max(this.msUntilNextToken(), 10);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, delay);
        const onAbort = () => {
          clearTimeout(timer);
          reject(new Error('TokenBucket wait aborted'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
  }
}
