import type { FastifyInstance } from 'fastify';
import type { WebSocket } from '@fastify/websocket';
import { nanoid } from 'nanoid';
import { logger } from '../utils/logger.js';
import { AIEngineService } from '../services/aiEngine.js';

interface WebSocketMessage {
  type: 'ping' | 'chat' | 'voice_start' | 'voice_data' | 'voice_end' | 'subscribe' | 'unsubscribe';
  payload?: unknown;
  id?: string;
}

interface WebSocketResponse {
  type: 'pong' | 'chat_response' | 'chat_chunk' | 'voice_transcription' | 'voice_audio' | 'error' | 'subscribed' | 'unsubscribed';
  payload: unknown;
  id?: string;
}

interface Connection {
  id: string;
  socket: WebSocket;
  userId?: string;
  subscriptions: Set<string>;
  voiceBuffer: Buffer[];
}

const connections = new Map<string, Connection>();
const aiEngine = new AIEngineService();

function broadcast(channel: string, message: WebSocketResponse) {
  for (const conn of connections.values()) {
    if (conn.subscriptions.has(channel)) {
      conn.socket.send(JSON.stringify(message));
    }
  }
}

async function handleMessage(conn: Connection, message: WebSocketMessage) {
  const { type, payload, id } = message;

  switch (type) {
    case 'ping':
      conn.socket.send(JSON.stringify({ type: 'pong', payload: { timestamp: Date.now() }, id }));
      break;

    case 'chat': {
      const chatPayload = payload as {
        conversationId: string;
        message: string;
        history?: Array<{ role: 'user' | 'assistant'; content: string }>;
        stream?: boolean;
      };

      if (chatPayload.stream) {
        // Stream response
        await aiEngine.streamChat(
          {
            conversationId: chatPayload.conversationId,
            message: chatPayload.message,
            history: chatPayload.history || [],
          },
          (chunk) => {
            conn.socket.send(
              JSON.stringify({
                type: 'chat_chunk',
                payload: { content: chunk, conversationId: chatPayload.conversationId },
                id,
              })
            );
          }
        );

        conn.socket.send(
          JSON.stringify({
            type: 'chat_response',
            payload: { done: true, conversationId: chatPayload.conversationId },
            id,
          })
        );
      } else {
        // Non-streaming response
        const response = await aiEngine.chat({
          conversationId: chatPayload.conversationId,
          message: chatPayload.message,
          history: chatPayload.history || [],
        });

        conn.socket.send(
          JSON.stringify({
            type: 'chat_response',
            payload: { content: response.content, conversationId: chatPayload.conversationId },
            id,
          })
        );
      }
      break;
    }

    case 'voice_start':
      conn.voiceBuffer = [];
      logger.debug({ connId: conn.id }, 'Voice recording started');
      break;

    case 'voice_data': {
      const voicePayload = payload as { audio: string };
      if (voicePayload.audio) {
        conn.voiceBuffer.push(Buffer.from(voicePayload.audio, 'base64'));
      }
      break;
    }

    case 'voice_end': {
      const voiceEndPayload = payload as { format?: string; language?: string };
      const audioBuffer = Buffer.concat(conn.voiceBuffer);
      conn.voiceBuffer = [];

      if (audioBuffer.length > 0) {
        try {
          const transcription = await aiEngine.transcribeVoice({
            audio: audioBuffer.toString('base64'),
            format: voiceEndPayload.format || 'webm',
            language: voiceEndPayload.language,
          });

          conn.socket.send(
            JSON.stringify({
              type: 'voice_transcription',
              payload: transcription,
              id,
            })
          );
        } catch (error) {
          logger.error({ error }, 'Voice transcription failed');
          conn.socket.send(
            JSON.stringify({
              type: 'error',
              payload: { message: 'Voice transcription failed' },
              id,
            })
          );
        }
      }
      break;
    }

    case 'subscribe': {
      const subPayload = payload as { channel: string };
      if (subPayload.channel) {
        conn.subscriptions.add(subPayload.channel);
        conn.socket.send(
          JSON.stringify({
            type: 'subscribed',
            payload: { channel: subPayload.channel },
            id,
          })
        );
      }
      break;
    }

    case 'unsubscribe': {
      const unsubPayload = payload as { channel: string };
      if (unsubPayload.channel) {
        conn.subscriptions.delete(unsubPayload.channel);
        conn.socket.send(
          JSON.stringify({
            type: 'unsubscribed',
            payload: { channel: unsubPayload.channel },
            id,
          })
        );
      }
      break;
    }

    default:
      conn.socket.send(
        JSON.stringify({
          type: 'error',
          payload: { message: `Unknown message type: ${type}` },
          id,
        })
      );
  }
}

export async function registerWebSocket(app: FastifyInstance) {
  app.get('/ws', { websocket: true }, (socket, req) => {
    const connId = nanoid();
    const conn: Connection = {
      id: connId,
      socket,
      subscriptions: new Set(),
      voiceBuffer: [],
    };

    connections.set(connId, conn);
    logger.info({ connId }, 'WebSocket connection established');

    // Extract user from JWT if provided
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      try {
        const token = authHeader.slice(7);
        const decoded = app.jwt.verify(token) as { userId: string };
        conn.userId = decoded.userId;
        logger.debug({ connId, userId: conn.userId }, 'WebSocket authenticated');
      } catch {
        // Continue without authentication
      }
    }

    socket.on('message', async (rawMessage) => {
      try {
        const message: WebSocketMessage = JSON.parse(rawMessage.toString());
        await handleMessage(conn, message);
      } catch (error) {
        logger.error({ error, connId }, 'WebSocket message handling error');
        socket.send(
          JSON.stringify({
            type: 'error',
            payload: { message: 'Invalid message format' },
          })
        );
      }
    });

    socket.on('close', () => {
      connections.delete(connId);
      logger.info({ connId }, 'WebSocket connection closed');
    });

    socket.on('error', (error) => {
      logger.error({ error, connId }, 'WebSocket error');
      connections.delete(connId);
    });

    // Send initial connection confirmation
    socket.send(
      JSON.stringify({
        type: 'connected',
        payload: { connectionId: connId, timestamp: Date.now() },
      })
    );
  });

  // Voice streaming endpoint with real-time TTS
  app.get('/ws/voice', { websocket: true }, (socket, req) => {
    const connId = nanoid();
    logger.info({ connId }, 'Voice WebSocket connection established');

    let voiceBuffer: Buffer[] = [];

    socket.on('message', async (rawMessage) => {
      try {
        const message: WebSocketMessage = JSON.parse(rawMessage.toString());

        if (message.type === 'voice_start') {
          voiceBuffer = [];
        } else if (message.type === 'voice_data') {
          const payload = message.payload as { audio: string };
          voiceBuffer.push(Buffer.from(payload.audio, 'base64'));
        } else if (message.type === 'voice_end') {
          const audioBuffer = Buffer.concat(voiceBuffer);
          voiceBuffer = [];

          // Transcribe
          const transcription = await aiEngine.transcribeVoice({
            audio: audioBuffer.toString('base64'),
            format: 'webm',
          });

          socket.send(
            JSON.stringify({
              type: 'transcription',
              payload: transcription,
            })
          );

          // Get AI response
          const chatPayload = message.payload as { conversationId?: string; history?: Array<{ role: 'user' | 'assistant'; content: string }> };
          const response = await aiEngine.chat({
            conversationId: chatPayload.conversationId || 'voice-session',
            message: transcription.text,
            history: chatPayload.history || [],
          });

          socket.send(
            JSON.stringify({
              type: 'response_text',
              payload: { content: response.content },
            })
          );

          // Synthesize voice
          const synthesis = await aiEngine.synthesizeVoice({
            text: response.content,
          });

          socket.send(
            JSON.stringify({
              type: 'response_audio',
              payload: synthesis,
            })
          );
        }
      } catch (error) {
        logger.error({ error, connId }, 'Voice WebSocket error');
        socket.send(
          JSON.stringify({
            type: 'error',
            payload: { message: 'Voice processing failed' },
          })
        );
      }
    });

    socket.on('close', () => {
      logger.info({ connId }, 'Voice WebSocket connection closed');
    });
  });
}

export { broadcast };
