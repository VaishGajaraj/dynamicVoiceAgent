/**
 * The ONE file that knows provider names (SPEC.md §4).
 *
 * Maps env-selected providers to LiveKit plugin instances for the cascaded
 * STT → LLM → TTS pipeline. Swapping any provider — or replacing the whole
 * cascade with a speech-to-speech RealtimeModel — happens here and nowhere
 * else; the brain, tools, and orchestrator never change.
 */
import type { llm, stt, tts } from '@livekit/agents';
import * as cartesia from '@livekit/agents-plugin-cartesia';
import * as deepgram from '@livekit/agents-plugin-deepgram';
import * as openai from '@livekit/agents-plugin-openai';

import type { AppConfig } from '../shared/config.js';

export interface CascadedPipeline {
  stt: stt.STT;
  llm: llm.LLM;
  tts: tts.TTS;
}

export function buildCascadedPipeline(cfg: AppConfig): CascadedPipeline {
  return {
    stt: buildStt(cfg),
    llm: buildLlm(cfg),
    tts: buildTts(cfg),
  };
}

function buildStt(cfg: AppConfig): stt.STT {
  switch (cfg.sttProvider) {
    case 'deepgram':
      return new deepgram.STT({ model: cfg.sttModel });
  }
}

function buildLlm(cfg: AppConfig): llm.LLM {
  switch (cfg.llmProvider) {
    case 'openai':
      return new openai.LLM({ model: cfg.llmModel });
  }
}

function buildTts(cfg: AppConfig): tts.TTS {
  switch (cfg.ttsProvider) {
    case 'cartesia':
      return new cartesia.TTS({ model: cfg.ttsModel });
    case 'deepgram':
      return new deepgram.TTS({ model: cfg.ttsModel });
  }
}
