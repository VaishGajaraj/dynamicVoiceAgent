/**
 * Single-commit semantics (SPEC.md §3.2).
 *
 * The commit token is minted once per booking goal by the orchestrator and
 * handed to every caller-subagent. Redemption is a single
 * INSERT ... ON CONFLICT (goal_id) DO NOTHING — atomic at the database, so
 * two agents "winning" simultaneously is impossible regardless of GC pauses,
 * clock skew, or crashed workers. Re-redemption by the same restaurant is
 * idempotent (returns "won" again) so activity retries are safe.
 */
import type { CommittedPayload, RedeemResult, ReservationDetails } from '../core/types.js';
import type { Queryable } from './queryable.js';

export interface RedeemParams {
  goalId: string;
  commitToken: string;
  restaurantId: string;
  details: ReservationDetails;
}

export async function redeemCommitToken(db: Queryable, params: RedeemParams): Promise<RedeemResult> {
  const goal = await db.query<{ id: string }>(
    'SELECT id FROM booking_goals WHERE id = $1 AND commit_token = $2',
    [params.goalId, params.commitToken],
  );
  if (goal.rows.length === 0) {
    return { kind: 'invalid_token' };
  }

  const inserted = await db.query<{ id: string }>(
    `INSERT INTO reservations (goal_id, restaurant_id, confirmed_time, details)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (goal_id) DO NOTHING
     RETURNING id`,
    [
      params.goalId,
      params.restaurantId,
      params.details.confirmedTime,
      JSON.stringify(params.details),
    ],
  );
  const winner = inserted.rows[0];
  if (winner) {
    return { kind: 'won', reservationId: winner.id };
  }

  const existing = await db.query<{ id: string; restaurant_id: string }>(
    'SELECT id, restaurant_id FROM reservations WHERE goal_id = $1',
    [params.goalId],
  );
  const row = existing.rows[0];
  if (!row) {
    // Extremely unlikely (a committed row was deleted between statements);
    // treat as lost so the agent stands down rather than double-confirming.
    return { kind: 'lost', winnerRestaurantId: null };
  }
  if (row.restaurant_id === params.restaurantId) {
    return { kind: 'won', reservationId: row.id };
  }
  return { kind: 'lost', winnerRestaurantId: row.restaurant_id };
}

export async function insertBookingGoal(
  db: Queryable,
  goal: {
    id: string;
    commitToken: string;
    userName: string;
    partySize: number;
    dateISO: string;
    time: string;
    toleranceMinutes: number;
    notes?: string;
  },
): Promise<void> {
  // DO UPDATE (not DO NOTHING): a goal id reused by a fresh workflow run
  // mints a fresh commit token, and keeping the stale one would make every
  // redemption in the new run fail with invalid_token. Idempotent for
  // activity retries, which re-send identical values.
  await db.query(
    `INSERT INTO booking_goals
       (id, commit_token, user_name, party_size, reservation_date, reservation_time, tolerance_minutes, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (id) DO UPDATE SET
       commit_token = EXCLUDED.commit_token,
       user_name = EXCLUDED.user_name,
       party_size = EXCLUDED.party_size,
       reservation_date = EXCLUDED.reservation_date,
       reservation_time = EXCLUDED.reservation_time,
       tolerance_minutes = EXCLUDED.tolerance_minutes,
       notes = EXCLUDED.notes`,
    [
      goal.id,
      goal.commitToken,
      goal.userName,
      goal.partySize,
      goal.dateISO,
      goal.time,
      goal.toleranceMinutes,
      goal.notes ?? null,
    ],
  );
}

/** Authoritative reservation lookup — the workflow's fallback when the
 * winner's commit signal was lost in transit. */
export async function getReservationByGoal(
  db: Queryable,
  goalId: string,
): Promise<Omit<CommittedPayload, 'restaurantName'> | null> {
  const result = await db.query<{ id: string; restaurant_id: string; details: unknown }>(
    'SELECT id, restaurant_id, details FROM reservations WHERE goal_id = $1',
    [goalId],
  );
  const row = result.rows[0];
  if (!row) {
    return null;
  }
  const details = (
    typeof row.details === 'string' ? JSON.parse(row.details) : row.details
  ) as ReservationDetails;
  return { reservationId: row.id, restaurantId: row.restaurant_id, details };
}
