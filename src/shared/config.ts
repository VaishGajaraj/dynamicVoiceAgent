/**
 * Typed environment configuration. Fail fast, once, at process start.
 * Provider *selection* lives here; provider *construction* lives only in
 * src/agent/pipeline.ts (SPEC.md §4).
 */
import 'dotenv/config';
import { z } from 'zod';

const configSchema = z.object({
  livekitUrl: z.string().min(1),
  livekitApiKey: z.string().min(1),
  livekitApiSecret: z.string().min(1),
  sipOutboundTrunkId: z.string().min(1),

  sttProvider: z.enum(['deepgram']).default('deepgram'),
  sttModel: z.string().default('nova-3'),
  llmProvider: z.enum(['openai']).default('openai'),
  llmModel: z.string().default('gpt-4.1'),
  ttsProvider: z.enum(['cartesia', 'deepgram']).default('cartesia'),
  ttsModel: z.string().default('sonic-2'),

  databaseUrl: z.string().min(1),

  temporalAddress: z.string().default('localhost:7233'),
  temporalNamespace: z.string().default('default'),
  temporalTaskQueue: z.string().default('booking-orchestrator'),

  maxConcurrentCalls: z.coerce.number().int().min(1).max(200).default(30),
  dialRatePerSecond: z.coerce.number().positive().max(50).default(3),
  callTimeoutSeconds: z.coerce.number().int().min(30).default(480),
});

export type AppConfig = z.infer<typeof configSchema>;

export const AGENT_NAME = 'restaurant-caller';

let cached: AppConfig | undefined;

export function loadConfig(): AppConfig {
  if (cached) {
    return cached;
  }
  const parsed = configSchema.safeParse({
    livekitUrl: process.env.LIVEKIT_URL,
    livekitApiKey: process.env.LIVEKIT_API_KEY,
    livekitApiSecret: process.env.LIVEKIT_API_SECRET,
    sipOutboundTrunkId: process.env.SIP_OUTBOUND_TRUNK_ID,
    sttProvider: process.env.STT_PROVIDER,
    sttModel: process.env.STT_MODEL,
    llmProvider: process.env.LLM_PROVIDER,
    llmModel: process.env.LLM_MODEL,
    ttsProvider: process.env.TTS_PROVIDER,
    ttsModel: process.env.TTS_MODEL,
    databaseUrl: process.env.DATABASE_URL,
    temporalAddress: process.env.TEMPORAL_ADDRESS,
    temporalNamespace: process.env.TEMPORAL_NAMESPACE,
    temporalTaskQueue: process.env.TEMPORAL_TASK_QUEUE,
    maxConcurrentCalls: process.env.MAX_CONCURRENT_CALLS,
    dialRatePerSecond: process.env.DIAL_RATE_PER_SECOND,
    callTimeoutSeconds: process.env.CALL_TIMEOUT_SECONDS,
  });
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}\nSee .env.example.`);
  }
  cached = parsed.data;
  return cached;
}
