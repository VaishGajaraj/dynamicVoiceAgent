/**
 * The orchestrator: a deterministic Temporal workflow that fans out one
 * caller-subagent per restaurant, ramps dialing, and enforces first-commit-
 * wins by cancelling every *sibling* call the moment one agent redeems the
 * commit token (SPEC.md §3.3). Each call runs in its own CancellationScope
 * so standing the losers down never tears down the winner.
 *
 * Deterministic code only in this file: no I/O, no env, no Date.now —
 * everything non-deterministic happens in activities.
 */
import {
  ActivityCancellationType,
  CancellationScope,
  defineSignal,
  isCancellation,
  proxyActivities,
  setHandler,
  sleep,
  uuid4,
  workflowInfo,
} from '@temporalio/workflow';

import type {
  BookingGoal,
  BookingRunResult,
  CallOutcome,
  CommittedPayload,
  Restaurant,
} from '../core/types.js';
import type * as activities from './activities.js';
import { COMMITTED_SIGNAL_NAME } from './signals.js';

export interface BookingRequest {
  goal: Omit<BookingGoal, 'id'> & { id?: string };
  restaurants: Restaurant[];
  /** Rolling cap on simultaneous calls; further restaurants queue. Default 30. */
  maxConcurrentCalls?: number;
  /** Outbound dial ramp, dials per second. Default 3. */
  dialRatePerSecond?: number;
}

export const committedSignal = defineSignal<[CommittedPayload]>(COMMITTED_SIGNAL_NAME);

const { createBookingGoal, getReservationForGoal } = proxyActivities<typeof activities>({
  startToCloseTimeout: '30 seconds',
  retry: { maximumAttempts: 5 },
});

const { callRestaurant } = proxyActivities<typeof activities>({
  // Covers dial ramp wait + the longest permitted call + the goodbye grace.
  startToCloseTimeout: '20 minutes',
  heartbeatTimeout: '60 seconds',
  cancellationType: ActivityCancellationType.WAIT_CANCELLATION_COMPLETED,
  retry: {
    // A failed call is reported as an outcome, not an error, so retries here
    // only cover infrastructure failures (worker crash mid-activity).
    maximumAttempts: 2,
  },
});

export async function bookReservationWorkflow(request: BookingRequest): Promise<BookingRunResult> {
  const goal: BookingGoal = { ...request.goal, id: request.goal.id ?? uuid4() };
  const commitToken = uuid4();
  // Defensive clamps: the client validates, but the workflow must never hang
  // (sleep(Infinity)) or unbound its fan-out on a malformed request.
  const maxCalls = Math.max(1, Math.floor(request.maxConcurrentCalls ?? 30));
  const dialRate = Math.min(50, Math.max(0.1, request.dialRatePerSecond ?? 3));
  const { workflowId } = workflowInfo();

  // Duplicate ids would collide on room names and attempt rows; keep first.
  const seenIds = new Set<string>();
  const restaurants = request.restaurants.filter((r) =>
    seenIds.has(r.id) ? false : (seenIds.add(r.id), true),
  );

  await createBookingGoal({ goal, commitToken });

  let winner: CommittedPayload | undefined;
  const outcomes: CallOutcome[] = [];
  const pending = new Set<Promise<void>>();
  const scopes = new Map<string, CancellationScope>();

  setHandler(committedSignal, (payload) => {
    // First signal wins; the DB already guaranteed uniqueness, this just
    // stops spending telephony minutes on calls that can no longer win.
    if (winner) {
      return;
    }
    winner = payload;
    for (const [restaurantId, scope] of scopes) {
      if (restaurantId !== payload.restaurantId) {
        scope.cancel();
      }
    }
  });

  const startCall = (restaurant: Restaurant): void => {
    const attemptId = uuid4();
    const scope = new CancellationScope({ cancellable: true });
    scopes.set(restaurant.id, scope);
    let promise: Promise<void>;
    promise = scope
      .run(() => callRestaurant({ goal, restaurant, commitToken, workflowId, attemptId }))
      .then((outcome) => {
        outcomes.push(outcome);
      })
      .catch((err) => {
        outcomes.push({
          restaurantId: restaurant.id,
          status: isCancellation(err) ? 'cancelled' : 'failed',
          detail: isCancellation(err) ? 'stood down after sibling commit' : String(err),
        });
      })
      .finally(() => {
        pending.delete(promise);
        scopes.delete(restaurant.id);
      });
    pending.add(promise);
  };

  const delayBetweenDialsMs = Math.ceil(1000 / dialRate);
  let started = 0;
  for (const restaurant of restaurants) {
    while (pending.size >= maxCalls && !winner) {
      // A slot frees when any in-flight call settles.
      await Promise.race(pending);
    }
    if (winner) {
      break;
    }
    if (started > 0) {
      await sleep(delayBetweenDialsMs);
    }
    if (winner) {
      break;
    }
    startCall(restaurant);
    started++;
  }
  // Every promise in `pending` resolves (errors are converted to outcomes
  // above), including cancelled losers and the still-running winner.
  await Promise.all([...pending]);

  if (!winner) {
    // The agent's commit signal is best-effort (it can be lost if Temporal is
    // briefly unreachable from the agent worker); the reservations table is
    // the source of truth, so check it before declaring failure.
    const reservation = await getReservationForGoal({ goalId: goal.id });
    if (reservation) {
      winner = {
        ...reservation,
        restaurantName:
          restaurants.find((r) => r.id === reservation.restaurantId)?.name ??
          reservation.restaurantId,
      };
    }
  }

  return {
    goalId: goal.id,
    outcome: winner ? 'booked' : 'exhausted',
    reservation: winner,
    callOutcomes: outcomes,
  };
}
