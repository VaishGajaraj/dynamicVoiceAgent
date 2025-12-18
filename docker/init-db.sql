-- Initialize PostgreSQL with pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- Create indexes for vector similarity search
-- These will be applied after Prisma migration creates the tables

-- You can add custom initialization here
