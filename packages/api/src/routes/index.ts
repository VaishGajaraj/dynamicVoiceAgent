import type { FastifyInstance } from 'fastify';
import { authRoutes } from './auth.js';
import { conversationRoutes } from './conversations.js';
import { memoryRoutes } from './memory.js';
import { fileRoutes } from './files.js';
import { instructionRoutes } from './instructions.js';
import { agentRoutes } from './agents.js';

export async function registerRoutes(app: FastifyInstance) {
  // API v1 routes
  app.register(
    async (api) => {
      api.register(authRoutes, { prefix: '/auth' });
      api.register(conversationRoutes, { prefix: '/conversations' });
      api.register(memoryRoutes, { prefix: '/memory' });
      api.register(fileRoutes, { prefix: '/files' });
      api.register(instructionRoutes, { prefix: '/instructions' });
      api.register(agentRoutes, { prefix: '/agents' });
    },
    { prefix: '/api/v1' }
  );
}
