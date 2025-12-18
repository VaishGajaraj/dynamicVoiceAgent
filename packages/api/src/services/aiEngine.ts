import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { AppError } from '../middleware/errorHandler.js';

interface ChatRequest {
  conversationId: string;
  message: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  agentId?: string;
  systemPrompt?: string;
}

interface ChatResponse {
  content: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

interface EmbeddingResponse {
  embedding: number[];
}

interface MemorySearchRequest {
  userId: string;
  query: string;
  limit: number;
  type?: string;
}

interface MemorySearchResponse {
  memories: Array<{
    id: string;
    content: string;
    score: number;
    type: string;
  }>;
}

interface TextExtractionRequest {
  content: string;
  mimeType: string;
  filename: string;
}

interface TextExtractionResponse {
  text: string;
  metadata?: Record<string, unknown>;
}

interface DocumentAnalysisRequest {
  content: string;
  prompt: string;
  filename: string;
}

interface DocumentAnalysisResponse {
  result: string;
}

interface VoiceTranscriptionRequest {
  audio: string; // base64
  format: string;
  language?: string;
}

interface VoiceTranscriptionResponse {
  text: string;
  confidence: number;
  language: string;
}

interface VoiceSynthesisRequest {
  text: string;
  voiceId?: string;
  speed?: number;
}

interface VoiceSynthesisResponse {
  audio: string; // base64
  format: string;
  duration: number;
}

export class AIEngineService {
  private baseUrl: string;

  constructor() {
    this.baseUrl = config.aiEngineUrl;
  }

  private async request<T>(endpoint: string, data: unknown): Promise<T> {
    try {
      const response = await fetch(`${this.baseUrl}${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(data),
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({ detail: 'Unknown error' }));
        throw new AppError(
          error.detail || 'AI Engine request failed',
          response.status,
          'AI_ENGINE_ERROR'
        );
      }

      return response.json();
    } catch (error) {
      if (error instanceof AppError) throw error;

      logger.error({ error, endpoint }, 'AI Engine request failed');

      // Return mock response for development when AI engine is not running
      return this.getMockResponse<T>(endpoint, data);
    }
  }

  private getMockResponse<T>(endpoint: string, data: unknown): T {
    logger.warn({ endpoint }, 'Using mock response - AI Engine not available');

    if (endpoint === '/api/v1/chat') {
      return {
        content:
          "I'm currently running in mock mode. The AI engine is not connected. Please ensure the Python backend is running.",
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      } as T;
    }

    if (endpoint === '/api/v1/embedding') {
      return {
        embedding: new Array(1536).fill(0).map(() => Math.random() - 0.5),
      } as T;
    }

    if (endpoint === '/api/v1/memory/search') {
      return { memories: [] } as T;
    }

    if (endpoint === '/api/v1/extract-text') {
      return { text: 'Mock extracted text', metadata: {} } as T;
    }

    if (endpoint === '/api/v1/analyze-document') {
      return { result: 'Mock document analysis' } as T;
    }

    if (endpoint === '/api/v1/voice/transcribe') {
      return { text: 'Mock transcription', confidence: 0.9, language: 'en' } as T;
    }

    if (endpoint === '/api/v1/voice/synthesize') {
      return { audio: '', format: 'mp3', duration: 0 } as T;
    }

    throw new AppError('AI Engine not available', 503, 'AI_ENGINE_UNAVAILABLE');
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    return this.request<ChatResponse>('/api/v1/chat', request);
  }

  async generateEmbedding(text: string): Promise<EmbeddingResponse> {
    return this.request<EmbeddingResponse>('/api/v1/embedding', { text });
  }

  async searchMemory(request: MemorySearchRequest): Promise<MemorySearchResponse> {
    return this.request<MemorySearchResponse>('/api/v1/memory/search', request);
  }

  async extractText(request: TextExtractionRequest): Promise<TextExtractionResponse> {
    return this.request<TextExtractionResponse>('/api/v1/extract-text', request);
  }

  async analyzeDocument(request: DocumentAnalysisRequest): Promise<DocumentAnalysisResponse> {
    return this.request<DocumentAnalysisResponse>('/api/v1/analyze-document', request);
  }

  async transcribeVoice(request: VoiceTranscriptionRequest): Promise<VoiceTranscriptionResponse> {
    return this.request<VoiceTranscriptionResponse>('/api/v1/voice/transcribe', request);
  }

  async synthesizeVoice(request: VoiceSynthesisRequest): Promise<VoiceSynthesisResponse> {
    return this.request<VoiceSynthesisResponse>('/api/v1/voice/synthesize', request);
  }

  async streamChat(
    request: ChatRequest,
    onChunk: (chunk: string) => void
  ): Promise<void> {
    try {
      const response = await fetch(`${this.baseUrl}/api/v1/chat/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(request),
      });

      if (!response.ok) {
        throw new AppError('AI Engine stream request failed', response.status, 'AI_ENGINE_ERROR');
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new AppError('No response body', 500, 'NO_RESPONSE_BODY');
      }

      const decoder = new TextDecoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        const lines = chunk.split('\n').filter((line) => line.startsWith('data: '));

        for (const line of lines) {
          const data = line.slice(6);
          if (data === '[DONE]') continue;

          try {
            const parsed = JSON.parse(data);
            if (parsed.content) {
              onChunk(parsed.content);
            }
          } catch {
            // Skip invalid JSON
          }
        }
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      logger.error({ error }, 'AI Engine stream failed');
      onChunk("I'm currently running in mock mode. The AI engine is not connected.");
    }
  }
}
