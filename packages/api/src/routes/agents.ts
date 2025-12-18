import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { nanoid } from 'nanoid';
import { authenticate } from '../middleware/auth.js';
import { NotFoundError } from '../middleware/errorHandler.js';

const createAgentSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().optional(),
  systemPrompt: z.string().min(1),
  model: z.enum(['gpt-4', 'gpt-3.5-turbo', 'claude-3-opus', 'claude-3-sonnet']).default('gpt-4'),
  temperature: z.number().min(0).max(2).default(0.7),
  maxTokens: z.number().min(100).max(128000).default(4096),
  voiceEnabled: z.boolean().default(false),
  voiceId: z.string().optional(),
  tools: z.array(z.string()).default([]),
  metadata: z.record(z.unknown()).optional(),
});

const updateAgentSchema = createAgentSchema.partial();

interface Agent {
  id: string;
  userId: string;
  name: string;
  description?: string;
  systemPrompt: string;
  model: string;
  temperature: number;
  maxTokens: number;
  voiceEnabled: boolean;
  voiceId?: string;
  tools: string[];
  metadata: Record<string, unknown>;
  isPublic: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const agents = new Map<string, Agent>();

// Create some default agents
const defaultAgents: Omit<Agent, 'userId'>[] = [
  {
    id: 'default-assistant',
    name: 'General Assistant',
    description: 'A helpful general-purpose assistant',
    systemPrompt: 'You are a helpful, friendly assistant. Be concise and accurate.',
    model: 'gpt-4',
    temperature: 0.7,
    maxTokens: 4096,
    voiceEnabled: true,
    tools: [],
    metadata: {},
    isPublic: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: 'code-assistant',
    name: 'Code Assistant',
    description: 'Specialized in programming and software development',
    systemPrompt:
      'You are an expert software engineer. Help with coding questions, debugging, and best practices. Always provide clean, well-documented code.',
    model: 'gpt-4',
    temperature: 0.3,
    maxTokens: 8192,
    voiceEnabled: false,
    tools: ['code_interpreter'],
    metadata: { specialty: 'programming' },
    isPublic: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: 'research-assistant',
    name: 'Research Assistant',
    description: 'Helps with research and information synthesis',
    systemPrompt:
      'You are a research assistant. Help users find, analyze, and synthesize information. Cite sources when possible and maintain academic rigor.',
    model: 'claude-3-opus',
    temperature: 0.5,
    maxTokens: 16384,
    voiceEnabled: false,
    tools: ['web_search', 'document_analysis'],
    metadata: { specialty: 'research' },
    isPublic: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
];

export async function agentRoutes(app: FastifyInstance) {
  // List agents
  app.get('/', {
    preHandler: [authenticate],
    schema: {
      description: 'List all agents (user-created and public)',
      tags: ['Agents'],
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          includePublic: { type: 'boolean', default: true },
        },
      },
    },
    handler: async (request, reply) => {
      const { includePublic = true } = request.query as { includePublic?: boolean };

      const userAgents = Array.from(agents.values()).filter(
        (a) => a.userId === request.user.userId
      );

      const publicAgents = includePublic
        ? defaultAgents.map((a) => ({ ...a, userId: 'system' }))
        : [];

      const allAgents = [...userAgents, ...publicAgents].sort(
        (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()
      );

      return reply.send({
        success: true,
        data: {
          agents: allAgents.map((a) => ({
            id: a.id,
            name: a.name,
            description: a.description,
            model: a.model,
            voiceEnabled: a.voiceEnabled,
            isPublic: a.isPublic,
            isOwner: a.userId === request.user.userId,
            createdAt: a.createdAt,
          })),
        },
      });
    },
  });

  // Create agent
  app.post('/', {
    preHandler: [authenticate],
    schema: {
      description: 'Create a new agent',
      tags: ['Agents'],
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['name', 'systemPrompt'],
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          systemPrompt: { type: 'string' },
          model: { type: 'string' },
          temperature: { type: 'number' },
          maxTokens: { type: 'number' },
          voiceEnabled: { type: 'boolean' },
          voiceId: { type: 'string' },
          tools: { type: 'array', items: { type: 'string' } },
          metadata: { type: 'object' },
        },
      },
    },
    handler: async (request, reply) => {
      const body = createAgentSchema.parse(request.body);

      const agent: Agent = {
        id: nanoid(),
        userId: request.user.userId,
        name: body.name,
        description: body.description,
        systemPrompt: body.systemPrompt,
        model: body.model,
        temperature: body.temperature,
        maxTokens: body.maxTokens,
        voiceEnabled: body.voiceEnabled,
        voiceId: body.voiceId,
        tools: body.tools,
        metadata: body.metadata || {},
        isPublic: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      agents.set(agent.id, agent);

      return reply.status(201).send({
        success: true,
        data: { agent },
      });
    },
  });

  // Get agent
  app.get('/:id', {
    preHandler: [authenticate],
    schema: {
      description: 'Get an agent by ID',
      tags: ['Agents'],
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

      // Check default agents first
      const defaultAgent = defaultAgents.find((a) => a.id === id);
      if (defaultAgent) {
        return reply.send({
          success: true,
          data: { agent: { ...defaultAgent, userId: 'system', isOwner: false } },
        });
      }

      const agent = agents.get(id);
      if (!agent || (agent.userId !== request.user.userId && !agent.isPublic)) {
        throw new NotFoundError('Agent');
      }

      return reply.send({
        success: true,
        data: {
          agent: {
            ...agent,
            isOwner: agent.userId === request.user.userId,
          },
        },
      });
    },
  });

  // Update agent
  app.patch('/:id', {
    preHandler: [authenticate],
    schema: {
      description: 'Update an agent',
      tags: ['Agents'],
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
          description: { type: 'string' },
          systemPrompt: { type: 'string' },
          model: { type: 'string' },
          temperature: { type: 'number' },
          maxTokens: { type: 'number' },
          voiceEnabled: { type: 'boolean' },
          voiceId: { type: 'string' },
          tools: { type: 'array', items: { type: 'string' } },
          metadata: { type: 'object' },
        },
      },
    },
    handler: async (request, reply) => {
      const { id } = request.params as { id: string };
      const updates = updateAgentSchema.parse(request.body);

      const agent = agents.get(id);
      if (!agent || agent.userId !== request.user.userId) {
        throw new NotFoundError('Agent');
      }

      Object.assign(agent, updates, { updatedAt: new Date() });

      return reply.send({
        success: true,
        data: { agent },
      });
    },
  });

  // Delete agent
  app.delete('/:id', {
    preHandler: [authenticate],
    schema: {
      description: 'Delete an agent',
      tags: ['Agents'],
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

      const agent = agents.get(id);
      if (!agent || agent.userId !== request.user.userId) {
        throw new NotFoundError('Agent');
      }

      agents.delete(id);

      return reply.send({
        success: true,
        data: { deleted: true },
      });
    },
  });

  // Clone agent
  app.post('/:id/clone', {
    preHandler: [authenticate],
    schema: {
      description: 'Clone an existing agent',
      tags: ['Agents'],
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

      // Check default agents first
      let sourceAgent: Agent | undefined;
      const defaultAgent = defaultAgents.find((a) => a.id === id);
      if (defaultAgent) {
        sourceAgent = { ...defaultAgent, userId: 'system' } as Agent;
      } else {
        sourceAgent = agents.get(id);
      }

      if (!sourceAgent || (!sourceAgent.isPublic && sourceAgent.userId !== request.user.userId)) {
        throw new NotFoundError('Agent');
      }

      const clonedAgent: Agent = {
        ...sourceAgent,
        id: nanoid(),
        userId: request.user.userId,
        name: `${sourceAgent.name} (Copy)`,
        isPublic: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      agents.set(clonedAgent.id, clonedAgent);

      return reply.status(201).send({
        success: true,
        data: { agent: clonedAgent },
      });
    },
  });
}
