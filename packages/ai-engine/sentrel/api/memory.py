"""Memory API endpoints for vector-based memory management."""

import structlog
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from sentrel.services.llm import LLMService

logger = structlog.get_logger()
router = APIRouter()


class MemoryItem(BaseModel):
    """A memory item."""
    id: str
    content: str
    score: float
    type: str
    metadata: dict = {}


class MemorySearchRequest(BaseModel):
    """Request for semantic memory search."""
    user_id: str
    query: str
    limit: int = 10
    type: str | None = None
    threshold: float = 0.5


class MemorySearchResponse(BaseModel):
    """Response from memory search."""
    memories: list[MemoryItem]


class MemoryStoreRequest(BaseModel):
    """Request to store a memory."""
    user_id: str
    content: str
    type: str = "fact"
    metadata: dict = {}


class MemoryStoreResponse(BaseModel):
    """Response from storing a memory."""
    id: str
    success: bool


class MemoryBulkStoreRequest(BaseModel):
    """Request to bulk store memories."""
    user_id: str
    memories: list[dict]


@router.post("/memory/search", response_model=MemorySearchResponse)
async def search_memory(
    request: Request,
    search_request: MemorySearchRequest,
) -> MemorySearchResponse:
    """
    Search memories using semantic similarity.

    Args:
        search_request: The search request with query

    Returns:
        MemorySearchResponse with matching memories
    """
    logger.info(
        "Memory search request",
        user_id=search_request.user_id,
        query_length=len(search_request.query),
    )

    try:
        vector_store = request.app.state.vector_store

        # Build filter
        filter_metadata = {"user_id": search_request.user_id}
        if search_request.type:
            filter_metadata["type"] = search_request.type

        # Search vector store
        results = await vector_store.search(
            query=search_request.query,
            n_results=search_request.limit,
            filter_metadata=filter_metadata,
        )

        # Filter by threshold and convert to response format
        memories = []
        for result in results:
            if result.get("score", 0) >= search_request.threshold:
                memories.append(MemoryItem(
                    id=result["id"],
                    content=result["content"],
                    score=result["score"],
                    type=result.get("metadata", {}).get("type", "fact"),
                    metadata=result.get("metadata", {}),
                ))

        logger.info(
            "Memory search completed",
            results_count=len(memories),
        )

        return MemorySearchResponse(memories=memories)

    except Exception as e:
        logger.error("Memory search failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/memory/store", response_model=MemoryStoreResponse)
async def store_memory(
    request: Request,
    store_request: MemoryStoreRequest,
) -> MemoryStoreResponse:
    """
    Store a new memory with vector embedding.

    Args:
        store_request: The memory to store

    Returns:
        MemoryStoreResponse with the new memory ID
    """
    logger.info(
        "Memory store request",
        user_id=store_request.user_id,
        content_length=len(store_request.content),
    )

    try:
        vector_store = request.app.state.vector_store

        # Generate ID
        import hashlib
        import time
        memory_id = hashlib.sha256(
            f"{store_request.user_id}:{store_request.content}:{time.time()}".encode()
        ).hexdigest()[:16]

        # Prepare metadata
        metadata = {
            "user_id": store_request.user_id,
            "type": store_request.type,
            **store_request.metadata,
        }

        # Store in vector database
        await vector_store.add(
            id=memory_id,
            content=store_request.content,
            metadata=metadata,
        )

        logger.info(
            "Memory stored successfully",
            memory_id=memory_id,
        )

        return MemoryStoreResponse(id=memory_id, success=True)

    except Exception as e:
        logger.error("Memory store failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/memory/bulk-store")
async def bulk_store_memories(
    request: Request,
    bulk_request: MemoryBulkStoreRequest,
) -> dict:
    """
    Store multiple memories at once.

    Args:
        bulk_request: The memories to store

    Returns:
        Dictionary with count of stored memories
    """
    logger.info(
        "Bulk memory store request",
        user_id=bulk_request.user_id,
        count=len(bulk_request.memories),
    )

    try:
        vector_store = request.app.state.vector_store

        import hashlib
        import time

        stored_ids = []
        for memory in bulk_request.memories:
            memory_id = hashlib.sha256(
                f"{bulk_request.user_id}:{memory.get('content', '')}:{time.time()}".encode()
            ).hexdigest()[:16]

            metadata = {
                "user_id": bulk_request.user_id,
                "type": memory.get("type", "fact"),
                **memory.get("metadata", {}),
            }

            await vector_store.add(
                id=memory_id,
                content=memory.get("content", ""),
                metadata=metadata,
            )

            stored_ids.append(memory_id)

        logger.info(
            "Bulk memories stored",
            count=len(stored_ids),
        )

        return {
            "success": True,
            "stored_count": len(stored_ids),
            "ids": stored_ids,
        }

    except Exception as e:
        logger.error("Bulk memory store failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))


@router.delete("/memory/{memory_id}")
async def delete_memory(
    request: Request,
    memory_id: str,
    user_id: str,
) -> dict:
    """
    Delete a memory by ID.

    Args:
        memory_id: The ID of the memory to delete
        user_id: The user ID for authorization

    Returns:
        Dictionary with deletion status
    """
    logger.info(
        "Memory delete request",
        memory_id=memory_id,
        user_id=user_id,
    )

    try:
        vector_store = request.app.state.vector_store

        await vector_store.delete(
            id=memory_id,
            filter_metadata={"user_id": user_id},
        )

        logger.info("Memory deleted", memory_id=memory_id)

        return {"success": True, "deleted_id": memory_id}

    except Exception as e:
        logger.error("Memory delete failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/memory/extract")
async def extract_memories(
    content: str,
    user_id: str,
) -> dict:
    """
    Extract and store memories from a piece of text using AI.

    Args:
        content: The text to extract memories from
        user_id: The user ID to associate memories with

    Returns:
        Dictionary with extracted and stored memories
    """
    logger.info(
        "Memory extraction request",
        content_length=len(content),
        user_id=user_id,
    )

    try:
        llm_service = LLMService()

        # Use AI to extract key facts/memories
        extraction_prompt = """
        Extract key facts, preferences, and important information from the following text.
        Return a JSON array of objects with 'content' and 'type' fields.
        Types can be: 'fact', 'preference', 'context', 'instruction'.

        Text:
        {content}

        Return only valid JSON.
        """

        response = await llm_service.chat_completion(
            messages=[
                {"role": "system", "content": "You extract structured information from text. Always return valid JSON."},
                {"role": "user", "content": extraction_prompt.format(content=content)},
            ],
            temperature=0.3,
        )

        # Parse extracted memories
        import json
        try:
            extracted = json.loads(response["content"])
        except json.JSONDecodeError:
            extracted = []

        return {
            "success": True,
            "extracted_count": len(extracted),
            "memories": extracted,
        }

    except Exception as e:
        logger.error("Memory extraction failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))
