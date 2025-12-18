"""Configuration management for Sentrel AI Engine."""

from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    # Server
    port: int = 8000
    debug: bool = False
    environment: Literal["development", "production", "test"] = "development"

    # CORS
    cors_origins: list[str] = ["http://localhost:3000", "http://localhost:5173"]

    # API Keys
    openai_api_key: str = ""
    anthropic_api_key: str = ""

    # Models
    default_chat_model: str = "gpt-4-turbo-preview"
    default_embedding_model: str = "text-embedding-3-small"
    default_voice_model: str = "whisper-1"
    default_tts_model: str = "tts-1"
    default_tts_voice: str = "alloy"

    # Vector Store
    chroma_persist_directory: str = "./data/chroma"
    embedding_dimension: int = 1536

    # Redis
    redis_url: str = "redis://localhost:6379"

    # Rate Limiting
    rate_limit_requests: int = 100
    rate_limit_window: int = 60

    # Voice Processing
    max_audio_duration: int = 300  # seconds
    audio_sample_rate: int = 16000

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"
        case_sensitive = False


@lru_cache
def get_settings() -> Settings:
    """Get cached settings instance."""
    return Settings()


settings = get_settings()
