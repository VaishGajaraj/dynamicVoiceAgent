import { describe, expect, it } from 'vitest';

import {
  buildCallerInstructions,
  evaluateOffer,
  formatTimeForSpeech,
  parseTimeToMinutes,
} from '../src/core/brain.js';
import type { BookingGoal, Restaurant } from '../src/core/types.js';

const goal: BookingGoal = {
  id: 'goal-1',
  userName: 'Alex',
  partySize: 4,
  dateISO: '2026-08-15',
  time: '19:00',
  toleranceMinutes: 30,
};

const restaurant: Restaurant = {
  id: 'luigis',
  name: "Luigi's Trattoria",
  phoneE164: '+14155550101',
};

describe('parseTimeToMinutes', () => {
  it('parses 24h times', () => {
    expect(parseTimeToMinutes('19:00')).toBe(1140);
    expect(parseTimeToMinutes('00:05')).toBe(5);
    expect(parseTimeToMinutes('9:30')).toBe(570);
  });

  it('rejects malformed input', () => {
    expect(() => parseTimeToMinutes('7pm')).toThrow();
    expect(() => parseTimeToMinutes('25:00')).toThrow();
    expect(() => parseTimeToMinutes('19:60')).toThrow();
  });
});

describe('formatTimeForSpeech', () => {
  it('formats 12h speakable times', () => {
    expect(formatTimeForSpeech(1140)).toBe('7:00 PM');
    expect(formatTimeForSpeech(0)).toBe('12:00 AM');
    expect(formatTimeForSpeech(720)).toBe('12:00 PM');
    expect(formatTimeForSpeech(585)).toBe('9:45 AM');
  });
});

describe('evaluateOffer', () => {
  it('accepts the exact requested time', () => {
    expect(evaluateOffer(goal, '19:00').action).toBe('accept');
  });

  it('accepts offers inside the tolerance window, either direction', () => {
    expect(evaluateOffer(goal, '19:30').action).toBe('accept');
    expect(evaluateOffer(goal, '18:30').action).toBe('accept');
  });

  it('declines offers outside the tolerance window', () => {
    const decision = evaluateOffer(goal, '20:00');
    expect(decision.action).toBe('decline');
    expect(decision.reason).toContain('60 minutes');
  });

  it('respects a zero-tolerance goal', () => {
    const strict = { ...goal, toleranceMinutes: 0 };
    expect(evaluateOffer(strict, '19:01').action).toBe('decline');
    expect(evaluateOffer(strict, '19:00').action).toBe('accept');
  });
});

describe('buildCallerInstructions', () => {
  it('includes the goal, the restaurant, and the commit discipline', () => {
    const instructions = buildCallerInstructions(goal, restaurant);
    expect(instructions).toContain("Luigi's Trattoria");
    expect(instructions).toContain('Party of 4');
    expect(instructions).toContain('7:00 PM');
    expect(instructions).toContain('commit_reservation');
    expect(instructions).toContain('evaluate_offer');
  });

  it('omits the notes line when the goal has none', () => {
    const instructions = buildCallerInstructions(goal, restaurant);
    expect(instructions).not.toContain('Notes from the diner');
    const withNotes = buildCallerInstructions({ ...goal, notes: 'window seat' }, restaurant);
    expect(withNotes).toContain('window seat');
  });
});
