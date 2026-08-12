/**
 * The caller-subagent: a LiveKit agent worker that runs one outbound
 * restaurant call per job (SPEC.md §3.4).
 *
 * The orchestrator dispatches this agent into a room (job metadata carries
 * the goal, restaurant, commit token, and workflow id) and dials the
 * restaurant into the same room over SIP. This worker runs the cascaded
 * pipeline and the transport-agnostic brain, redeems the commit token on
 * success, and reports every terminal outcome through the call_attempts row
 * the orchestrator is polling.
 *
 * Run with: npm run agent
 */
import {
  type JobContext,
  type JobProcess,
  ServerOptions,
  type VAD,
  cli,
  defineAgent,
  llm,
  voice,
} from '@livekit/agents';
import * as silero from '@livekit/agents-plugin-silero';
import { Client, Connection } from '@temporalio/client';
import { fileURLToPath } from 'node:url';

import { buildCallerInstructions } from '../core/brain.js';
import {
  type CallerToolDeps,
  TOOL_DESCRIPTIONS,
  commitReservationParams,
  evaluateOfferParams,
  executeCommitReservation,
  executeEndCall,
  executeEvaluateOffer,
  executeReportOutcome,
  reportOutcomeParams,
} from '../core/tools.js';
import type { CallJobMetadata, CommittedPayload } from '../core/types.js';
import { getCallAttempt, updateCallAttemptStatus } from '../db/callAttempts.js';
import { redeemCommitToken } from '../db/commitToken.js';
import { getPool } from '../db/pool.js';
import { TERMINAL_CALL_STATUSES } from '../core/types.js';
import { COMMITTED_SIGNAL_NAME } from '../orchestrator/signals.js';
import { AGENT_NAME, loadConfig } from '../shared/config.js';
import { buildCascadedPipeline } from './pipeline.js';

interface ProcessUserData {
  vad?: VAD;
  [key: string]: unknown;
}

async function signalCommitted(workflowId: string, payload: CommittedPayload): Promise<void> {
  const cfg = loadConfig();
  const connection = await Connection.connect({ address: cfg.temporalAddress });
  try {
    const client = new Client({ connection, namespace: cfg.temporalNamespace });
    await client.workflow.getHandle(workflowId).signal(COMMITTED_SIGNAL_NAME, payload);
  } finally {
    await connection.close();
  }
}

function parseJobMetadata(raw: string): CallJobMetadata {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`caller-subagent dispatched without valid JSON metadata: ${raw.slice(0, 200)}`);
  }
  const meta = parsed as Partial<CallJobMetadata>;
  if (!meta.goal || !meta.restaurant || !meta.commitToken || !meta.workflowId || !meta.attemptId) {
    throw new Error('caller-subagent metadata missing goal/restaurant/commitToken/workflowId/attemptId');
  }
  return meta as CallJobMetadata;
}

export default defineAgent({
  prewarm: async (proc: JobProcess<ProcessUserData>) => {
    proc.userData.vad = await silero.VAD.load();
  },
  entry: async (ctx: JobContext<ProcessUserData>) => {
    const cfg = loadConfig();
    const meta = parseJobMetadata(ctx.job.metadata);
    const pool = getPool();

    // Whatever happens, never leave the attempt row non-terminal: the
    // orchestrator polls it and would otherwise wait out the full timeout.
    ctx.addShutdownCallback(async () => {
      const attempt = await getCallAttempt(pool, meta.attemptId);
      if (attempt && !TERMINAL_CALL_STATUSES.has(attempt.status)) {
        await updateCallAttemptStatus(pool, meta.attemptId, 'failed', 'call ended without an outcome');
      }
    });

    const session = new voice.AgentSession<ProcessUserData>({
      ...buildCascadedPipeline(cfg),
      vad: ctx.proc.userData.vad ?? null,
      // Outbound SIP: LiveKit disables AEC warmup automatically; VAD +
      // default turn handling covers barge-in for a phone call.
    });

    const deps: CallerToolDeps = {
      goal: meta.goal,
      restaurant: meta.restaurant,
      redeem: async (details) => {
        const result = await redeemCommitToken(pool, {
          goalId: meta.goal.id,
          commitToken: meta.commitToken,
          restaurantId: meta.restaurant.id,
          details,
        });
        if (result.kind === 'won') {
          await updateCallAttemptStatus(pool, meta.attemptId, 'committed', details.confirmedTime);
          // Tell the orchestrator so it stands the sibling calls down. The DB
          // row is already the source of truth; failure to signal only costs
          // telephony minutes, so log and continue rather than unwind the win.
          try {
            await signalCommitted(meta.workflowId, {
              restaurantId: meta.restaurant.id,
              restaurantName: meta.restaurant.name,
              reservationId: result.reservationId,
              details,
            });
          } catch (err) {
            console.error('failed to signal orchestrator about commit', err);
          }
        }
        return result;
      },
      reportOutcome: async (status, detail) => {
        await updateCallAttemptStatus(pool, meta.attemptId, status, detail);
      },
      hangUp: async () => {
        // Called from inside a tool, so we cannot await idleness here (the
        // session is mid-turn executing us). Schedule the teardown for after
        // the goodbye plays out, with a hard cap so the room always dies.
        void (async () => {
          await Promise.race([
            session.waitForIdle().catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, 15_000)),
          ]);
          await ctx.deleteRoom().catch(() => {});
        })();
      },
    };

    const tools = {
      evaluate_offer: llm.tool({
        description: TOOL_DESCRIPTIONS.evaluate_offer,
        parameters: evaluateOfferParams,
        execute: (args) => executeEvaluateOffer(deps, args),
      }),
      commit_reservation: llm.tool({
        description: TOOL_DESCRIPTIONS.commit_reservation,
        parameters: commitReservationParams,
        execute: (args) => executeCommitReservation(deps, args),
      }),
      report_outcome: llm.tool({
        description: TOOL_DESCRIPTIONS.report_outcome,
        parameters: reportOutcomeParams,
        execute: (args) => executeReportOutcome(deps, args),
      }),
      end_call: llm.tool({
        description: TOOL_DESCRIPTIONS.end_call,
        execute: () => executeEndCall(deps),
      }),
    };

    const agent = new voice.Agent<ProcessUserData>({
      instructions: buildCallerInstructions(meta.goal, meta.restaurant),
      tools,
    });

    await ctx.connect();
    await session.start({ agent, room: ctx.room });

    // The orchestrator dials with waitUntilAnswered and owns no-answer
    // classification and the in_progress transition; by the time the callee
    // is audible here the call is live. The callee speaks first ("Hello,
    // Luigi's") — turn detection hands the floor to the agent, whose
    // instructions open the conversation from there.
  },
});

cli.runApp(
  new ServerOptions({
    agent: fileURLToPath(import.meta.url),
    agentName: AGENT_NAME,
  }),
);
