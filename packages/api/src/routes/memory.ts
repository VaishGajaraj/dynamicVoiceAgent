import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { nanoid } from 'nanoid';
import { authenticate } from '../middleware/auth.js';
import { NotFoundError } from '../middleware/errorHandler.js';
import { AIEngineService } from '../services/aiEngine.js';

const createMemorySchema = z.object({
  content: z.string().min(1),
  type: z.enum(['fact', 'preference', 'context', 'instruction']).default('fact'),
  metadata: z.record(z.unknown()).optional(),
});

const searchMemorySchema = z.object({
  query: z.string().min(1),
  limit: z.number().min(1).max(100).default(10),
  type: z.enum(['fact', 'preference', 'context', 'instruction']).optional(),
});

interface Memory {
  id: string;
  userId: string;
  content: string;
  type: 'fact' | 'preference' | 'context' | 'instruction';
  embedding?: number[];
  metadata: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const memories = new Map<string, Memory>();

export async function memoryRoutes(app: FastifyInstance) {
  const aiEngine = new AIEngineService();

  // List memories
  app.get('/', {
    preHandler: [authenticate],
    schema: {
      description: 'List all memories for the current user',
      tags: ['Memory'],
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          limit: { type: 'number', default: 50 },
          offset: { type: 'number', default: 0 },
          type: { type: 'string', enum: ['fact', 'preference', 'context', 'instruction'] },
        },
      },
    },
    handler: async (request, reply) => {
      const { limit = 50, offset = 0, type } = request.query as {
        limit?: number;
        offset?: number;
        type?: string;
      };

      let userMemories = Array.from(memories.values()).filter(
        (m) => m.userId === request.user.userId
      );

      if (type) {
        userMemories = userMemories.filter((m) => m.type === type);
      }

      userMemories = userMemories
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(offset, offset + limit);

      return reply.send({
        success: true,
        data: {
          memories: userMemories.map((m) => ({
            id: m.id,
            content: m.content,
            type: m.type,
            metadata: m.metadata,
            createdAt: m.createdAt,
          })),
          total: userMemories.length,
        },
      });
    },
  });

  // Create memory
  app.post('/', {
    preHandler: [authenticate],
    schema: {
      description: 'Create a new memory entry',
      tags: ['Memory'],
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['content'],
        properties: {
          content: { type: 'string' },
          type: { type: 'string', enum: ['fact', 'preference', 'context', 'instruction'] },
          metadata: { type: 'object' },
        },
      },
    },
    handler: async (request, reply) => {
      const body = createMemorySchema.parse(request.body);

      // Generate embedding via AI engine
      let embedding: number[] | undefined;
      try {
        const embeddingResult = await aiEngine.generateEmbedding(body.content);
        embedding = embeddingResult.embedding;
      } catch {
        // Continue without embedding if AI engine is unavailable
      }

      const memory: Memory = {
        id: nanoid(),
        userId: request.user.userId,
        content: body.content,
        type: body.type,
        embedding,
        metadata: body.metadata || {},
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      memories.set(memory.id, memory);

      return reply.status(201).send({
        success: true,
        data: {
          memory: {
            id: memory.id,
            content: memory.content,
            type: memory.type,
            metadata: memory.metadata,
            createdAt: memory.createdAt,
          },
        },
      });
    },
  });

  // Search memories (semantic search)
  app.post('/search', {
    preHandler: [authenticate],
    schema: {
      description: 'Semantic search through memories',
      tags: ['Memory'],
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['query'],
        properties: {
          query: { type: 'string' },
          limit: { type: 'number', default: 10 },
          type: { type: 'string', enum: ['fact', 'preference', 'context', 'instruction'] },
        },
      },
    },
    handler: async (request, reply) => {
      const body = searchMemorySchema.parse(request.body);

      // Search via AI engine
      const results = await aiEngine.searchMemory({
        userId: request.user.userId,
        query: body.query,
        limit: body.limit,
        type: body.type,
      });

      return reply.send({
        success: true,
        data: {
          results: results.memories,
        },
      });
    },
  });

  // Get memory by ID
  app.get('/:id', {
    preHandler: [authenticate],
    schema: {
      description: 'Get a memory by ID',
      tags: ['Memory'],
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

      const memory = memories.get(id);
      if (!memory || memory.userId !== request.user.userId) {
        throw new NotFoundError('Memory');
      }

      return reply.send({
        success: true,
        data: { memory },
      });
    },
  });

  // Delete memory
  app.delete('/:id', {
    preHandler: [authenticate],
    schema: {
      description: 'Delete a memory',
      tags: ['Memory'],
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

      const memory = memories.get(id);
      if (!memory || memory.userId !== request.user.userId) {
        throw new NotFoundError('Memory');
      }

      memories.delete(id);

      return reply.send({
        success: true,
        data: { deleted: true },
      });
    },
  });

  // Bulk import memories
  app.post('/import', {
    preHandler: [authenticate],
    schema: {
      description: 'Bulk import memories',
      tags: ['Memory'],
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['memories'],
        properties: {
          memories: {
            type: 'array',
            items: {
              type: 'object',
              required: ['content'],
              properties: {
                content: { type: 'string' },
                type: { type: 'string' },
                metadata: { type: 'object' },
              },
            },
          },
        },
      },
    },
    handler: async (request, reply) => {
      const { memories: memoriesToImport } = request.body as {
        memories: Array<{ content: string; type?: string; metadata?: Record<string, unknown> }>;
      };

      const imported: Memory[] = [];

      for (const m of memoriesToImport) {
        const memory: Memory = {
          id: nanoid(),
          userId: request.user.userId,
          content: m.content,
          type: (m.type as Memory['type']) || 'fact',
          metadata: m.metadata || {},
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        memories.set(memory.id, memory);
        imported.push(memory);
      }

      return reply.status(201).send({
        success: true,
        data: {
          imported: imported.length,
          memories: imported.map((m) => ({ id: m.id, content: m.content })),
        },
      });
    },
  });
}
