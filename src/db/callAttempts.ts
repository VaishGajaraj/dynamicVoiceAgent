/**
 * Call attempt lifecycle rows. Written by the agent worker as the call
 * progresses; polled by the orchestrator's callRestaurant activity to learn
 * when a call reaches a terminal state (SPEC.md §3.2).
 */
import type { CallStatus } from '../core/types.js';
import { TERMINAL_CALL_STATUSES } from '../core/types.js';
import type { Queryable } from './queryable.js';

export interface CallAttemptRow {
  id: string;
  goal_id: string;
  restaurant_id: string;
  room_name: string;
  status: CallStatus;
  detail: string | null;
}

export async function createCallAttempt(
  db: Queryable,
  attempt: { id: string; goalId: string; restaurantId: string; roomName: string },
): Promise<void> {
  await db.query(
    `INSERT INTO call_attempts (id, goal_id, restaurant_id, room_name, status)
     VALUES ($1, $2, $3, $4, 'dialing')
     ON CONFLICT (room_name) DO NOTHING`,
    [attempt.id, attempt.goalId, attempt.restaurantId, attempt.roomName],
  );
}

export async function updateCallAttemptStatus(
  db: Queryable,
  attemptId: string,
  status: CallStatus,
  detail?: string,
): Promise<void> {
  if (TERMINAL_CALL_STATUSES.has(status)) {
    // Never let a late writer downgrade a terminal state, and never let one
    // terminal state overwrite another (e.g. a disconnect handler racing the
    // commit path).
    await db.query(
      `UPDATE call_attempts
       SET status = $2, detail = COALESCE($3, detail), updated_at = now()
       WHERE id = $1
         AND status NOT IN ('committed','no_availability','declined_by_restaurant','no_answer','voicemail','cancelled','failed')`,
      [attemptId, status, detail ?? null],
    );
    return;
  }
  await db.query(
    `UPDATE call_attempts
     SET status = $2, detail = COALESCE($3, detail), updated_at = now()
     WHERE id = $1 AND status IN ('dialing','in_progress')`,
    [attemptId, status, detail ?? null],
  );
}

export async function getCallAttempt(db: Queryable, attemptId: string): Promise<CallAttemptRow | undefined> {
  const result = await db.query<CallAttemptRow>(
    'SELECT id, goal_id, restaurant_id, room_name, status, detail FROM call_attempts WHERE id = $1',
    [attemptId],
  );
  return result.rows[0];
}
