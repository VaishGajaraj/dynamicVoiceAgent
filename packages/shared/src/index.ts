/**
 * Shared types and utilities for Sentrel platform
 */

import { z } from 'zod';

// User types
export interface User {
  id: string;
  email: string;
  name: string;
  avatarUrl?: string;
  createdAt: Date;
  updatedAt: Date;
}

// Message types
export type MessageRole = 'user' | 'assistant' | 'system';
export type ContentType = 'text' | 'voice' | 'image';

export interface Message {
  id: string;
  conversationId: string;
  role: MessageRole;
  content: string;
  contentType: ContentType;
  audioUrl?: string;
  duration?: number;
  createdAt: Date;
}

// Conversation types
export interface Conversation {
  id: string;
  userId: string;
  agentId?: string;
  title: string;
  summary?: string;
  messages: Message[];
  createdAt: Date;
  updatedAt: Date;
}

// Memory types
export type MemoryType = 'fact' | 'preference' | 'context' | 'instruction';

export interface Memory {
  id: string;
  userId: string;
  content: string;
  type: MemoryType;
  metadata: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

// Agent types
export interface Agent {
  id: string;
  userId?: string;
  name: string;
  description?: string;
  systemPrompt: string;
  model: string;
  temperature: number;
  maxTokens: number;
  voiceEnabled: boolean;
  voiceId?: string;
  tools: string[];
  isPublic: boolean;
  createdAt: Date;
  updatedAt: Date;
}

// Instruction types
export type InstructionScope = 'global' | 'conversation' | 'agent';

export interface Instruction {
  id: string;
  userId: string;
  name: string;
  content: string;
  isActive: boolean;
  priority: number;
  scope: InstructionScope;
  agentId?: string;
  createdAt: Date;
  updatedAt: Date;
}

// File types
export interface FileRecord {
  id: string;
  userId: string;
  filename: string;
  mimeType: string;
  size: number;
  extractedText?: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

// API Response types
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}

// Pagination types
export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
}

// Zod schemas for validation
export const messageSchema = z.object({
  content: z.string().min(1),
  type: z.enum(['text', 'voice']).default('text'),
});

export const createConversationSchema = z.object({
  title: z.string().optional(),
  agentId: z.string().optional(),
});

export const createMemorySchema = z.object({
  content: z.string().min(1),
  type: z.enum(['fact', 'preference', 'context', 'instruction']).default('fact'),
  metadata: z.record(z.unknown()).optional(),
});

export const createInstructionSchema = z.object({
  name: z.string().min(1).max(100),
  content: z.string().min(1),
  isActive: z.boolean().default(true),
  priority: z.number().min(0).max(100).default(50),
  scope: z.enum(['global', 'conversation', 'agent']).default('global'),
  agentId: z.string().optional(),
});

export const createAgentSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().optional(),
  systemPrompt: z.string().min(1),
  model: z.string().default('gpt-4'),
  temperature: z.number().min(0).max(2).default(0.7),
  maxTokens: z.number().min(100).max(128000).default(4096),
  voiceEnabled: z.boolean().default(false),
  voiceId: z.string().optional(),
  tools: z.array(z.string()).default([]),
});

// WebSocket message types
export type WebSocketMessageType =
  | 'ping'
  | 'pong'
  | 'chat'
  | 'chat_response'
  | 'chat_chunk'
  | 'voice_start'
  | 'voice_data'
  | 'voice_end'
  | 'voice_transcription'
  | 'voice_audio'
  | 'subscribe'
  | 'unsubscribe'
  | 'error';

export interface WebSocketMessage {
  type: WebSocketMessageType;
  payload?: unknown;
  id?: string;
}
