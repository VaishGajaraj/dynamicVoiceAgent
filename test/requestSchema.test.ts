import { describe, expect, it } from 'vitest';

import { bookingRequestSchema } from '../src/orchestrator/requestSchema.js';

const valid = {
  goal: {
    userName: 'Alex',
    partySize: 4,
    dateISO: '2026-08-15',
    time: '19:00',
    toleranceMinutes: 30,
  },
  restaurants: [
    { id: 'luigis', name: "Luigi's", phoneE164: '+14155550101' },
    { id: 'sakura', name: 'Sakura House', phoneE164: '+14155550102' },
  ],
};

describe('bookingRequestSchema', () => {
  it('accepts a well-formed request', () => {
    expect(bookingRequestSchema.safeParse(valid).success).toBe(true);
  });

  it('rejects duplicate restaurant ids (they key rooms and attempts)', () => {
    const result = bookingRequestSchema.safeParse({
      ...valid,
      restaurants: [valid.restaurants[0], valid.restaurants[0]],
    });
    expect(result.success).toBe(false);
  });

  it('rejects a zero dial rate (would make the workflow sleep forever)', () => {
    const result = bookingRequestSchema.safeParse({ ...valid, dialRatePerSecond: 0 });
    expect(result.success).toBe(false);
  });

  it('rejects non-E.164 phone numbers', () => {
    const result = bookingRequestSchema.safeParse({
      ...valid,
      restaurants: [{ id: 'x', name: 'X', phoneE164: '415-555-0101' }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects malformed times and dates', () => {
    expect(
      bookingRequestSchema.safeParse({ ...valid, goal: { ...valid.goal, time: '7pm' } }).success,
    ).toBe(false);
    expect(
      bookingRequestSchema.safeParse({ ...valid, goal: { ...valid.goal, dateISO: '15/08/2026' } })
        .success,
    ).toBe(false);
  });
});
