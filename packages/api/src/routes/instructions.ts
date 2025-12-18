import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { nanoid } from 'nanoid';
import { authenticate } from '../middleware/auth.js';
import { NotFoundError } from '../middleware/errorHandler.js';

const createInstructionSchema = z.object({
  name: z.string().min(1).max(100),
  content: z.string().min(1),
  isActive: z.boolean().default(true),
  priority: z.number().min(0).max(100).default(50),
  scope: z.enum(['global', 'conversation', 'agent']).default('global'),
  agentId: z.string().optional(),
});

const updateInstructionSchema = createInstructionSchema.partial();

interface Instruction {
  id: string;
  userId: string;
  name: string;
  content: string;
  isActive: boolean;
  priority: number;
  scope: 'global' | 'conversation' | 'agent';
  agentId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const instructions = new Map<string, Instruction>();

export async function instructionRoutes(app: FastifyInstance) {
  // List instructions
  app.get('/', {
    preHandler: [authenticate],
    schema: {
      description: 'List all instructions for the current user',
      tags: ['Instructions'],
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['global', 'conversation', 'agent'] },
          agentId: { type: 'string' },
          activeOnly: { type: 'boolean' },
        },
      },
    },
    handler: async (request, reply) => {
      const { scope, agentId, activeOnly } = request.query as {
        scope?: string;
        agentId?: string;
        activeOnly?: boolean;
      };

      let userInstructions = Array.from(instructions.values()).filter(
        (i) => i.userId === request.user.userId
      );

      if (scope) {
        userInstructions = userInstructions.filter((i) => i.scope === scope);
      }

      if (agentId) {
        userInstructions = userInstructions.filter((i) => i.agentId === agentId);
      }

      if (activeOnly) {
        userInstructions = userInstructions.filter((i) => i.isActive);
      }

      userInstructions = userInstructions.sort((a, b) => b.priority - a.priority);

      return reply.send({
        success: true,
        data: {
          instructions: userInstructions,
        },
      });
    },
  });

  // Create instruction
  app.post('/', {
    preHandler: [authenticate],
    schema: {
      description: 'Create a new instruction',
      tags: ['Instructions'],
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['name', 'content'],
        properties: {
          name: { type: 'string' },
          content: { type: 'string' },
          isActive: { type: 'boolean' },
          priority: { type: 'number' },
          scope: { type: 'string', enum: ['global', 'conversation', 'agent'] },
          agentId: { type: 'string' },
        },
      },
    },
    handler: async (request, reply) => {
      const body = createInstructionSchema.parse(request.body);

      const instruction: Instruction = {
        id: nanoid(),
        userId: request.user.userId,
        name: body.name,
        content: body.content,
        isActive: body.isActive,
        priority: body.priority,
        scope: body.scope,
        agentId: body.agentId,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      instructions.set(instruction.id, instruction);

      return reply.status(201).send({
        success: true,
        data: { instruction },
      });
    },
  });

  // Get instruction
  app.get('/:id', {
    preHandler: [authenticate],
    schema: {
      description: 'Get an instruction by ID',
      tags: ['Instructions'],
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

      const instruction = instructions.get(id);
      if (!instruction || instruction.userId !== request.user.userId) {
        throw new NotFoundError('Instruction');
      }

      return reply.send({
        success: true,
        data: { instruction },
      });
    },
  });

  // Update instruction
  app.patch('/:id', {
    preHandler: [authenticate],
    schema: {
      description: 'Update an instruction',
      tags: ['Instructions'],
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
        properties: {
          name: { type: 'string' },
          content: { type: 'string' },
          isActive: { type: 'boolean' },
          priority: { type: 'number' },
          scope: { type: 'string' },
          agentId: { type: 'string' },
        },
      },
    },
    handler: async (request, reply) => {
      const { id } = request.params as { id: string };
      const updates = updateInstructionSchema.parse(request.body);

      const instruction = instructions.get(id);
      if (!instruction || instruction.userId !== request.user.userId) {
        throw new NotFoundError('Instruction');
      }

      Object.assign(instruction, updates, { updatedAt: new Date() });

      return reply.send({
        success: true,
        data: { instruction },
      });
    },
  });

  // Delete instruction
  app.delete('/:id', {
    preHandler: [authenticate],
    schema: {
      description: 'Delete an instruction',
      tags: ['Instructions'],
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

      const instruction = instructions.get(id);
      if (!instruction || instruction.userId !== request.user.userId) {
        throw new NotFoundError('Instruction');
      }

      instructions.delete(id);

      return reply.send({
        success: true,
        data: { deleted: true },
      });
    },
  });

  // Get compiled instructions for context
  app.get('/compile', {
    preHandler: [authenticate],
    schema: {
      description: 'Get compiled instructions for use in AI context',
      tags: ['Instructions'],
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          agentId: { type: 'string' },
          conversationId: { type: 'string' },
        },
      },
    },
    handler: async (request, reply) => {
      const { agentId } = request.query as { agentId?: string };

      let userInstructions = Array.from(instructions.values())
        .filter((i) => i.userId === request.user.userId && i.isActive)
        .sort((a, b) => b.priority - a.priority);

      // Filter by scope
      userInstructions = userInstructions.filter((i) => {
        if (i.scope === 'global') return true;
        if (i.scope === 'agent' && i.agentId === agentId) return true;
        return false;
      });

      const compiled = userInstructions.map((i) => i.content).join('\n\n');

      return reply.send({
        success: true,
        data: {
          compiled,
          count: userInstructions.length,
          instructions: userInstructions.map((i) => ({
            id: i.id,
            name: i.name,
            priority: i.priority,
          })),
        },
      });
    },
  });
}
