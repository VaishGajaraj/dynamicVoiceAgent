import { describe, expect, it } from 'vitest';

import { redeemCommitToken } from '../src/db/commitToken.js';
import type { Queryable, QueryResultLike } from '../src/db/queryable.js';

/**
 * In-memory stand-in for the three statements redeemCommitToken issues.
 * Each query executes atomically (single-threaded), mirroring the atomicity
 * Postgres gives each statement — including INSERT ... ON CONFLICT DO NOTHING.
 */
class FakeDb implements Queryable {
  goals = new Map<string, { commitToken: string }>();
  reservations = new Map<string, { id: string; restaurantId: string }>();
  private nextId = 1;

  async query<Row>(text: string, values: unknown[] = []): Promise<QueryResultLike<Row>> {
    if (text.includes('FROM booking_goals')) {
      const [goalId, token] = values as [string, string];
      const goal = this.goals.get(goalId);
      const rows = goal && goal.commitToken === token ? [{ id: goalId }] : [];
      return { rows: rows as unknown as Row[], rowCount: rows.length };
    }
    if (text.includes('INSERT INTO reservations')) {
      const [goalId, restaurantId] = values as [string, string];
      if (this.reservations.has(goalId)) {
        return { rows: [], rowCount: 0 };
      }
      const id = `res-${this.nextId++}`;
      this.reservations.set(goalId, { id, restaurantId });
      return { rows: [{ id }] as unknown as Row[], rowCount: 1 };
    }
    if (text.includes('FROM reservations')) {
      const [goalId] = values as [string];
      const row = this.reservations.get(goalId);
      const rows = row ? [{ id: row.id, restaurant_id: row.restaurantId }] : [];
      return { rows: rows as unknown as Row[], rowCount: rows.length };
    }
    throw new Error(`FakeDb: unexpected query: ${text}`);
  }
}

const GOAL = 'goal-1';
const TOKEN = 'token-1';

function db(): FakeDb {
  const fake = new FakeDb();
  fake.goals.set(GOAL, { commitToken: TOKEN });
  return fake;
}

function redeem(fake: FakeDb, restaurantId: string, token = TOKEN) {
  return redeemCommitToken(fake, {
    goalId: GOAL,
    commitToken: token,
    restaurantId,
    details: { confirmedTime: '19:00' },
  });
}

describe('redeemCommitToken', () => {
  it('first redemption wins', async () => {
    const result = await redeem(db(), 'luigis');
    expect(result.kind).toBe('won');
  });

  it('second redemption from a different restaurant loses', async () => {
    const fake = db();
    await redeem(fake, 'luigis');
    const result = await redeem(fake, 'sakura');
    expect(result).toEqual({ kind: 'lost', winnerRestaurantId: 'luigis' });
  });

  it('re-redemption by the winner is idempotent (activity retries are safe)', async () => {
    const fake = db();
    const first = await redeem(fake, 'luigis');
    const again = await redeem(fake, 'luigis');
    expect(again.kind).toBe('won');
    if (first.kind === 'won' && again.kind === 'won') {
      expect(again.reservationId).toBe(first.reservationId);
    }
  });

  it('rejects a wrong or stale token', async () => {
    const result = await redeem(db(), 'luigis', 'not-the-token');
    expect(result.kind).toBe('invalid_token');
  });

  it('rejects an unknown goal', async () => {
    const fake = new FakeDb();
    const result = await redeemCommitToken(fake, {
      goalId: 'missing',
      commitToken: TOKEN,
      restaurantId: 'luigis',
      details: { confirmedTime: '19:00' },
    });
    expect(result.kind).toBe('invalid_token');
  });

  it('exactly one winner among 30 concurrent redemptions', async () => {
    const fake = db();
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) => redeem(fake, `restaurant-${i}`)),
    );
    const winners = results.filter((r) => r.kind === 'won');
    const losers = results.filter((r) => r.kind === 'lost');
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(29);
    expect(fake.reservations.size).toBe(1);
  });
});
