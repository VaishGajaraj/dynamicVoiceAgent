"""Embedding API endpoints for vector representations."""

import structlog
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from sentrel.services.llm import LLMService

logger = structlog.get_logger()
router = APIRouter()


class EmbeddingRequest(BaseModel):
    """Request for text embedding."""
    text: str
    model: str | None = None


class EmbeddingResponse(BaseModel):
    """Response with embedding vector."""
    embedding: list[float]
    model: str
    dimensions: int


class BatchEmbeddingRequest(BaseModel):
    """Request for batch text embeddings."""
    texts: list[str]
    model: str | None = None


class BatchEmbeddingResponse(BaseModel):
    """Response with batch embedding vectors."""
    embeddings: list[list[float]]
    model: str
    dimensions: int
    count: int


@router.post("/embedding", response_model=EmbeddingResponse)
async def create_embedding(request: EmbeddingRequest) -> EmbeddingResponse:
    """
    Create an embedding vector for the given text.

    Args:
        request: The embedding request containing text

    Returns:
        EmbeddingResponse with the vector
    """
    logger.info("Embedding request received", text_length=len(request.text))

    try:
        llm_service = LLMService()

        embedding = await llm_service.create_embedding(
            text=request.text,
            model=request.model,
        )

        logger.info(
            "Embedding created",
            dimensions=len(embedding["embedding"]),
        )

        return EmbeddingResponse(
            embedding=embedding["embedding"],
            model=embedding["model"],
            dimensions=len(embedding["embedding"]),
        )

    except Exception as e:
        logger.error("Embedding creation failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/embedding/batch", response_model=BatchEmbeddingResponse)
async def create_batch_embeddings(request: BatchEmbeddingRequest) -> BatchEmbeddingResponse:
    """
    Create embedding vectors for multiple texts.

    Args:
        request: The batch embedding request containing texts

    Returns:
        BatchEmbeddingResponse with all vectors
    """
    logger.info("Batch embedding request received", count=len(request.texts))

    if len(request.texts) > 100:
        raise HTTPException(status_code=400, detail="Maximum 100 texts per batch")

    try:
        llm_service = LLMService()

        result = await llm_service.create_batch_embeddings(
            texts=request.texts,
            model=request.model,
        )

        logger.info(
            "Batch embeddings created",
            count=len(result["embeddings"]),
        )

        return BatchEmbeddingResponse(
            embeddings=result["embeddings"],
            model=result["model"],
            dimensions=len(result["embeddings"][0]) if result["embeddings"] else 0,
            count=len(result["embeddings"]),
        )

    except Exception as e:
        logger.error("Batch embedding creation failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/embedding/similarity")
async def compute_similarity(
    text1: str,
    text2: str,
    model: str | None = None,
) -> dict:
    """
    Compute cosine similarity between two texts.

    Args:
        text1: First text
        text2: Second text
        model: Optional embedding model to use

    Returns:
        Dictionary with similarity score
    """
    import numpy as np

    try:
        llm_service = LLMService()

        # Get embeddings for both texts
        result = await llm_service.create_batch_embeddings(
            texts=[text1, text2],
            model=model,
        )

        emb1 = np.array(result["embeddings"][0])
        emb2 = np.array(result["embeddings"][1])

        # Compute cosine similarity
        similarity = float(np.dot(emb1, emb2) / (np.linalg.norm(emb1) * np.linalg.norm(emb2)))

        return {
            "similarity": similarity,
            "text1_length": len(text1),
            "text2_length": len(text2),
        }

    except Exception as e:
        logger.error("Similarity computation failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))
