"""Chat API endpoints for AI conversations."""

import asyncio
from typing import AsyncGenerator

import structlog
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from sentrel.services.llm import LLMService
from sentrel.utils.config import settings

logger = structlog.get_logger()
router = APIRouter()


class ChatMessage(BaseModel):
    """A single chat message."""
    role: str  # 'user' or 'assistant'
    content: str


class ChatRequest(BaseModel):
    """Request for chat completion."""
    conversation_id: str
    message: str
    history: list[ChatMessage] = []
    agent_id: str | None = None
    system_prompt: str | None = None
    model: str | None = None
    temperature: float = 0.7
    max_tokens: int = 4096


class ChatResponse(BaseModel):
    """Response from chat completion."""
    content: str
    usage: dict | None = None


class StreamChatRequest(ChatRequest):
    """Request for streaming chat completion."""
    pass


@router.post("/chat", response_model=ChatResponse)
async def chat(request: ChatRequest) -> ChatResponse:
    """
    Generate a chat completion.

    Args:
        request: The chat request containing message and history

    Returns:
        ChatResponse with the generated content
    """
    logger.info(
        "Chat request received",
        conversation_id=request.conversation_id,
        message_length=len(request.message),
    )

    try:
        llm_service = LLMService()

        # Build messages
        messages = []

        # Add system prompt if provided
        if request.system_prompt:
            messages.append({"role": "system", "content": request.system_prompt})
        else:
            messages.append({
                "role": "system",
                "content": "You are a helpful, friendly AI assistant. Be concise and accurate in your responses."
            })

        # Add history
        for msg in request.history:
            messages.append({"role": msg.role, "content": msg.content})

        # Add current message
        messages.append({"role": "user", "content": request.message})

        # Generate response
        response = await llm_service.chat_completion(
            messages=messages,
            model=request.model,
            temperature=request.temperature,
            max_tokens=request.max_tokens,
        )

        logger.info(
            "Chat response generated",
            conversation_id=request.conversation_id,
            response_length=len(response["content"]),
        )

        return ChatResponse(
            content=response["content"],
            usage=response.get("usage"),
        )

    except Exception as e:
        logger.error("Chat completion failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/chat/stream")
async def stream_chat(request: StreamChatRequest) -> StreamingResponse:
    """
    Generate a streaming chat completion.

    Args:
        request: The chat request containing message and history

    Returns:
        Server-sent events stream with chat chunks
    """
    logger.info(
        "Streaming chat request received",
        conversation_id=request.conversation_id,
    )

    async def generate() -> AsyncGenerator[str, None]:
        try:
            llm_service = LLMService()

            # Build messages
            messages = []

            if request.system_prompt:
                messages.append({"role": "system", "content": request.system_prompt})
            else:
                messages.append({
                    "role": "system",
                    "content": "You are a helpful, friendly AI assistant. Be concise and accurate in your responses."
                })

            for msg in request.history:
                messages.append({"role": msg.role, "content": msg.content})

            messages.append({"role": "user", "content": request.message})

            async for chunk in llm_service.stream_chat_completion(
                messages=messages,
                model=request.model,
                temperature=request.temperature,
                max_tokens=request.max_tokens,
            ):
                yield f"data: {chunk}\n\n"

            yield "data: [DONE]\n\n"

        except Exception as e:
            logger.error("Streaming chat failed", error=str(e))
            yield f"data: {{\"error\": \"{str(e)}\"}}\n\n"

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
        },
    )


@router.post("/chat/analyze")
async def analyze_with_context(
    request: Request,
    chat_request: ChatRequest,
) -> ChatResponse:
    """
    Analyze a message with memory context.

    This endpoint retrieves relevant memories and includes them
    in the context for more personalized responses.
    """
    logger.info(
        "Context-aware chat request",
        conversation_id=chat_request.conversation_id,
    )

    try:
        # Get vector store from app state
        vector_store = request.app.state.vector_store

        # Search for relevant memories
        relevant_memories = await vector_store.search(
            query=chat_request.message,
            n_results=5,
            filter_metadata={"user_id": chat_request.agent_id} if chat_request.agent_id else None,
        )

        # Build context from memories
        memory_context = ""
        if relevant_memories:
            memory_context = "\n\nRelevant context from memory:\n"
            for memory in relevant_memories:
                memory_context += f"- {memory['content']}\n"

        # Modify system prompt to include memory context
        system_prompt = chat_request.system_prompt or "You are a helpful AI assistant."
        system_prompt += memory_context

        llm_service = LLMService()

        messages = [{"role": "system", "content": system_prompt}]
        for msg in chat_request.history:
            messages.append({"role": msg.role, "content": msg.content})
        messages.append({"role": "user", "content": chat_request.message})

        response = await llm_service.chat_completion(
            messages=messages,
            model=chat_request.model,
            temperature=chat_request.temperature,
            max_tokens=chat_request.max_tokens,
        )

        return ChatResponse(
            content=response["content"],
            usage=response.get("usage"),
        )

    except Exception as e:
        logger.error("Context-aware chat failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))
