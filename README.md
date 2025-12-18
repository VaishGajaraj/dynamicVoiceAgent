# Sentrel - Modern Voice Agent Platform

A high-performance voice agent platform built with TypeScript and Python, designed as a modern replacement for Rails-based solutions.

## Architecture

Sentrel uses a microservices architecture with two main components:

```
┌─────────────────────────────────────────────────────────────────┐
│                        Client Applications                       │
│            (Web, Mobile, Voice Assistants, APIs)                │
└──────────────────────────┬──────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────────┐
│                    TypeScript API Layer                          │
│  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐ ┌───────────┐ │
│  │    Auth     │ │Conversations│ │   Memory    │ │   Files   │ │
│  └─────────────┘ └─────────────┘ └─────────────┘ └───────────┘ │
│  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐               │
│  │Instructions │ │   Agents    │ │  WebSocket  │               │
│  └─────────────┘ └─────────────┘ └─────────────┘               │
│                      Fastify + Prisma                           │
└──────────────────────────┬──────────────────────────────────────┘
                           │
          ┌────────────────┼────────────────┐
          │                │                │
          ▼                ▼                ▼
┌──────────────┐  ┌──────────────┐  ┌──────────────────────────────┐
│  PostgreSQL  │  │    Redis     │  │      Python AI Engine        │
│  + pgvector  │  │   (Cache)    │  │  ┌────────┐ ┌────────────┐  │
│              │  │              │  │  │  LLM   │ │   Voice    │  │
│  • Users     │  │  • Sessions  │  │  │Service │ │  Service   │  │
│  • Messages  │  │  • Cache     │  │  └────────┘ └────────────┘  │
│  • Memories  │  │  • Pub/Sub   │  │  ┌────────┐ ┌────────────┐  │
│  • Files     │  │              │  │  │ Vector │ │  Document  │  │
│  • Agents    │  │              │  │  │ Store  │ │ Processor  │  │
└──────────────┘  └──────────────┘  │  └────────┘ └────────────┘  │
                                    │       FastAPI + ChromaDB     │
                                    └──────────────────────────────┘
```

## Key Improvements Over Rails

| Feature | Rails | Sentrel |
|---------|-------|---------|
| **Performance** | Synchronous, thread-based | Async/await, non-blocking I/O |
| **Type Safety** | Runtime type checking | Compile-time type checking (TypeScript + Python hints) |
| **Real-time** | ActionCable (abstraction layer) | Native WebSocket support |
| **AI Integration** | Gems with varying quality | Native Python ML ecosystem |
| **Voice Processing** | Third-party services only | Built-in STT/TTS with streaming |
| **Memory/Embeddings** | Manual implementation | Vector DB with semantic search |
| **Scalability** | Vertical scaling primarily | Horizontal scaling, microservices |
| **Cold Start** | Slow boot times | Fast startup, lightweight containers |

## Features

### Core Capabilities
- 🎤 **Voice Processing**: Real-time speech-to-text and text-to-speech
- 🧠 **Memory System**: Semantic memory with vector embeddings
- 📄 **Document Processing**: PDF, DOCX, and text extraction
- 🤖 **Custom Agents**: Create and customize AI personas
- 📝 **Instructions**: Priority-based instruction system
- 💬 **Conversations**: Full conversation management with history

### Technical Features
- **Real-time WebSocket**: Streaming voice and chat
- **Multi-LLM Support**: OpenAI GPT-4 and Anthropic Claude
- **Vector Search**: ChromaDB with pgvector fallback
- **API Documentation**: Auto-generated Swagger/OpenAPI docs
- **Type Safety**: End-to-end TypeScript and Python type hints

## Quick Start

### Prerequisites
- Node.js 20+
- Python 3.11+
- Docker & Docker Compose (for full stack)
- OpenAI API key (optional but recommended)

### Development Setup

1. **Clone and install dependencies**
```bash
git clone <repository>
cd sentrel
npm install
```

2. **Set up environment**
```bash
cp .env.example .env
# Edit .env with your API keys
```

3. **Start the TypeScript API**
```bash
npm run dev:api
```

4. **Start the Python AI Engine**
```bash
cd packages/ai-engine
pip install -e ".[dev]"
python -m uvicorn main:app --reload --port 8000
```

### Docker Deployment

```bash
# Start all services
cd docker
docker-compose up -d

# View logs
docker-compose logs -f

# Stop services
docker-compose down
```

## API Overview

### Authentication
```bash
# Register
POST /api/v1/auth/register
{
  "email": "user@example.com",
  "password": "password123",
  "name": "John Doe"
}

# Login
POST /api/v1/auth/login
{
  "email": "user@example.com",
  "password": "password123"
}
```

### Conversations
```bash
# Create conversation
POST /api/v1/conversations
Authorization: Bearer <token>

# Send message
POST /api/v1/conversations/:id/messages
{
  "content": "Hello, how are you?",
  "type": "text"
}
```

### Memory
```bash
# Store memory
POST /api/v1/memory
{
  "content": "User prefers dark mode",
  "type": "preference"
}

# Search memories
POST /api/v1/memory/search
{
  "query": "user preferences",
  "limit": 10
}
```

### Voice (via AI Engine)
```bash
# Transcribe audio
POST /api/v1/voice/transcribe
{
  "audio": "<base64-encoded-audio>",
  "format": "webm"
}

# Synthesize speech
POST /api/v1/voice/synthesize
{
  "text": "Hello, how can I help you?",
  "voice_id": "nova"
}
```

## WebSocket API

Connect to `/ws` for real-time communication:

```javascript
const ws = new WebSocket('ws://localhost:3000/ws');

// Send chat message
ws.send(JSON.stringify({
  type: 'chat',
  payload: {
    conversationId: 'conv-123',
    message: 'Hello!',
    stream: true
  }
}));

// Receive streaming response
ws.onmessage = (event) => {
  const data = JSON.parse(event.data);
  if (data.type === 'chat_chunk') {
    console.log(data.payload.content);
  }
};
```

## Project Structure

```
sentrel/
├── packages/
│   ├── api/                    # TypeScript API server
│   │   ├── src/
│   │   │   ├── routes/         # API route handlers
│   │   │   ├── services/       # Business logic
│   │   │   ├── middleware/     # Auth, error handling
│   │   │   ├── websocket/      # WebSocket handlers
│   │   │   └── utils/          # Utilities
│   │   └── prisma/             # Database schema
│   │
│   └── ai-engine/              # Python AI backend
│       └── sentrel/
│           ├── api/            # FastAPI routes
│           ├── services/       # AI services
│           └── utils/          # Configuration
│
├── docker/                     # Docker configuration
│   ├── docker-compose.yml
│   ├── Dockerfile.api
│   └── Dockerfile.ai-engine
│
└── scripts/                    # Utility scripts
```

## Configuration

### Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `PORT` | API server port | 3000 |
| `DATABASE_URL` | PostgreSQL connection string | - |
| `REDIS_URL` | Redis connection string | redis://localhost:6379 |
| `JWT_SECRET` | JWT signing secret | - |
| `OPENAI_API_KEY` | OpenAI API key | - |
| `ANTHROPIC_API_KEY` | Anthropic API key | - |
| `AI_ENGINE_URL` | Python AI engine URL | http://localhost:8000 |

## License

MIT License - see LICENSE file for details.
