import type { FastifyInstance } from 'fastify';
import { nanoid } from 'nanoid';
import { authenticate } from '../middleware/auth.js';
import { NotFoundError, AppError } from '../middleware/errorHandler.js';
import { AIEngineService } from '../services/aiEngine.js';

interface FileRecord {
  id: string;
  userId: string;
  filename: string;
  mimeType: string;
  size: number;
  content?: string;
  extractedText?: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

const files = new Map<string, FileRecord>();

const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'text/plain',
  'text/markdown',
  'application/json',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/csv',
];

const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB

export async function fileRoutes(app: FastifyInstance) {
  const aiEngine = new AIEngineService();

  // List files
  app.get('/', {
    preHandler: [authenticate],
    schema: {
      description: 'List all files for the current user',
      tags: ['Files'],
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          limit: { type: 'number', default: 50 },
          offset: { type: 'number', default: 0 },
        },
      },
    },
    handler: async (request, reply) => {
      const { limit = 50, offset = 0 } = request.query as { limit?: number; offset?: number };

      const userFiles = Array.from(files.values())
        .filter((f) => f.userId === request.user.userId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(offset, offset + limit);

      return reply.send({
        success: true,
        data: {
          files: userFiles.map((f) => ({
            id: f.id,
            filename: f.filename,
            mimeType: f.mimeType,
            size: f.size,
            hasExtractedText: !!f.extractedText,
            metadata: f.metadata,
            createdAt: f.createdAt,
          })),
          total: userFiles.length,
        },
      });
    },
  });

  // Upload file
  app.post('/upload', {
    preHandler: [authenticate],
    schema: {
      description: 'Upload a file for processing',
      tags: ['Files'],
      security: [{ bearerAuth: [] }],
      consumes: ['multipart/form-data'],
    },
    handler: async (request, reply) => {
      const data = await request.file();

      if (!data) {
        throw new AppError('No file provided', 400, 'NO_FILE');
      }

      if (!ALLOWED_MIME_TYPES.includes(data.mimetype)) {
        throw new AppError(
          `File type not allowed. Allowed types: ${ALLOWED_MIME_TYPES.join(', ')}`,
          400,
          'INVALID_FILE_TYPE'
        );
      }

      // Read file content
      const chunks: Buffer[] = [];
      for await (const chunk of data.file) {
        chunks.push(chunk);
      }
      const buffer = Buffer.concat(chunks);

      if (buffer.length > MAX_FILE_SIZE) {
        throw new AppError('File too large', 400, 'FILE_TOO_LARGE');
      }

      // Extract text via AI engine
      let extractedText: string | undefined;
      try {
        const extraction = await aiEngine.extractText({
          content: buffer.toString('base64'),
          mimeType: data.mimetype,
          filename: data.filename,
        });
        extractedText = extraction.text;
      } catch {
        // Continue without text extraction
      }

      const fileRecord: FileRecord = {
        id: nanoid(),
        userId: request.user.userId,
        filename: data.filename,
        mimeType: data.mimetype,
        size: buffer.length,
        content: buffer.toString('base64'),
        extractedText,
        metadata: {},
        createdAt: new Date(),
      };

      files.set(fileRecord.id, fileRecord);

      return reply.status(201).send({
        success: true,
        data: {
          file: {
            id: fileRecord.id,
            filename: fileRecord.filename,
            mimeType: fileRecord.mimeType,
            size: fileRecord.size,
            hasExtractedText: !!extractedText,
            createdAt: fileRecord.createdAt,
          },
        },
      });
    },
  });

  // Get file
  app.get('/:id', {
    preHandler: [authenticate],
    schema: {
      description: 'Get file details',
      tags: ['Files'],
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

      const file = files.get(id);
      if (!file || file.userId !== request.user.userId) {
        throw new NotFoundError('File');
      }

      return reply.send({
        success: true,
        data: {
          file: {
            id: file.id,
            filename: file.filename,
            mimeType: file.mimeType,
            size: file.size,
            extractedText: file.extractedText,
            metadata: file.metadata,
            createdAt: file.createdAt,
          },
        },
      });
    },
  });

  // Download file
  app.get('/:id/download', {
    preHandler: [authenticate],
    schema: {
      description: 'Download file content',
      tags: ['Files'],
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

      const file = files.get(id);
      if (!file || file.userId !== request.user.userId) {
        throw new NotFoundError('File');
      }

      if (!file.content) {
        throw new AppError('File content not available', 404, 'NO_CONTENT');
      }

      const buffer = Buffer.from(file.content, 'base64');

      return reply
        .header('Content-Type', file.mimeType)
        .header('Content-Disposition', `attachment; filename="${file.filename}"`)
        .send(buffer);
    },
  });

  // Delete file
  app.delete('/:id', {
    preHandler: [authenticate],
    schema: {
      description: 'Delete a file',
      tags: ['Files'],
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

      const file = files.get(id);
      if (!file || file.userId !== request.user.userId) {
        throw new NotFoundError('File');
      }

      files.delete(id);

      return reply.send({
        success: true,
        data: { deleted: true },
      });
    },
  });

  // Process file with AI
  app.post('/:id/analyze', {
    preHandler: [authenticate],
    schema: {
      description: 'Analyze file content with AI',
      tags: ['Files'],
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
          prompt: { type: 'string' },
        },
      },
    },
    handler: async (request, reply) => {
      const { id } = request.params as { id: string };
      const { prompt } = (request.body as { prompt?: string }) || {};

      const file = files.get(id);
      if (!file || file.userId !== request.user.userId) {
        throw new NotFoundError('File');
      }

      const analysis = await aiEngine.analyzeDocument({
        content: file.extractedText || '',
        prompt: prompt || 'Summarize this document',
        filename: file.filename,
      });

      return reply.send({
        success: true,
        data: {
          analysis: analysis.result,
        },
      });
    },
  });
}
