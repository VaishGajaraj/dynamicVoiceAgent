/**
 * The paradigm-agnostic seam between the brain and whatever moves audio.
 *
 * Today the only implementation wraps a LiveKit cascaded pipeline
 * (src/agent/). A speech-to-speech (RealtimeModel) implementation, a web
 * transport, or a text-chat harness implement this same interface without
 * touching the brain, tools, or orchestrator. See SPEC.md §4.
 */

export interface VoiceToolBinding {
  name: string;
  description: string;
  /** JSON Schema for the tool arguments (provider-neutral wire format). */
  parametersJsonSchema: Record<string, unknown>;
  execute: (args: Record<string, unknown>) => Promise<string>;
}

export interface VoiceSession {
  /** Speak to the far end. Resolves when playback finishes or is interrupted. */
  say(text: string, opts?: { allowInterruptions?: boolean }): Promise<void>;
  /** Cut off any in-flight agent speech (barge-in from our side). */
  interrupt(): void;
  /** Subscribe to user (far-end) transcripts as they finalize. */
  onUserTranscript(handler: (transcript: string, isFinal: boolean) => void): void;
  /** Expose a tool to the model driving this session. */
  registerTool(tool: VoiceToolBinding): void;
  /** Tear down the session and release the transport. */
  close(): Promise<void>;
}
