import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { nanoid } from 'nanoid';
import { authenticate } from '../middleware/auth.js';
import { NotFoundError } from '../middleware/errorHandler.js';
import { AIEngineService } from '../services/aiEngine.js';

const createConversationSchema = z.object({
  title: z.string().optional(),
  agentId: z.string().optional(),
});

const sendMessageSchema = z.object({
  content: z.string().min(1),
  type: z.enum(['text', 'voice']).default('text'),
});

// In-memory store (replace with Prisma)
interface Message {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  type: 'text' | 'voice';
  createdAt: Date;
}

interface Conversation {
  id: string;
  userId: string;
  title: string;
  agentId?: string;
  messages: Message[];
  createdAt: Date;
  updatedAt: Date;
}

const conversations = new Map<string, Conversation>();

export async function conversationRoutes(app: FastifyInstance) {
  const aiEngine = new AIEngineService();

  // List conversations
  app.get('/', {
    preHandler: [authenticate],
    schema: {
      description: 'List all conversations for the current user',
      tags: ['Conversations'],
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          limit: { type: 'number', default: 20 },
          offset: { type: 'number', default: 0 },
        },
      },
    },
    handler: async (request, reply) => {
      const { limit = 20, offset = 0 } = request.query as { limit?: number; offset?: number };

      const userConversations = Array.from(conversations.values())
        .filter((c) => c.userId === request.user.userId)
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .slice(offset, offset + limit);

      return reply.send({
        success: true,
        data: {
          conversations: userConversations.map((c) => ({
            id: c.id,
            title: c.title,
            agentId: c.agentId,
            messageCount: c.messages.length,
            lastMessage: c.messages[c.messages.length - 1]?.content?.slice(0, 100),
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
          })),
          total: userConversations.length,
        },
      });
    },
  });

  // Create conversation
  app.post('/', {
    preHandler: [authenticate],
    schema: {
      description: 'Create a new conversation',
      tags: ['Conversations'],
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          agentId: { type: 'string' },
        },
      },
    },
    handler: async (request, reply) => {
      const body = createConversationSchema.parse(request.body);

      const conversation: Conversation = {
        id: nanoid(),
        userId: request.user.userId,
        title: body.title || 'New Conversation',
        agentId: body.agentId,
        messages: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      conversations.set(conversation.id, conversation);

      return reply.status(201).send({
        success: true,
        data: { conversation },
      });
    },
  });

  // Get conversation
  app.get('/:id', {
    preHandler: [authenticate],
    schema: {
      description: 'Get a conversation by ID',
      tags: ['Conversations'],
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string' },
        },
      },
    },
    handler: async (request, reply) => {
      const { id } = request.params as { id: string };

      const conversation = conversations.get(id);
      if (!conversation || conversation.userId !== request.user.userId) {
        throw new NotFoundError('Conversation');
      }

      return reply.send({
        success: true,
        data: { conversation },
      });
    },
  });

  // Send message
  app.post('/:id/messages', {
    preHandler: [authenticate],
    schema: {
      description: 'Send a message in a conversation',
      tags: ['Conversations'],
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string' },
        },
      },
      body: {
        type: 'object',
        required: ['content'],
        properties: {
          content: { type: 'string' },
          type: { type: 'string', enum: ['text', 'voice'] },
        },
      },
    },
    handler: async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = sendMessageSchema.parse(request.body);

      const conversation = conversations.get(id);
      if (!conversation || conversation.userId !== request.user.userId) {
        throw new NotFoundError('Conversation');
      }

      // Add user message
      const userMessage: Message = {
        id: nanoid(),
        conversationId: id,
        role: 'user',
        content: body.content,
        type: body.type,
        createdAt: new Date(),
      };
      conversation.messages.push(userMessage);

      // Get AI response
      const aiResponse = await aiEngine.chat({
        conversationId: id,
        message: body.content,
        history: conversation.messages.slice(0, -1).map((m) => ({
          role: m.role,
          content: m.content,
        })),
        agentId: conversation.agentId,
      });

      // Add assistant message
      const assistantMessage: Message = {
        id: nanoid(),
        conversationId: id,
        role: 'assistant',
        content: aiResponse.content,
        type: 'text',
        createdAt: new Date(),
      };
      conversation.messages.push(assistantMessage);
      conversation.updatedAt = new Date();

      // Auto-generate title if first message
      if (conversation.messages.length === 2 && conversation.title === 'New Conversation') {
        conversation.title = body.content.slice(0, 50) + (body.content.length > 50 ? '...' : '');
      }

      return reply.send({
        success: true,
        data: {
          userMessage,
          assistantMessage,
        },
      });
    },
  });

  // Delete conversation
  app.delete('/:id', {
    preHandler: [authenticate],
    schema: {
      description: 'Delete a conversation',
      tags: ['Conversations'],
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string' },
        },
      },
    },
    handler: async (request, reply) => {
      const { id } = request.params as { id: string };

      const conversation = conversations.get(id);
      if (!conversation || conversation.userId !== request.user.userId) {
        throw new NotFoundError('Conversation');
      }

      conversations.delete(id);

      return reply.send({
        success: true,
        data: { deleted: true },
      });
    },
  });
}
