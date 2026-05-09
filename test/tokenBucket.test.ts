import { describe, expect, it } from 'vitest';

import { TokenBucket } from '../src/shared/tokenBucket.js';

function fakeClock(startMs = 0) {
  let now = startMs;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('TokenBucket', () => {
  it('starts full and drains one token per take', () => {
    const clock = fakeClock();
    const bucket = new TokenBucket({ capacity: 3, refillPerSecond: 1, now: clock.now });
    expect(bucket.tryTake()).toBe(true);
    expect(bucket.tryTake()).toBe(true);
    expect(bucket.tryTake()).toBe(true);
    expect(bucket.tryTake()).toBe(false);
  });

  it('refills at the configured rate', () => {
    const clock = fakeClock();
    const bucket = new TokenBucket({ capacity: 1, refillPerSecond: 2, now: clock.now });
    expect(bucket.tryTake()).toBe(true);
    expect(bucket.tryTake()).toBe(false);
    clock.advance(499);
    expect(bucket.tryTake()).toBe(false);
    clock.advance(1);
    expect(bucket.tryTake()).toBe(true);
  });

  it('never exceeds capacity after a long idle period', () => {
    const clock = fakeClock();
    const bucket = new TokenBucket({ capacity: 2, refillPerSecond: 10, now: clock.now });
    clock.advance(60_000);
    expect(bucket.tryTake()).toBe(true);
    expect(bucket.tryTake()).toBe(true);
    expect(bucket.tryTake()).toBe(false);
  });

  it('reports time until the next token', () => {
    const clock = fakeClock();
    const bucket = new TokenBucket({ capacity: 1, refillPerSecond: 4, now: clock.now });
    expect(bucket.msUntilNextToken()).toBe(0);
    bucket.tryTake();
    expect(bucket.msUntilNextToken()).toBe(250);
    clock.advance(100);
    expect(bucket.msUntilNextToken()).toBe(150);
  });

  it('rejects invalid configuration', () => {
    expect(() => new TokenBucket({ capacity: 0, refillPerSecond: 1 })).toThrow();
    expect(() => new TokenBucket({ capacity: 1, refillPerSecond: 0 })).toThrow();
  });

  it('waitForToken resolves once a token is available', async () => {
    const bucket = new TokenBucket({ capacity: 1, refillPerSecond: 50 });
    await bucket.waitForToken();
    await bucket.waitForToken(); // second call has to wait ~20ms for refill
  });

  it('waitForToken rejects when aborted', async () => {
    const bucket = new TokenBucket({ capacity: 1, refillPerSecond: 0.001 });
    bucket.tryTake();
    const controller = new AbortController();
    const wait = bucket.waitForToken(controller.signal);
    controller.abort();
    await expect(wait).rejects.toThrow('aborted');
  });
});
