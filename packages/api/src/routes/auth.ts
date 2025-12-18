import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { nanoid } from 'nanoid';
import { authenticate } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().min(1).max(100),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

// In-memory store for demo (replace with Prisma in production)
const users = new Map<string, { id: string; email: string; name: string; passwordHash: string }>();

export async function authRoutes(app: FastifyInstance) {
  // Register
  app.post('/register', {
    schema: {
      description: 'Register a new user',
      tags: ['Auth'],
      body: {
        type: 'object',
        required: ['email', 'password', 'name'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8 },
          name: { type: 'string' },
        },
      },
    },
    handler: async (request, reply) => {
      const body = registerSchema.parse(request.body);

      // Check if user exists
      const existingUser = Array.from(users.values()).find((u) => u.email === body.email);
      if (existingUser) {
        throw new AppError('Email already registered', 409, 'EMAIL_EXISTS');
      }

      // Create user (in production, hash password with bcrypt/argon2)
      const user = {
        id: nanoid(),
        email: body.email,
        name: body.name,
        passwordHash: body.password, // TODO: Hash in production
      };
      users.set(user.id, user);

      // Generate token
      const token = app.jwt.sign({ userId: user.id, email: user.email });

      return reply.status(201).send({
        success: true,
        data: {
          user: { id: user.id, email: user.email, name: user.name },
          token,
        },
      });
    },
  });

  // Login
  app.post('/login', {
    schema: {
      description: 'Login with email and password',
      tags: ['Auth'],
      body: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string' },
        },
      },
    },
    handler: async (request, reply) => {
      const body = loginSchema.parse(request.body);

      // Find user
      const user = Array.from(users.values()).find((u) => u.email === body.email);
      if (!user || user.passwordHash !== body.password) {
        throw new AppError('Invalid credentials', 401, 'INVALID_CREDENTIALS');
      }

      // Generate token
      const token = app.jwt.sign({ userId: user.id, email: user.email });

      return reply.send({
        success: true,
        data: {
          user: { id: user.id, email: user.email, name: user.name },
          token,
        },
      });
    },
  });

  // Get current user
  app.get('/me', {
    preHandler: [authenticate],
    schema: {
      description: 'Get current authenticated user',
      tags: ['Auth'],
      security: [{ bearerAuth: [] }],
    },
    handler: async (request, reply) => {
      const user = users.get(request.user.userId);
      if (!user) {
        throw new AppError('User not found', 404, 'USER_NOT_FOUND');
      }

      return reply.send({
        success: true,
        data: {
          user: { id: user.id, email: user.email, name: user.name },
        },
      });
    },
  });
}
