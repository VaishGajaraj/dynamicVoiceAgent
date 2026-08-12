/**
 * Non-deterministic side of the orchestrator (SPEC.md §3.3): Postgres
 * writes, LiveKit agent dispatch, SIP dialing (token-bucket paced, blocking
 * until answered), and polling the call attempt until it reaches a terminal
 * state.
 */
import { Context } from '@temporalio/activity';
import { AgentDispatchClient, RoomServiceClient, SipClient } from 'livekit-server-sdk';

import type {
  BookingGoal,
  CallJobMetadata,
  CallOutcome,
  CommittedPayload,
  Restaurant,
} from '../core/types.js';
import { TERMINAL_CALL_STATUSES } from '../core/types.js';
import { createCallAttempt, getCallAttempt, updateCallAttemptStatus } from '../db/callAttempts.js';
import { getReservationByGoal, insertBookingGoal } from '../db/commitToken.js';
import { getPool } from '../db/pool.js';
import { AGENT_NAME, loadConfig } from '../shared/config.js';
import { TokenBucket } from '../shared/tokenBucket.js';

const POLL_INTERVAL_MS = 2_000;
/** Ring budget; kept under the SDK's 30s default request timeout for waitUntilAnswered. */
const RINGING_TIMEOUT_S = 25;
/**
 * How long after a call goes terminal before we force-delete the room. The
 * agent says its goodbye and tears the room down itself (worker.ts hangUp);
 * this is only the backstop for an agent that died mid-call.
 */
const GOODBYE_GRACE_MS = 15_000;

// Process-wide bucket: paces dials across every concurrent booking workflow
// this worker runs, which is the carrier-facing limit that matters.
let dialBucket: TokenBucket | undefined;
function getDialBucket(): TokenBucket {
  if (!dialBucket) {
    const cfg = loadConfig();
    dialBucket = new TokenBucket({
      capacity: Math.max(1, Math.ceil(cfg.dialRatePerSecond)),
      refillPerSecond: cfg.dialRatePerSecond,
    });
  }
  return dialBucket;
}

export async function createBookingGoal(input: {
  goal: BookingGoal;
  commitToken: string;
}): Promise<void> {
  await insertBookingGoal(getPool(), {
    id: input.goal.id,
    commitToken: input.commitToken,
    userName: input.goal.userName,
    partySize: input.goal.partySize,
    dateISO: input.goal.dateISO,
    time: input.goal.time,
    toleranceMinutes: input.goal.toleranceMinutes,
    notes: input.goal.notes,
  });
}

/** Reservation lookup used by the workflow as the source-of-truth fallback. */
export async function getReservationForGoal(input: {
  goalId: string;
}): Promise<Omit<CommittedPayload, 'restaurantName'> | null> {
  return getReservationByGoal(getPool(), input.goalId);
}

export interface CallRestaurantInput {
  goal: BookingGoal;
  restaurant: Restaurant;
  commitToken: string;
  workflowId: string;
  attemptId: string;
}

export async function callRestaurant(input: CallRestaurantInput): Promise<CallOutcome> {
  const cfg = loadConfig();
  const ctx = Context.current();
  const pool = getPool();
  const roomName = `call-${input.goal.id}-${input.restaurant.id}`;
  const roomService = new RoomServiceClient(cfg.livekitUrl, cfg.livekitApiKey, cfg.livekitApiSecret);

  const finish = async (status: CallOutcome['status'], detail?: string): Promise<CallOutcome> => {
    await updateCallAttemptStatus(pool, input.attemptId, status, detail);
    await roomService.deleteRoom(roomName).catch(() => {
      // Room may already be gone; nothing to clean up.
    });
    return { restaurantId: input.restaurant.id, status, detail };
  };

  try {
    await createCallAttempt(pool, {
      id: input.attemptId,
      goalId: input.goal.id,
      restaurantId: input.restaurant.id,
      roomName,
    });

    // On a retry of this activity, any half-dialed previous incarnation is
    // torn down before we dial again (the attempt row survives).
    await roomService.deleteRoom(roomName).catch(() => {});

    // Carrier protection: never burst SIP INVITEs (SPEC.md §5). Heartbeat
    // while queued — with a slow dial rate this wait can exceed the
    // heartbeat timeout otherwise.
    const bucket = getDialBucket();
    while (!bucket.tryTake()) {
      ctx.heartbeat('waiting-for-dial-slot');
      await ctx.sleep(Math.min(Math.max(bucket.msUntilNextToken(), 50), 5_000));
    }
    ctx.heartbeat('dialing');

    const metadata: CallJobMetadata = {
      goal: input.goal,
      restaurant: input.restaurant,
      commitToken: input.commitToken,
      workflowId: input.workflowId,
      attemptId: input.attemptId,
    };

    const dispatchClient = new AgentDispatchClient(
      cfg.livekitUrl,
      cfg.livekitApiKey,
      cfg.livekitApiSecret,
    );
    await dispatchClient.createDispatch(roomName, AGENT_NAME, {
      metadata: JSON.stringify(metadata),
    });

    const sipClient = new SipClient(cfg.livekitUrl, cfg.livekitApiKey, cfg.livekitApiSecret);
    try {
      // Blocks until the callee picks up, so "participant in room" means
      // "call answered" — ringback never reaches the agent's STT as a turn.
      await sipClient.createSipParticipant(
        cfg.sipOutboundTrunkId,
        input.restaurant.phoneE164,
        roomName,
        {
          participantIdentity: 'phone-callee',
          participantName: input.restaurant.name,
          waitUntilAnswered: true,
          ringingTimeout: RINGING_TIMEOUT_S,
        },
      );
    } catch (err) {
      if (ctx.cancellationSignal.aborted) {
        throw err;
      }
      const message = err instanceof Error ? err.message : String(err);
      return await finish('no_answer', `unanswered after ${RINGING_TIMEOUT_S}s: ${message}`);
    }
    await updateCallAttemptStatus(pool, input.attemptId, 'in_progress');

    const deadlineMs = Date.now() + cfg.callTimeoutSeconds * 1000;
    for (;;) {
      ctx.heartbeat('polling');
      const attempt = await getCallAttempt(pool, input.attemptId);
      if (attempt && TERMINAL_CALL_STATUSES.has(attempt.status)) {
        // Give the agent room to finish its goodbye and delete the room
        // itself before we force-close as a backstop.
        const graceEndMs = Date.now() + GOODBYE_GRACE_MS;
        try {
          while (Date.now() < graceEndMs) {
            ctx.heartbeat('goodbye-grace');
            await ctx.sleep(POLL_INTERVAL_MS);
          }
        } catch {
          // Cancelled mid-grace (a sibling committed while we wrapped up);
          // proceed straight to cleanup and report the real outcome.
        }
        await roomService.deleteRoom(roomName).catch(() => {});
        return {
          restaurantId: input.restaurant.id,
          status: attempt.status,
          // The agent stores the confirmed time in `detail` on commit.
          confirmedTime: attempt.status === 'committed' ? (attempt.detail ?? undefined) : undefined,
          detail: attempt.detail ?? undefined,
        };
      }
      if (Date.now() > deadlineMs) {
        return await finish('failed', `call exceeded ${cfg.callTimeoutSeconds}s timeout`);
      }
      // Cancellation-aware: rejects with CancelledFailure when the workflow
      // cancels this call because a sibling committed.
      await ctx.sleep(POLL_INTERVAL_MS);
    }
  } catch (err) {
    if (ctx.cancellationSignal.aborted) {
      await finish('cancelled', 'stood down after sibling commit');
      throw err;
    }
    return await finish('failed', err instanceof Error ? err.message : String(err));
  }
}
