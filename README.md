# dynamicVoiceAgent

An outbound phone-calling voice assistant. Give it a goal ("book dinner for 4,
Saturday 7pm"), and a durable orchestrator fans out up to 30 concurrent
caller-subagents — each dialing one restaurant over SIP, negotiating with a
cascaded STT → LLM → TTS voice pipeline — while the database guarantees
**exactly one** reservation is ever committed.

See [SPEC.md](./SPEC.md) for the full design, including the reevaluation of
the underlying engineering brief and the dependency-direction rules that keep
the system paradigm-agnostic.

## Stack

| Layer | Choice |
| --- | --- |
| Voice framework | [LiveKit Agents](https://docs.livekit.io/agents/) (Node SDK, `@livekit/agents` 1.6.x) |
| Telephony | LiveKit SIP + Twilio/Telnyx outbound trunk |
| Pipeline | Deepgram Nova-3 (STT) → GPT-4.1 (LLM) → Cartesia Sonic (TTS), all env-swappable |
| Orchestration | [Temporal](https://temporal.io) workflow (deterministic fan-out, cancellation, durability) |
| Single-commit | Postgres `UNIQUE (goal_id)` + idempotent commit-token redemption |

## Layout

```
src/core/          transport-agnostic brain: types, VoiceSession seam, prompts, tools
src/agent/         LiveKit caller-subagent worker + the ONLY provider-aware file (pipeline.ts)
src/orchestrator/  Temporal workflow, activities, worker, CLI client
src/db/            Postgres access: commit-token redemption, call-attempt lifecycle
src/shared/        typed env config, token-bucket dial pacing
db/migrations/     schema (the UNIQUE constraint that makes double-booking impossible)
```

## Running it

Prereqs: Node ≥ 22, Postgres, a Temporal server (`temporal server start-dev`),
a LiveKit project with an outbound SIP trunk, and API keys for your chosen
STT/LLM/TTS providers.

```bash
npm install
cp .env.example .env            # fill in credentials
psql "$DATABASE_URL" -f db/migrations/001_init.sql

npm run agent                   # LiveKit caller-subagent worker (terminal 1)
npm run orchestrator            # Temporal worker (terminal 2)
npm run book -- examples/booking.json   # start a booking run (terminal 3)
```

`npm test` runs the unit suite (negotiation policy, token bucket,
single-commit semantics); `npm run typecheck` runs strict tsc.

## How the single-commit works

1. The workflow mints one **commit token** per booking goal.
2. Every caller-subagent gets the token; the winning call's
   `commit_reservation` tool performs
   `INSERT … ON CONFLICT (goal_id) DO NOTHING` — atomic at Postgres, so
   concurrent "wins" are impossible by construction, not by lock discipline.
3. The winner signals the workflow, which cancels every sibling call; losers
   that were mid-sentence are told by the tool result to stand down politely.

## Compliance

Outbound automated calling is regulated (consent, recording disclosure,
TCPA-style rules vary by jurisdiction). This repository is an engineering
scaffold and ships with **no** compliance controls — do not point it at real
phone numbers without legal review.
