"""Voice API endpoints for speech-to-text and text-to-speech."""

import base64
import io

import structlog
from fastapi import APIRouter, HTTPException, UploadFile, File
from pydantic import BaseModel

from sentrel.services.voice import VoiceService

logger = structlog.get_logger()
router = APIRouter()


class TranscriptionRequest(BaseModel):
    """Request for voice transcription."""
    audio: str  # base64 encoded
    format: str = "webm"
    language: str | None = None


class TranscriptionResponse(BaseModel):
    """Response from transcription."""
    text: str
    confidence: float
    language: str
    duration: float | None = None


class SynthesisRequest(BaseModel):
    """Request for voice synthesis."""
    text: str
    voice_id: str | None = None
    speed: float = 1.0
    format: str = "mp3"


class SynthesisResponse(BaseModel):
    """Response from synthesis."""
    audio: str  # base64 encoded
    format: str
    duration: float


@router.post("/voice/transcribe", response_model=TranscriptionResponse)
async def transcribe_voice(request: TranscriptionRequest) -> TranscriptionResponse:
    """
    Transcribe audio to text using speech-to-text.

    Args:
        request: The transcription request with base64 audio

    Returns:
        TranscriptionResponse with the transcribed text
    """
    logger.info(
        "Transcription request received",
        format=request.format,
        audio_length=len(request.audio),
    )

    try:
        voice_service = VoiceService()

        # Decode base64 audio
        audio_bytes = base64.b64decode(request.audio)

        result = await voice_service.transcribe(
            audio_data=audio_bytes,
            audio_format=request.format,
            language=request.language,
        )

        logger.info(
            "Transcription completed",
            text_length=len(result["text"]),
            language=result["language"],
        )

        return TranscriptionResponse(
            text=result["text"],
            confidence=result.get("confidence", 0.9),
            language=result.get("language", "en"),
            duration=result.get("duration"),
        )

    except Exception as e:
        logger.error("Transcription failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/voice/transcribe/file", response_model=TranscriptionResponse)
async def transcribe_voice_file(
    file: UploadFile = File(...),
    language: str | None = None,
) -> TranscriptionResponse:
    """
    Transcribe an uploaded audio file to text.

    Args:
        file: The uploaded audio file
        language: Optional language hint

    Returns:
        TranscriptionResponse with the transcribed text
    """
    logger.info(
        "File transcription request",
        filename=file.filename,
        content_type=file.content_type,
    )

    try:
        voice_service = VoiceService()

        # Read file content
        audio_bytes = await file.read()

        # Determine format from content type or filename
        audio_format = "webm"
        if file.content_type:
            if "wav" in file.content_type:
                audio_format = "wav"
            elif "mp3" in file.content_type or "mpeg" in file.content_type:
                audio_format = "mp3"
            elif "ogg" in file.content_type:
                audio_format = "ogg"
            elif "flac" in file.content_type:
                audio_format = "flac"

        result = await voice_service.transcribe(
            audio_data=audio_bytes,
            audio_format=audio_format,
            language=language,
        )

        return TranscriptionResponse(
            text=result["text"],
            confidence=result.get("confidence", 0.9),
            language=result.get("language", "en"),
            duration=result.get("duration"),
        )

    except Exception as e:
        logger.error("File transcription failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/voice/synthesize", response_model=SynthesisResponse)
async def synthesize_voice(request: SynthesisRequest) -> SynthesisResponse:
    """
    Synthesize text to speech.

    Args:
        request: The synthesis request with text

    Returns:
        SynthesisResponse with base64 encoded audio
    """
    logger.info(
        "Synthesis request received",
        text_length=len(request.text),
        voice_id=request.voice_id,
    )

    if len(request.text) > 4096:
        raise HTTPException(
            status_code=400,
            detail="Text too long. Maximum 4096 characters.",
        )

    try:
        voice_service = VoiceService()

        result = await voice_service.synthesize(
            text=request.text,
            voice_id=request.voice_id,
            speed=request.speed,
            output_format=request.format,
        )

        # Encode audio to base64
        audio_base64 = base64.b64encode(result["audio"]).decode("utf-8")

        logger.info(
            "Synthesis completed",
            audio_size=len(result["audio"]),
            duration=result["duration"],
        )

        return SynthesisResponse(
            audio=audio_base64,
            format=request.format,
            duration=result["duration"],
        )

    except Exception as e:
        logger.error("Synthesis failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/voice/voices")
async def list_voices() -> dict:
    """
    List available TTS voices.

    Returns:
        Dictionary with available voices
    """
    # OpenAI TTS voices
    voices = [
        {"id": "alloy", "name": "Alloy", "description": "Neutral, balanced voice"},
        {"id": "echo", "name": "Echo", "description": "Warm, conversational voice"},
        {"id": "fable", "name": "Fable", "description": "British accent, narrative style"},
        {"id": "onyx", "name": "Onyx", "description": "Deep, authoritative voice"},
        {"id": "nova", "name": "Nova", "description": "Friendly, upbeat voice"},
        {"id": "shimmer", "name": "Shimmer", "description": "Clear, expressive voice"},
    ]

    return {"voices": voices}


@router.post("/voice/conversation")
async def voice_conversation(
    audio: str,
    format: str = "webm",
    conversation_id: str | None = None,
    history: list[dict] = [],
) -> dict:
    """
    Complete voice conversation: transcribe -> generate response -> synthesize.

    Args:
        audio: Base64 encoded audio
        format: Audio format
        conversation_id: Optional conversation ID
        history: Previous conversation history

    Returns:
        Dictionary with transcription, response text, and audio
    """
    logger.info(
        "Voice conversation request",
        conversation_id=conversation_id,
    )

    try:
        voice_service = VoiceService()
        from sentrel.services.llm import LLMService
        llm_service = LLMService()

        # Step 1: Transcribe
        audio_bytes = base64.b64decode(audio)
        transcription = await voice_service.transcribe(
            audio_data=audio_bytes,
            audio_format=format,
        )

        # Step 2: Generate AI response
        messages = [
            {"role": "system", "content": "You are a helpful voice assistant. Keep responses concise and conversational."}
        ]
        for msg in history:
            messages.append(msg)
        messages.append({"role": "user", "content": transcription["text"]})

        ai_response = await llm_service.chat_completion(messages=messages)

        # Step 3: Synthesize response
        synthesis = await voice_service.synthesize(
            text=ai_response["content"],
        )

        audio_base64 = base64.b64encode(synthesis["audio"]).decode("utf-8")

        return {
            "transcription": {
                "text": transcription["text"],
                "language": transcription.get("language", "en"),
            },
            "response": {
                "text": ai_response["content"],
            },
            "audio": {
                "data": audio_base64,
                "format": "mp3",
                "duration": synthesis["duration"],
            },
        }

    except Exception as e:
        logger.error("Voice conversation failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))
