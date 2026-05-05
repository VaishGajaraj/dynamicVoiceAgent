# dynamicVoiceAgent — Specification

An outbound phone-calling voice agent: an orchestrator fans out N concurrent
caller subagents (each dialing one restaurant over SIP), negotiates a
reservation, and guarantees **exactly one** booking is committed across all
concurrent calls.

This spec distills the engineering brief ("Open-Source Voice Agent Stack for an
Outbound Phone-Calling Assistant") into a concrete, buildable system, and
records where this implementation agrees with, tightens, or deliberately
defers parts of that brief.

## 1. Reevaluation of the brief

Adopted as-is:

- **LiveKit Agents (Node SDK) as the voice framework.** TypeScript-first,
  native SIP with outbound dialing, documented worker-pool scaling
  (30 concurrent jobs fits one 4-core/8GB worker per LiveKit's own load test).
- **Cascaded pipeline (STT → LLM → TTS)** over speech-to-speech for v1.
  Tool-calling reliability is the binding constraint for a booking agent, and
  cascade wins there today. The architecture stays paradigm-agnostic (§4) so
  S2S is a config swap later.
- **Durable orchestration outside the media layer (Temporal).** Deterministic
  fan-out/commit logic lives in a workflow; every non-deterministic effect
  (dispatch, dial, DB write) is an activity.
- **Single-commit via DB uniqueness, not a lock.** A distributed lock can
  double-book across a lease expiry; a `UNIQUE` constraint cannot. The
  orchestrator mints one commit token per booking goal; the first subagent to
  redeem it wins atomically, all others are told to stand down.
- **Token-bucket ramp on outbound dials** so we never fire 30 SIP INVITEs in
  the same instant at a carrier SBC.

Tightened or adjusted:

- **Provider choices are configuration, not architecture.** The brief names
  Deepgram Nova-3 / GPT-4.1 / Cartesia Sonic. Those are the defaults here, but
  every provider is an env-selected constructor argument behind the
  `VoiceSession` interface — no provider name appears outside config and the
  agent-worker composition root.
- **The commit decision is enforced twice.** The brief's commit token is
  redeemed in the DB (`INSERT … ON CONFLICT DO NOTHING` against a unique
  constraint on the booking goal), *and* the workflow treats the first
  `committed` signal as terminal, cancelling all sibling calls. Either
  mechanism alone is sufficient for correctness; together they also minimize
  wasted telephony minutes.
- **Dialing happens in the orchestrator's activity, not inside the agent.**
  LiveKit's Python outbound example dials from within the agent job; here the
  Temporal activity dispatches the agent into a room and then creates the SIP
  participant. That keeps carrier pacing, retries, and answering-machine
  outcomes in the durable layer where they can be replayed and observed.

Deferred (out of scope for this scaffold, noted so they aren't forgotten):

- Jambonz BYOC gateway (adopt when monthly minutes make carrier markup
  material).
- Answering-machine detection, voicemail policies, retry-on-no-answer
  scheduling.
- Compliance (consent, recording disclosure, TCPA-style rules) — **must** be
  resolved before any real outbound campaign.
- Web/chat transports for the same brain (the seam exists; the transports are
  not built).

## 2. System shape

```
User goal ("book dinner for 4, Sat 7pm")
        │
        ▼
 Temporal workflow: bookReservationWorkflow          (src/orchestrator/)
   ├─ mint commit token (workflow-deterministic uuid)
   ├─ createBookingGoal activity → Postgres row + token
   ├─ token-bucket ramp → callRestaurant activity per restaurant
   │      dispatch LiveKit agent job → room "call-<goal>-<restaurant>"
   │      CreateSIPParticipant → dial via outbound trunk
   │      poll call_attempts row until terminal (heartbeating)
   ├─ first commit_reservation(token) redemption wins in Postgres
   │      (UNIQUE(goal_id) on reservations — the source of truth)
   ├─ winner's agent signals workflow `committed` → cancel sibling calls
   └─ return confirmed reservation (or exhaustion report)

 LiveKit agent worker: restaurant-caller             (src/agent/)
   cascaded pipeline: STT → LLM → TTS + VAD/turn detection
   brain: transport-agnostic prompts + booking state   (src/core/)
   tools: check_goal_state, commit_reservation, report_outcome
```

## 3. Components

### 3.1 Core brain (`src/core/`) — transport-agnostic

- `types.ts` — `BookingGoal`, `CallOutcome`, `ReservationDetails`, etc.
- `voiceSession.ts` — the **`VoiceSession`** interface: `say(text)`,
  `interrupt()`, `registerTool()`, `onUserTranscript`, `close()`. The brain
  and orchestrator depend only on this; LiveKit types never leak upward.
- `brain.ts` — builds the caller-subagent's system instructions from a
  `BookingGoal` + restaurant, and the negotiation policy (identify as an
  assistant, state the party/date/time, accept a hold, redeem the commit
  token, or politely decline if a sibling already won).
- `tools.ts` — provider-neutral tool *definitions* (name, description, zod
  schema, handler contract). The agent worker binds them to LiveKit's tool
  API; a web transport would bind the same definitions elsewhere.

### 3.2 Persistence (`src/db/`, `db/migrations/`)

Postgres. Single-commit semantics live here:

```sql
CREATE TABLE reservations (
  goal_id uuid NOT NULL UNIQUE, ...
);
```

- `redeemCommitToken(goalId, token, restaurantId, details)` performs
  `INSERT … ON CONFLICT (goal_id) DO NOTHING RETURNING id` in one statement:
  atomic, idempotent, immune to GC-pause double-booking. It also validates the
  token matches the goal before inserting.
- `call_attempts` records per-call lifecycle (`dialing → in_progress →
  <terminal>`), written by the agent, polled by the orchestrator activity.

### 3.3 Orchestrator (`src/orchestrator/`)

- `workflows.ts` — `bookReservationWorkflow`: deterministic only. Fan-out under
  a `CancellationScope`; `committed` signal handler records the winner and
  cancels the scope; paced dispatch via `workflow.sleep`.
- `activities.ts` — `createBookingGoal`, `callRestaurant` (dispatch agent +
  create SIP participant + heartbeat-poll the attempt row), `hangUpCall`
  (delete LiveKit room on cancellation).
- `worker.ts` / `client.ts` — Temporal worker and a CLI entry to start a
  booking.

### 3.4 Agent worker (`src/agent/`)

- `worker.ts` — LiveKit agent entrypoint (`agentName: "restaurant-caller"`).
  Parses job metadata (goal, restaurant, commit token), composes the cascaded
  pipeline from config, binds core tools, runs the session, writes the
  terminal `call_attempts` state, signals the workflow on commit.
- `pipeline.ts` — the **only** file that knows provider names: maps env config
  (`STT_PROVIDER`, `LLM_PROVIDER`, `TTS_PROVIDER`, model ids) to LiveKit plugin
  instances. Swapping to a realtime/S2S model later happens here alone.

### 3.5 Shared (`src/shared/`)

- `tokenBucket.ts` — carrier-protection pacing primitive (capacity,
  refill-per-second, `take()`/`waitForToken()`).
- `config.ts` — typed env loading (zod), fail-fast on missing secrets.

## 4. Paradigm-agnosticism contract

1. Nothing outside `src/agent/pipeline.ts` may import a provider plugin.
2. Nothing outside `src/agent/` may import LiveKit types.
3. `src/core/` may not import from `src/agent/`, `src/orchestrator/`, or
   `src/db/` — enforced by review, checked by dependency direction in tests.
4. Replacing cascade with a realtime model = implementing `VoiceSession` over
   a `RealtimeModel` session in `pipeline.ts`. No orchestrator change.

## 5. Concurrency & scaling targets

- 30 concurrent calls per booking goal (configurable, `MAX_CONCURRENT_CALLS`).
- Dial ramp default: 3 dials/second (`DIAL_RATE_PER_SECOND`), token-bucket.
- One 4-core/8GB LiveKit agent worker is the expected envelope for 30 jobs;
  autoscale threshold 0.5, ≥10-minute graceful drain in production.

## 6. Failure model

| Failure | Handling |
| --- | --- |
| Agent worker crash mid-call | `call_attempts` row goes stale → activity poll times out → attempt marked `failed`; workflow continues with siblings. |
| Two agents "win" simultaneously | Impossible at the DB: unique constraint admits one row; loser's redeem returns `alreadyCommitted` and the agent politely declines. |
| Temporal worker crash | Workflow replays from event history; activities are idempotent (dispatch keyed by room name, redeem keyed by goal). |
| Winner's commit signal lost (Temporal briefly unreachable from agent) | The reservations table is the source of truth: before declaring exhaustion the workflow reads it and reconstructs the winner. |
| Carrier 429 / SBC pressure | Token bucket paces dials; activity retries with backoff via Temporal retry policy. |
| Nobody books | Workflow returns `exhausted` with per-restaurant outcomes. |

## 7. Testing

- Unit: token bucket timing/refill; brain prompt/policy state transitions;
  commit-token redemption semantics (winner/loser/idempotent-repeat) against
  an in-memory Postgres-compatible fake.
- Not covered by this scaffold: live telephony integration tests (require
  trunk credentials) — run the `examples/` flow against a LiveKit sandbox.
