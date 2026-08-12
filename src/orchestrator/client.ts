/**
 * CLI entry: start a booking run and wait for the result.
 *
 *   npm run book -- examples/booking.json
 */
import { Client, Connection } from '@temporalio/client';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

import { loadConfig } from '../shared/config.js';
import type { BookingRunResult } from '../core/types.js';
import { bookingRequestSchema } from './requestSchema.js';
import type { bookReservationWorkflow, BookingRequest } from './workflows.js';

async function main(): Promise<void> {
  const requestPath = process.argv[2];
  if (!requestPath) {
    console.error('usage: npm run book -- <booking-request.json>');
    process.exit(2);
  }
  const cfg = loadConfig();
  const parsed = bookingRequestSchema.safeParse(JSON.parse(await readFile(requestPath, 'utf8')));
  if (!parsed.success) {
    console.error(`Invalid booking request in ${requestPath}:`);
    for (const issue of parsed.error.issues) {
      console.error(`  ${issue.path.join('.')}: ${issue.message}`);
    }
    process.exit(2);
  }
  // Env config supplies fan-out defaults when the request doesn't set them.
  const request: BookingRequest = {
    ...parsed.data,
    maxConcurrentCalls: parsed.data.maxConcurrentCalls ?? cfg.maxConcurrentCalls,
    dialRatePerSecond: parsed.data.dialRatePerSecond ?? cfg.dialRatePerSecond,
  };

  const connection = await Connection.connect({ address: cfg.temporalAddress });
  const client = new Client({ connection, namespace: cfg.temporalNamespace });

  const workflowId = `booking-${request.goal.id ?? randomUUID()}`;
  const handle = await client.workflow.start<typeof bookReservationWorkflow>(
    'bookReservationWorkflow',
    {
      taskQueue: cfg.temporalTaskQueue,
      workflowId,
      args: [request],
    },
  );
  console.log(`started ${workflowId} — fanning out ${request.restaurants.length} call(s)`);

  const result: BookingRunResult = await handle.result();
  if (result.outcome === 'booked' && result.reservation) {
    console.log(
      `BOOKED: ${result.reservation.restaurantName} at ${result.reservation.details.confirmedTime} (reservation ${result.reservation.reservationId})`,
    );
  } else {
    console.log('No reservation could be secured.');
  }
  for (const call of result.callOutcomes) {
    console.log(`  ${call.restaurantId}: ${call.status}${call.detail ? ` — ${call.detail}` : ''}`);
  }
  await connection.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
