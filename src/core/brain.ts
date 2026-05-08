/**
 * The caller-subagent's "brain": instructions and negotiation policy.
 * Pure functions only — no transport, provider, or I/O imports — so the same
 * brain runs over phone, web, or chat.
 */
import type { BookingGoal, Restaurant } from './types.js';

/** "19:00" → minutes since midnight. Throws on malformed input. */
export function parseTimeToMinutes(time: string): number {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time.trim());
  if (!match) {
    throw new Error(`Invalid HH:MM time: "${time}"`);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Minutes since midnight → speakable 12h time, e.g. 1140 → "7:00 PM". */
export function formatTimeForSpeech(minutes: number): string {
  const hours24 = Math.floor(minutes / 60) % 24;
  const mins = minutes % 60;
  const suffix = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(mins).padStart(2, '0')} ${suffix}`;
}

export type OfferDecision =
  | { action: 'accept'; reason: string }
  | { action: 'decline'; reason: string };

/**
 * Deterministic negotiation policy: is an offered slot acceptable for the
 * goal? The LLM is instructed to call this (via the evaluate_offer tool)
 * before committing, so acceptance is policy-driven rather than vibes-driven.
 */
export function evaluateOffer(goal: BookingGoal, offeredTime: string): OfferDecision {
  const desired = parseTimeToMinutes(goal.time);
  const offered = parseTimeToMinutes(offeredTime);
  const deltaMinutes = Math.abs(offered - desired);
  if (deltaMinutes <= goal.toleranceMinutes) {
    return {
      action: 'accept',
      reason:
        deltaMinutes === 0
          ? 'Offered slot matches the requested time exactly.'
          : `Offered slot is ${deltaMinutes} minutes from the requested time, within the ${goal.toleranceMinutes}-minute tolerance.`,
    };
  }
  return {
    action: 'decline',
    reason: `Offered slot is ${deltaMinutes} minutes from the requested time, outside the ${goal.toleranceMinutes}-minute tolerance. Ask if anything closer to ${formatTimeForSpeech(desired)} is available.`,
  };
}

/**
 * System instructions for one caller-subagent dialing one restaurant.
 * Everything the model needs; nothing about the transport.
 */
export function buildCallerInstructions(goal: BookingGoal, restaurant: Restaurant): string {
  const desired = formatTimeForSpeech(parseTimeToMinutes(goal.time));
  return [
    `You are a polite, efficient phone assistant calling ${restaurant.name} on behalf of ${goal.userName} to book a table.`,
    '',
    'Goal:',
    `- Party of ${goal.partySize}, on ${goal.dateISO}, at ${desired} (local time).`,
    goal.notes ? `- Notes from the diner: ${goal.notes}` : null,
    '',
    'Rules — follow these exactly:',
    '1. Open by saying you are an automated assistant calling on behalf of a customer, then state the request in one sentence.',
    '2. If the restaurant offers a different time, call the evaluate_offer tool with the offered time and follow its decision. Never accept a slot the tool declines.',
    '3. Before telling the restaurant the booking is confirmed, you MUST call commit_reservation. If it reports another call already secured a table, apologize briefly, say the reservation is no longer needed, and end the call politely.',
    '4. If they cannot seat the party at an acceptable time, thank them and end the call; then call report_outcome with status "no_availability".',
    '5. If you reach voicemail or an answering machine, do not leave a message; call report_outcome with status "voicemail" and end the call.',
    '6. Never invent details, never provide payment information, and never agree to anything beyond this one reservation.',
    '7. Keep every utterance short and natural — one or two sentences. This is a live phone call.',
    '8. When the call is complete (success or not), call end_call.',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}
