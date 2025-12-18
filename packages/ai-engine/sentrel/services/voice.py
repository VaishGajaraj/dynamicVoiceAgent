"""Voice Service for speech-to-text and text-to-speech."""

import io
import tempfile
from pathlib import Path

import structlog
from openai import AsyncOpenAI

from sentrel.utils.config import settings

logger = structlog.get_logger()


class VoiceService:
    """Service for voice processing operations."""

    def __init__(self):
        self.openai_client = AsyncOpenAI(api_key=settings.openai_api_key) if settings.openai_api_key else None

    async def transcribe(
        self,
        audio_data: bytes,
        audio_format: str = "webm",
        language: str | None = None,
    ) -> dict:
        """
        Transcribe audio to text using Whisper.

        Args:
            audio_data: Raw audio bytes
            audio_format: Format of the audio (webm, mp3, wav, etc.)
            language: Optional language hint (ISO-639-1 code)

        Returns:
            Dictionary with 'text', 'language', 'confidence', 'duration'
        """
        logger.info(
            "Transcribing audio",
            format=audio_format,
            size=len(audio_data),
        )

        if not self.openai_client:
            logger.warning("OpenAI client not configured, returning mock transcription")
            return {
                "text": "OpenAI API key not configured. This is a mock transcription.",
                "language": language or "en",
                "confidence": 0.0,
                "duration": 0.0,
            }

        try:
            # Create a temporary file for the audio
            suffix = f".{audio_format}"
            with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp_file:
                tmp_file.write(audio_data)
                tmp_path = tmp_file.name

            try:
                with open(tmp_path, "rb") as audio_file:
                    # Call Whisper API
                    kwargs = {
                        "model": settings.default_voice_model,
                        "file": audio_file,
                        "response_format": "verbose_json",
                    }
                    if language:
                        kwargs["language"] = language

                    response = await self.openai_client.audio.transcriptions.create(**kwargs)

                return {
                    "text": response.text,
                    "language": getattr(response, "language", language or "en"),
                    "confidence": 0.95,  # Whisper doesn't provide confidence
                    "duration": getattr(response, "duration", None),
                }
            finally:
                # Clean up temp file
                Path(tmp_path).unlink(missing_ok=True)

        except Exception as e:
            logger.error("Transcription failed", error=str(e))
            raise

    async def synthesize(
        self,
        text: str,
        voice_id: str | None = None,
        speed: float = 1.0,
        output_format: str = "mp3",
    ) -> dict:
        """
        Synthesize text to speech using OpenAI TTS.

        Args:
            text: Text to synthesize
            voice_id: Voice to use (alloy, echo, fable, onyx, nova, shimmer)
            speed: Speech speed (0.25 to 4.0)
            output_format: Output format (mp3, opus, aac, flac)

        Returns:
            Dictionary with 'audio' (bytes), 'format', 'duration'
        """
        logger.info(
            "Synthesizing speech",
            text_length=len(text),
            voice=voice_id,
        )

        if not self.openai_client:
            logger.warning("OpenAI client not configured, returning empty audio")
            return {
                "audio": b"",
                "format": output_format,
                "duration": 0.0,
            }

        try:
            voice = voice_id or settings.default_tts_voice

            response = await self.openai_client.audio.speech.create(
                model=settings.default_tts_model,
                voice=voice,
                input=text,
                speed=speed,
                response_format=output_format,
            )

            # Get audio bytes
            audio_bytes = response.content

            # Estimate duration (rough calculation based on text length)
            # Average speaking rate is ~150 words per minute
            words = len(text.split())
            estimated_duration = (words / 150) * 60 / speed

            return {
                "audio": audio_bytes,
                "format": output_format,
                "duration": estimated_duration,
            }

        except Exception as e:
            logger.error("Speech synthesis failed", error=str(e))
            raise

    async def translate(
        self,
        audio_data: bytes,
        audio_format: str = "webm",
        target_language: str = "en",
    ) -> dict:
        """
        Translate audio from any language to English.

        Args:
            audio_data: Raw audio bytes
            audio_format: Format of the audio
            target_language: Target language (currently only 'en' supported)

        Returns:
            Dictionary with 'text', 'source_language'
        """
        logger.info(
            "Translating audio",
            format=audio_format,
            target=target_language,
        )

        if not self.openai_client:
            logger.warning("OpenAI client not configured")
            return {
                "text": "Translation not available without OpenAI API key.",
                "source_language": "unknown",
            }

        try:
            suffix = f".{audio_format}"
            with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp_file:
                tmp_file.write(audio_data)
                tmp_path = tmp_file.name

            try:
                with open(tmp_path, "rb") as audio_file:
                    response = await self.openai_client.audio.translations.create(
                        model=settings.default_voice_model,
                        file=audio_file,
                        response_format="verbose_json",
                    )

                return {
                    "text": response.text,
                    "source_language": getattr(response, "language", "unknown"),
                }
            finally:
                Path(tmp_path).unlink(missing_ok=True)

        except Exception as e:
            logger.error("Translation failed", error=str(e))
            raise

    async def detect_language(
        self,
        audio_data: bytes,
        audio_format: str = "webm",
    ) -> dict:
        """
        Detect the language of audio.

        Args:
            audio_data: Raw audio bytes
            audio_format: Format of the audio

        Returns:
            Dictionary with 'language', 'confidence'
        """
        # Transcribe a small portion to detect language
        result = await self.transcribe(audio_data[:100000], audio_format)

        return {
            "language": result.get("language", "unknown"),
            "confidence": 0.9,
        }
