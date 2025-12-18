"""Documents API endpoints for text extraction and analysis."""

import base64
import io

import structlog
from fastapi import APIRouter, HTTPException, UploadFile, File
from pydantic import BaseModel

from sentrel.services.document_processor import DocumentProcessor
from sentrel.services.llm import LLMService

logger = structlog.get_logger()
router = APIRouter()


class TextExtractionRequest(BaseModel):
    """Request for text extraction."""
    content: str  # base64 encoded
    mime_type: str
    filename: str


class TextExtractionResponse(BaseModel):
    """Response from text extraction."""
    text: str
    metadata: dict = {}
    page_count: int | None = None


class DocumentAnalysisRequest(BaseModel):
    """Request for document analysis."""
    content: str  # extracted text
    prompt: str
    filename: str


class DocumentAnalysisResponse(BaseModel):
    """Response from document analysis."""
    result: str


class DocumentSummaryRequest(BaseModel):
    """Request for document summarization."""
    content: str
    max_length: int = 500
    style: str = "concise"  # concise, detailed, bullet_points


@router.post("/extract-text", response_model=TextExtractionResponse)
async def extract_text(request: TextExtractionRequest) -> TextExtractionResponse:
    """
    Extract text from a document.

    Supports PDF, DOCX, TXT, Markdown, and other text formats.

    Args:
        request: The extraction request with base64 content

    Returns:
        TextExtractionResponse with extracted text
    """
    logger.info(
        "Text extraction request",
        mime_type=request.mime_type,
        filename=request.filename,
    )

    try:
        processor = DocumentProcessor()

        # Decode content
        content_bytes = base64.b64decode(request.content)

        result = await processor.extract_text(
            content=content_bytes,
            mime_type=request.mime_type,
            filename=request.filename,
        )

        logger.info(
            "Text extraction completed",
            text_length=len(result["text"]),
            page_count=result.get("page_count"),
        )

        return TextExtractionResponse(
            text=result["text"],
            metadata=result.get("metadata", {}),
            page_count=result.get("page_count"),
        )

    except Exception as e:
        logger.error("Text extraction failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/extract-text/file", response_model=TextExtractionResponse)
async def extract_text_from_file(
    file: UploadFile = File(...),
) -> TextExtractionResponse:
    """
    Extract text from an uploaded file.

    Args:
        file: The uploaded file

    Returns:
        TextExtractionResponse with extracted text
    """
    logger.info(
        "File text extraction request",
        filename=file.filename,
        content_type=file.content_type,
    )

    try:
        processor = DocumentProcessor()

        # Read file content
        content = await file.read()

        result = await processor.extract_text(
            content=content,
            mime_type=file.content_type or "application/octet-stream",
            filename=file.filename or "document",
        )

        return TextExtractionResponse(
            text=result["text"],
            metadata=result.get("metadata", {}),
            page_count=result.get("page_count"),
        )

    except Exception as e:
        logger.error("File text extraction failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/analyze-document", response_model=DocumentAnalysisResponse)
async def analyze_document(request: DocumentAnalysisRequest) -> DocumentAnalysisResponse:
    """
    Analyze document content using AI.

    Args:
        request: The analysis request with content and prompt

    Returns:
        DocumentAnalysisResponse with analysis result
    """
    logger.info(
        "Document analysis request",
        filename=request.filename,
        content_length=len(request.content),
    )

    try:
        llm_service = LLMService()

        # Build analysis prompt
        analysis_prompt = f"""
        Analyze the following document content and respond to this request:
        {request.prompt}

        Document: {request.filename}
        Content:
        {request.content[:50000]}  # Limit content to avoid token limits
        """

        response = await llm_service.chat_completion(
            messages=[
                {"role": "system", "content": "You are a document analysis expert. Provide thorough, accurate analysis."},
                {"role": "user", "content": analysis_prompt},
            ],
            max_tokens=4096,
        )

        logger.info(
            "Document analysis completed",
            result_length=len(response["content"]),
        )

        return DocumentAnalysisResponse(result=response["content"])

    except Exception as e:
        logger.error("Document analysis failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/summarize")
async def summarize_document(request: DocumentSummaryRequest) -> dict:
    """
    Generate a summary of document content.

    Args:
        request: The summary request with content

    Returns:
        Dictionary with summary
    """
    logger.info(
        "Document summarization request",
        content_length=len(request.content),
        style=request.style,
    )

    try:
        llm_service = LLMService()

        style_instructions = {
            "concise": "Provide a brief, concise summary in 2-3 paragraphs.",
            "detailed": "Provide a comprehensive summary covering all major points.",
            "bullet_points": "Summarize the key points as a bullet list.",
        }

        summary_prompt = f"""
        {style_instructions.get(request.style, style_instructions["concise"])}

        Maximum length: {request.max_length} words.

        Content to summarize:
        {request.content[:50000]}
        """

        response = await llm_service.chat_completion(
            messages=[
                {"role": "system", "content": "You are an expert at summarizing documents clearly and accurately."},
                {"role": "user", "content": summary_prompt},
            ],
            max_tokens=2048,
        )

        return {
            "summary": response["content"],
            "style": request.style,
            "original_length": len(request.content),
        }

    except Exception as e:
        logger.error("Document summarization failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/extract-entities")
async def extract_entities(content: str) -> dict:
    """
    Extract named entities from document content.

    Args:
        content: The document text

    Returns:
        Dictionary with extracted entities
    """
    logger.info(
        "Entity extraction request",
        content_length=len(content),
    )

    try:
        llm_service = LLMService()

        extraction_prompt = f"""
        Extract named entities from the following text. Return a JSON object with these categories:
        - people: List of person names
        - organizations: List of organization/company names
        - locations: List of places/locations
        - dates: List of dates and time references
        - products: List of product names
        - other: Other notable entities

        Text:
        {content[:30000]}

        Return only valid JSON.
        """

        response = await llm_service.chat_completion(
            messages=[
                {"role": "system", "content": "You extract structured entities from text. Always return valid JSON."},
                {"role": "user", "content": extraction_prompt},
            ],
            temperature=0.3,
        )

        import json
        try:
            entities = json.loads(response["content"])
        except json.JSONDecodeError:
            entities = {"error": "Failed to parse entities"}

        return {"entities": entities}

    except Exception as e:
        logger.error("Entity extraction failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/qa")
async def document_qa(
    content: str,
    question: str,
) -> dict:
    """
    Answer questions about document content.

    Args:
        content: The document text
        question: The question to answer

    Returns:
        Dictionary with answer
    """
    logger.info(
        "Document QA request",
        content_length=len(content),
        question_length=len(question),
    )

    try:
        llm_service = LLMService()

        qa_prompt = f"""
        Based on the following document content, answer this question:
        {question}

        If the answer cannot be found in the document, say so clearly.

        Document content:
        {content[:40000]}
        """

        response = await llm_service.chat_completion(
            messages=[
                {"role": "system", "content": "You answer questions based on document content accurately and concisely."},
                {"role": "user", "content": qa_prompt},
            ],
        )

        return {
            "question": question,
            "answer": response["content"],
        }

    except Exception as e:
        logger.error("Document QA failed", error=str(e))
        raise HTTPException(status_code=500, detail=str(e))
