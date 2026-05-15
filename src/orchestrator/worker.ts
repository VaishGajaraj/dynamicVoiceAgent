/**
 * Temporal worker hosting the booking workflow and its activities.
 * Run with: npm run orchestrator
 */
import { NativeConnection, Worker } from '@temporalio/worker';
import { fileURLToPath } from 'node:url';

import { loadConfig } from '../shared/config.js';
import * as activities from './activities.js';

async function main(): Promise<void> {
  const cfg = loadConfig();
  const connection = await NativeConnection.connect({ address: cfg.temporalAddress });
  try {
    // Under tsx (dev) this file is .ts; after tsc (prod) it is .js. Point the
    // workflow bundler at the matching sibling.
    const ext = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
    const worker = await Worker.create({
      connection,
      namespace: cfg.temporalNamespace,
      taskQueue: cfg.temporalTaskQueue,
      workflowsPath: fileURLToPath(new URL(`./workflows.${ext}`, import.meta.url)),
      activities,
    });
    console.log(`orchestrator worker up: queue=${cfg.temporalTaskQueue}`);
    await worker.run();
  } finally {
    await connection.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
