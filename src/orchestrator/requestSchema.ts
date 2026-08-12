/**
 * Validation for booking requests at the system boundary (CLI / API).
 * The workflow additionally clamps numeric inputs defensively, but malformed
 * requests should be rejected here with readable errors, not discovered as
 * hung workflows or colliding room names.
 */
import { z } from 'zod';

export const restaurantSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1),
  phoneE164: z
    .string()
    .regex(/^\+[1-9]\d{6,14}$/, 'must be E.164, e.g. "+14155550101"'),
});

export const bookingRequestSchema = z.object({
  goal: z.object({
    id: z.string().uuid().optional(),
    userName: z.string().min(1),
    partySize: z.number().int().min(1).max(50),
    dateISO: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD'),
    time: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'must be 24h HH:MM'),
    toleranceMinutes: z.number().int().min(0).max(720),
    notes: z.string().max(500).optional(),
  }),
  restaurants: z
    .array(restaurantSchema)
    .min(1)
    .superRefine((restaurants, ctx) => {
      const seen = new Set<string>();
      for (const r of restaurants) {
        if (seen.has(r.id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `duplicate restaurant id "${r.id}" — ids must be unique (they key rooms and call attempts)`,
          });
        }
        seen.add(r.id);
      }
    }),
  maxConcurrentCalls: z.number().int().min(1).max(200).optional(),
  dialRatePerSecond: z.number().positive().max(50).optional(),
});

export type ValidatedBookingRequest = z.infer<typeof bookingRequestSchema>;
