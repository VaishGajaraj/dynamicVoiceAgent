"""Document Processor Service for text extraction from various formats."""

import io
from pathlib import Path

import structlog

logger = structlog.get_logger()


class DocumentProcessor:
    """Service for processing and extracting text from documents."""

    SUPPORTED_MIME_TYPES = {
        "application/pdf": "pdf",
        "text/plain": "txt",
        "text/markdown": "md",
        "application/json": "json",
        "text/csv": "csv",
        "application/msword": "doc",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    }

    async def extract_text(
        self,
        content: bytes,
        mime_type: str,
        filename: str,
    ) -> dict:
        """
        Extract text from a document.

        Args:
            content: Raw document bytes
            mime_type: MIME type of the document
            filename: Original filename

        Returns:
            Dictionary with 'text', 'metadata', 'page_count'
        """
        logger.info(
            "Extracting text from document",
            mime_type=mime_type,
            filename=filename,
            size=len(content),
        )

        # Determine format from mime type or filename
        file_type = self.SUPPORTED_MIME_TYPES.get(mime_type)
        if not file_type:
            # Try to infer from filename
            suffix = Path(filename).suffix.lower()
            file_type = suffix.lstrip(".")

        try:
            if file_type == "pdf":
                return await self._extract_pdf(content)
            elif file_type == "docx":
                return await self._extract_docx(content)
            elif file_type in ("txt", "md", "json", "csv"):
                return await self._extract_text_file(content)
            else:
                # Try to decode as text
                return await self._extract_text_file(content)
        except Exception as e:
            logger.error("Text extraction failed", error=str(e))
            raise

    async def _extract_pdf(self, content: bytes) -> dict:
        """Extract text from PDF."""
        try:
            from PyPDF2 import PdfReader

            reader = PdfReader(io.BytesIO(content))
            text_parts = []
            metadata = {}

            for page in reader.pages:
                text_parts.append(page.extract_text() or "")

            # Extract metadata
            if reader.metadata:
                metadata = {
                    "title": reader.metadata.get("/Title", ""),
                    "author": reader.metadata.get("/Author", ""),
                    "subject": reader.metadata.get("/Subject", ""),
                    "creator": reader.metadata.get("/Creator", ""),
                }

            return {
                "text": "\n\n".join(text_parts),
                "metadata": metadata,
                "page_count": len(reader.pages),
            }
        except ImportError:
            logger.warning("PyPDF2 not available, returning raw content")
            return {
                "text": content.decode("utf-8", errors="ignore"),
                "metadata": {},
                "page_count": None,
            }

    async def _extract_docx(self, content: bytes) -> dict:
        """Extract text from DOCX."""
        try:
            from docx import Document

            doc = Document(io.BytesIO(content))
            text_parts = []

            for para in doc.paragraphs:
                if para.text.strip():
                    text_parts.append(para.text)

            # Also extract from tables
            for table in doc.tables:
                for row in table.rows:
                    row_text = " | ".join(cell.text.strip() for cell in row.cells if cell.text.strip())
                    if row_text:
                        text_parts.append(row_text)

            # Extract metadata
            metadata = {}
            if doc.core_properties:
                metadata = {
                    "title": doc.core_properties.title or "",
                    "author": doc.core_properties.author or "",
                    "subject": doc.core_properties.subject or "",
                }

            return {
                "text": "\n\n".join(text_parts),
                "metadata": metadata,
                "page_count": None,
            }
        except ImportError:
            logger.warning("python-docx not available, returning raw content")
            return {
                "text": content.decode("utf-8", errors="ignore"),
                "metadata": {},
                "page_count": None,
            }

    async def _extract_text_file(self, content: bytes) -> dict:
        """Extract text from plain text files."""
        # Try different encodings
        encodings = ["utf-8", "latin-1", "cp1252", "ascii"]

        for encoding in encodings:
            try:
                text = content.decode(encoding)
                return {
                    "text": text,
                    "metadata": {"encoding": encoding},
                    "page_count": None,
                }
            except UnicodeDecodeError:
                continue

        # Fallback: decode with errors ignored
        return {
            "text": content.decode("utf-8", errors="ignore"),
            "metadata": {"encoding": "utf-8-ignore"},
            "page_count": None,
        }

    async def chunk_text(
        self,
        text: str,
        chunk_size: int = 1000,
        chunk_overlap: int = 200,
    ) -> list[dict]:
        """
        Split text into overlapping chunks for embedding.

        Args:
            text: Text to chunk
            chunk_size: Maximum chunk size in characters
            chunk_overlap: Overlap between chunks

        Returns:
            List of chunk dictionaries with 'content' and 'metadata'
        """
        if not text:
            return []

        chunks = []
        start = 0
        chunk_index = 0

        while start < len(text):
            # Find the end of this chunk
            end = start + chunk_size

            # Try to break at a sentence or paragraph boundary
            if end < len(text):
                # Look for paragraph break
                para_break = text.rfind("\n\n", start, end)
                if para_break > start + chunk_size // 2:
                    end = para_break + 2
                else:
                    # Look for sentence break
                    for punct in [". ", "! ", "? ", "\n"]:
                        sent_break = text.rfind(punct, start, end)
                        if sent_break > start + chunk_size // 2:
                            end = sent_break + len(punct)
                            break

            chunk_text = text[start:end].strip()
            if chunk_text:
                chunks.append({
                    "content": chunk_text,
                    "metadata": {
                        "chunk_index": chunk_index,
                        "start_char": start,
                        "end_char": end,
                    },
                })
                chunk_index += 1

            # Move start position with overlap
            start = end - chunk_overlap
            if start >= len(text):
                break

        return chunks

    async def extract_structure(self, text: str) -> dict:
        """
        Extract document structure (headings, sections, etc.).

        Args:
            text: Document text

        Returns:
            Dictionary with structure information
        """
        import re

        structure = {
            "headings": [],
            "sections": [],
            "lists": [],
            "code_blocks": [],
        }

        # Find markdown-style headings
        heading_pattern = re.compile(r"^(#{1,6})\s+(.+)$", re.MULTILINE)
        for match in heading_pattern.finditer(text):
            level = len(match.group(1))
            structure["headings"].append({
                "level": level,
                "text": match.group(2).strip(),
                "position": match.start(),
            })

        # Find bullet/numbered lists
        list_pattern = re.compile(r"^[\s]*[-*•]\s+(.+)$", re.MULTILINE)
        for match in list_pattern.finditer(text):
            structure["lists"].append({
                "text": match.group(1).strip(),
                "position": match.start(),
            })

        # Find code blocks
        code_pattern = re.compile(r"```[\s\S]*?```", re.MULTILINE)
        for match in code_pattern.finditer(text):
            structure["code_blocks"].append({
                "content": match.group(),
                "position": match.start(),
            })

        return structure
