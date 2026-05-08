/**
 * Provider-neutral tool definitions for the caller-subagent.
 *
 * Each tool is defined once here (name, description, zod schema, handler
 * against an injected deps contract). The agent worker binds these to
 * LiveKit's tool API; another transport binds the same definitions to its
 * own tool surface. Handlers return strings — the text the model sees.
 */
import { z } from 'zod';

import { evaluateOffer } from './brain.js';
import type { BookingGoal, RedeemResult, ReservationDetails, Restaurant } from './types.js';

/** Everything a caller-subagent's tools need from the outside world. */
export interface CallerToolDeps {
  goal: BookingGoal;
  restaurant: Restaurant;
  /** Atomically redeem the commit token (DB unique constraint underneath). */
  redeem: (details: ReservationDetails) => Promise<RedeemResult>;
  /** Record a terminal, non-committed outcome for this call attempt. */
  reportOutcome: (status: ReportableStatus, detail?: string) => Promise<void>;
  /** Hang up the call (tear down the room / SIP leg). */
  hangUp: () => Promise<void>;
}

export const reportableStatusSchema = z.enum([
  'no_availability',
  'declined_by_restaurant',
  'voicemail',
  'failed',
]);
export type ReportableStatus = z.infer<typeof reportableStatusSchema>;

export const evaluateOfferParams = z.object({
  offeredTime: z
    .string()
    .describe('The time the restaurant offered, 24-hour "HH:MM" local time.'),
});

export const commitReservationParams = z.object({
  confirmedTime: z
    .string()
    .describe('The agreed reservation time, 24-hour "HH:MM" local time.'),
  confirmationName: z
    .string()
    .optional()
    .describe('Name the reservation is held under, if the restaurant stated one.'),
  notes: z.string().optional().describe('Any extra details the restaurant mentioned.'),
});

export const reportOutcomeParams = z.object({
  status: reportableStatusSchema,
  detail: z.string().optional().describe('One-sentence summary of what happened.'),
});

export interface CallerToolResult {
  /** Text returned to the model. */
  text: string;
}

export async function executeEvaluateOffer(
  deps: CallerToolDeps,
  args: z.infer<typeof evaluateOfferParams>,
): Promise<string> {
  const decision = evaluateOffer(deps.goal, args.offeredTime);
  return `${decision.action.toUpperCase()}: ${decision.reason}`;
}

export async function executeCommitReservation(
  deps: CallerToolDeps,
  args: z.infer<typeof commitReservationParams>,
): Promise<string> {
  const decision = evaluateOffer(deps.goal, args.confirmedTime);
  if (decision.action === 'decline') {
    return `REFUSED: ${decision.reason} Do not confirm this time with the restaurant.`;
  }
  const result = await deps.redeem({
    confirmedTime: args.confirmedTime,
    confirmationName: args.confirmationName,
    notes: args.notes,
  });
  switch (result.kind) {
    case 'won':
      return 'COMMITTED: the reservation is booked. Confirm warmly with the restaurant, thank them, and end the call.';
    case 'lost':
      return 'STAND DOWN: another call already secured a reservation for this request. Apologize briefly, tell the restaurant the booking is no longer needed, thank them, and end the call.';
    case 'invalid_token':
      return 'ERROR: this call is no longer authorized to book. Politely end the call without confirming anything.';
  }
}

export async function executeReportOutcome(
  deps: CallerToolDeps,
  args: z.infer<typeof reportOutcomeParams>,
): Promise<string> {
  await deps.reportOutcome(args.status, args.detail);
  return 'Outcome recorded. Wrap up the call politely and call end_call.';
}

export async function executeEndCall(deps: CallerToolDeps): Promise<string> {
  await deps.hangUp();
  return 'Call ended.';
}

/** Descriptions shared by every binding of these tools. */
export const TOOL_DESCRIPTIONS = {
  evaluate_offer:
    'Check whether a time offered by the restaurant is acceptable for the booking goal. Always call this before agreeing to any time other than the requested one.',
  commit_reservation:
    'Atomically claim the single reservation slot for this booking request. MUST be called before telling the restaurant the booking is confirmed. Follow the instruction in the result exactly.',
  report_outcome:
    'Record that this call ended without a booking (no availability, declined, voicemail, or failure).',
  end_call: 'Hang up the phone call. Call this once the conversation is complete.',
} as const;
