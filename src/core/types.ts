/**
 * Domain types shared by every layer. This module must stay free of any
 * transport (LiveKit), orchestration (Temporal), or provider imports — see
 * SPEC.md §4 for the dependency-direction contract.
 */

export interface BookingGoal {
  /** Stable id for the goal; also the idempotency key for the single commit. */
  id: string;
  userName: string;
  partySize: number;
  /** Calendar date of the reservation, ISO format (e.g. "2026-08-15"). */
  dateISO: string;
  /** Desired local time, 24h "HH:MM". */
  time: string;
  /**
   * How far from the desired time an offered slot is still acceptable,
   * in minutes. The negotiation policy uses this to accept/decline offers.
   */
  toleranceMinutes: number;
  notes?: string;
}

export interface Restaurant {
  id: string;
  name: string;
  /** Dial string in E.164 form, e.g. "+14155550123". */
  phoneE164: string;
}

export type CallStatus =
  | 'dialing'
  | 'in_progress'
  | 'committed'
  | 'no_availability'
  | 'declined_by_restaurant'
  | 'no_answer'
  | 'voicemail'
  | 'cancelled'
  | 'failed';

export const TERMINAL_CALL_STATUSES: ReadonlySet<CallStatus> = new Set([
  'committed',
  'no_availability',
  'declined_by_restaurant',
  'no_answer',
  'voicemail',
  'cancelled',
  'failed',
]);

export interface CallOutcome {
  restaurantId: string;
  status: CallStatus;
  /** Confirmed time when status is "committed". */
  confirmedTime?: string;
  detail?: string;
}

export interface ReservationDetails {
  confirmedTime: string;
  confirmationName?: string;
  notes?: string;
}

export type RedeemResult =
  | { kind: 'won'; reservationId: string }
  | { kind: 'lost'; winnerRestaurantId: string | null }
  | { kind: 'invalid_token' };

/** Payload the winning caller-subagent sends back to the orchestrator. */
export interface CommittedPayload {
  restaurantId: string;
  restaurantName: string;
  reservationId: string;
  details: ReservationDetails;
}

export interface BookingRunResult {
  goalId: string;
  outcome: 'booked' | 'exhausted';
  reservation?: CommittedPayload;
  callOutcomes: CallOutcome[];
}

/**
 * Metadata handed to each caller-subagent job (serialized into the LiveKit
 * job dispatch). Everything the agent needs to run one call.
 */
export interface CallJobMetadata {
  goal: BookingGoal;
  restaurant: Restaurant;
  commitToken: string;
  /** Temporal workflow id to signal when this call commits the reservation. */
  workflowId: string;
  attemptId: string;
}
