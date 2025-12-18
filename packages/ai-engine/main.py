"""
Sentrel AI Engine - Main Application Entry Point

A high-performance Python backend for voice processing, AI inference,
and memory management.
"""

import asyncio
from contextlib import asynccontextmanager
from typing import AsyncGenerator

import structlog
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from sentrel.api import chat, embedding, memory, voice, documents
from sentrel.services.vector_store import VectorStore
from sentrel.utils.config import settings
from sentrel.utils.logging import setup_logging

setup_logging()
logger = structlog.get_logger()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """Application lifespan manager."""
    logger.info("Starting Sentrel AI Engine", version="1.0.0")

    # Initialize vector store
    app.state.vector_store = VectorStore()
    await app.state.vector_store.initialize()

    logger.info("AI Engine initialized successfully")
    yield

    # Cleanup
    logger.info("Shutting down Sentrel AI Engine")


app = FastAPI(
    title="Sentrel AI Engine",
    description="Voice Agent AI Processing Backend",
    version="1.0.0",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan,
)

# CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Include routers
app.include_router(chat.router, prefix="/api/v1", tags=["Chat"])
app.include_router(embedding.router, prefix="/api/v1", tags=["Embeddings"])
app.include_router(memory.router, prefix="/api/v1", tags=["Memory"])
app.include_router(voice.router, prefix="/api/v1", tags=["Voice"])
app.include_router(documents.router, prefix="/api/v1", tags=["Documents"])


@app.get("/health")
async def health_check():
    """Health check endpoint."""
    return {
        "status": "healthy",
        "service": "sentrel-ai-engine",
        "version": "1.0.0",
    }


@app.get("/")
async def root():
    """Root endpoint."""
    return {
        "name": "Sentrel AI Engine",
        "version": "1.0.0",
        "docs": "/docs",
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=settings.port,
        reload=settings.debug,
        log_level="info",
    )
