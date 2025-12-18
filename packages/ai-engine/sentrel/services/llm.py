"""LLM Service for chat completions and embeddings."""

import json
from typing import AsyncGenerator

import structlog
from openai import AsyncOpenAI
import anthropic

from sentrel.utils.config import settings

logger = structlog.get_logger()


class LLMService:
    """Service for LLM operations using OpenAI and Anthropic."""

    def __init__(self):
        self.openai_client = AsyncOpenAI(api_key=settings.openai_api_key) if settings.openai_api_key else None
        self.anthropic_client = anthropic.AsyncAnthropic(api_key=settings.anthropic_api_key) if settings.anthropic_api_key else None

    async def chat_completion(
        self,
        messages: list[dict],
        model: str | None = None,
        temperature: float = 0.7,
        max_tokens: int = 4096,
    ) -> dict:
        """
        Generate a chat completion.

        Args:
            messages: List of message dictionaries with 'role' and 'content'
            model: Model to use (defaults to settings.default_chat_model)
            temperature: Sampling temperature
            max_tokens: Maximum tokens in response

        Returns:
            Dictionary with 'content' and optional 'usage'
        """
        model = model or settings.default_chat_model

        # Use Anthropic for Claude models
        if "claude" in model.lower():
            return await self._anthropic_chat(messages, model, temperature, max_tokens)

        # Use OpenAI for GPT models
        return await self._openai_chat(messages, model, temperature, max_tokens)

    async def _openai_chat(
        self,
        messages: list[dict],
        model: str,
        temperature: float,
        max_tokens: int,
    ) -> dict:
        """Generate completion using OpenAI."""
        if not self.openai_client:
            logger.warning("OpenAI client not configured, returning mock response")
            return {
                "content": "OpenAI API key not configured. Please set OPENAI_API_KEY environment variable.",
                "usage": None,
            }

        try:
            response = await self.openai_client.chat.completions.create(
                model=model,
                messages=messages,
                temperature=temperature,
                max_tokens=max_tokens,
            )

            return {
                "content": response.choices[0].message.content or "",
                "usage": {
                    "prompt_tokens": response.usage.prompt_tokens if response.usage else 0,
                    "completion_tokens": response.usage.completion_tokens if response.usage else 0,
                    "total_tokens": response.usage.total_tokens if response.usage else 0,
                },
            }
        except Exception as e:
            logger.error("OpenAI chat completion failed", error=str(e))
            raise

    async def _anthropic_chat(
        self,
        messages: list[dict],
        model: str,
        temperature: float,
        max_tokens: int,
    ) -> dict:
        """Generate completion using Anthropic."""
        if not self.anthropic_client:
            logger.warning("Anthropic client not configured, returning mock response")
            return {
                "content": "Anthropic API key not configured. Please set ANTHROPIC_API_KEY environment variable.",
                "usage": None,
            }

        try:
            # Convert messages format for Anthropic
            system_message = ""
            anthropic_messages = []

            for msg in messages:
                if msg["role"] == "system":
                    system_message = msg["content"]
                else:
                    anthropic_messages.append({
                        "role": msg["role"],
                        "content": msg["content"],
                    })

            response = await self.anthropic_client.messages.create(
                model=model,
                max_tokens=max_tokens,
                system=system_message,
                messages=anthropic_messages,
            )

            return {
                "content": response.content[0].text if response.content else "",
                "usage": {
                    "prompt_tokens": response.usage.input_tokens,
                    "completion_tokens": response.usage.output_tokens,
                    "total_tokens": response.usage.input_tokens + response.usage.output_tokens,
                },
            }
        except Exception as e:
            logger.error("Anthropic chat completion failed", error=str(e))
            raise

    async def stream_chat_completion(
        self,
        messages: list[dict],
        model: str | None = None,
        temperature: float = 0.7,
        max_tokens: int = 4096,
    ) -> AsyncGenerator[str, None]:
        """
        Stream a chat completion.

        Args:
            messages: List of message dictionaries
            model: Model to use
            temperature: Sampling temperature
            max_tokens: Maximum tokens

        Yields:
            JSON strings with content chunks
        """
        model = model or settings.default_chat_model

        if not self.openai_client:
            yield json.dumps({"content": "OpenAI API key not configured."})
            return

        try:
            stream = await self.openai_client.chat.completions.create(
                model=model,
                messages=messages,
                temperature=temperature,
                max_tokens=max_tokens,
                stream=True,
            )

            async for chunk in stream:
                if chunk.choices[0].delta.content:
                    yield json.dumps({"content": chunk.choices[0].delta.content})

        except Exception as e:
            logger.error("Streaming chat completion failed", error=str(e))
            yield json.dumps({"error": str(e)})

    async def create_embedding(
        self,
        text: str,
        model: str | None = None,
    ) -> dict:
        """
        Create an embedding for text.

        Args:
            text: Text to embed
            model: Embedding model to use

        Returns:
            Dictionary with 'embedding' and 'model'
        """
        model = model or settings.default_embedding_model

        if not self.openai_client:
            logger.warning("OpenAI client not configured, returning mock embedding")
            import numpy as np
            return {
                "embedding": np.random.randn(settings.embedding_dimension).tolist(),
                "model": model,
            }

        try:
            response = await self.openai_client.embeddings.create(
                model=model,
                input=text,
            )

            return {
                "embedding": response.data[0].embedding,
                "model": model,
            }
        except Exception as e:
            logger.error("Embedding creation failed", error=str(e))
            raise

    async def create_batch_embeddings(
        self,
        texts: list[str],
        model: str | None = None,
    ) -> dict:
        """
        Create embeddings for multiple texts.

        Args:
            texts: List of texts to embed
            model: Embedding model to use

        Returns:
            Dictionary with 'embeddings' and 'model'
        """
        model = model or settings.default_embedding_model

        if not self.openai_client:
            logger.warning("OpenAI client not configured, returning mock embeddings")
            import numpy as np
            return {
                "embeddings": [np.random.randn(settings.embedding_dimension).tolist() for _ in texts],
                "model": model,
            }

        try:
            response = await self.openai_client.embeddings.create(
                model=model,
                input=texts,
            )

            embeddings = [item.embedding for item in sorted(response.data, key=lambda x: x.index)]

            return {
                "embeddings": embeddings,
                "model": model,
            }
        except Exception as e:
            logger.error("Batch embedding creation failed", error=str(e))
            raise
