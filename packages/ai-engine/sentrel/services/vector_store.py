"""Vector Store Service for semantic memory storage and retrieval."""

import os
from typing import Any

import structlog

from sentrel.utils.config import settings

logger = structlog.get_logger()


class VectorStore:
    """Service for vector-based memory storage using ChromaDB."""

    def __init__(self, collection_name: str = "sentrel_memories"):
        self.collection_name = collection_name
        self.client = None
        self.collection = None
        self._initialized = False

    async def initialize(self) -> None:
        """Initialize the vector store."""
        try:
            import chromadb
            from chromadb.config import Settings

            # Create persist directory if it doesn't exist
            os.makedirs(settings.chroma_persist_directory, exist_ok=True)

            # Initialize ChromaDB client
            self.client = chromadb.Client(Settings(
                chroma_db_impl="duckdb+parquet",
                persist_directory=settings.chroma_persist_directory,
                anonymized_telemetry=False,
            ))

            # Get or create collection
            self.collection = self.client.get_or_create_collection(
                name=self.collection_name,
                metadata={"hnsw:space": "cosine"},
            )

            self._initialized = True
            logger.info(
                "Vector store initialized",
                collection=self.collection_name,
                persist_directory=settings.chroma_persist_directory,
            )

        except ImportError:
            logger.warning("ChromaDB not available, using in-memory fallback")
            self._use_fallback()
        except Exception as e:
            logger.warning(f"ChromaDB initialization failed: {e}, using fallback")
            self._use_fallback()

    def _use_fallback(self) -> None:
        """Use in-memory fallback when ChromaDB is not available."""
        self._fallback_store: list[dict] = []
        self._initialized = True
        logger.info("Using in-memory fallback vector store")

    async def add(
        self,
        id: str,
        content: str,
        metadata: dict | None = None,
        embedding: list[float] | None = None,
    ) -> None:
        """
        Add a document to the vector store.

        Args:
            id: Document ID
            content: Document content
            metadata: Optional metadata
            embedding: Optional pre-computed embedding
        """
        if not self._initialized:
            await self.initialize()

        metadata = metadata or {}

        if self.collection is not None:
            # Using ChromaDB
            try:
                if embedding:
                    self.collection.add(
                        ids=[id],
                        documents=[content],
                        metadatas=[metadata],
                        embeddings=[embedding],
                    )
                else:
                    self.collection.add(
                        ids=[id],
                        documents=[content],
                        metadatas=[metadata],
                    )
                logger.debug("Document added to vector store", id=id)
            except Exception as e:
                logger.error("Failed to add document", error=str(e))
                raise
        else:
            # Using fallback
            self._fallback_store.append({
                "id": id,
                "content": content,
                "metadata": metadata,
                "embedding": embedding,
            })

    async def search(
        self,
        query: str,
        n_results: int = 10,
        filter_metadata: dict | None = None,
    ) -> list[dict]:
        """
        Search for similar documents.

        Args:
            query: Search query
            n_results: Number of results to return
            filter_metadata: Optional metadata filter

        Returns:
            List of matching documents with scores
        """
        if not self._initialized:
            await self.initialize()

        if self.collection is not None:
            # Using ChromaDB
            try:
                where_filter = None
                if filter_metadata:
                    where_filter = {
                        "$and": [
                            {key: {"$eq": value}}
                            for key, value in filter_metadata.items()
                        ]
                    } if len(filter_metadata) > 1 else {
                        list(filter_metadata.keys())[0]: {"$eq": list(filter_metadata.values())[0]}
                    }

                results = self.collection.query(
                    query_texts=[query],
                    n_results=n_results,
                    where=where_filter,
                    include=["documents", "metadatas", "distances"],
                )

                documents = []
                if results["ids"] and results["ids"][0]:
                    for i, id in enumerate(results["ids"][0]):
                        documents.append({
                            "id": id,
                            "content": results["documents"][0][i] if results["documents"] else "",
                            "metadata": results["metadatas"][0][i] if results["metadatas"] else {},
                            "score": 1 - (results["distances"][0][i] if results["distances"] else 0),
                        })

                return documents

            except Exception as e:
                logger.error("Search failed", error=str(e))
                return []
        else:
            # Using fallback - simple text matching
            results = []
            query_lower = query.lower()

            for doc in self._fallback_store:
                # Check metadata filter
                if filter_metadata:
                    if not all(
                        doc.get("metadata", {}).get(k) == v
                        for k, v in filter_metadata.items()
                    ):
                        continue

                # Simple text similarity
                content_lower = doc["content"].lower()
                if query_lower in content_lower:
                    score = 0.8
                elif any(word in content_lower for word in query_lower.split()):
                    score = 0.5
                else:
                    continue

                results.append({
                    "id": doc["id"],
                    "content": doc["content"],
                    "metadata": doc.get("metadata", {}),
                    "score": score,
                })

            return sorted(results, key=lambda x: x["score"], reverse=True)[:n_results]

    async def delete(
        self,
        id: str,
        filter_metadata: dict | None = None,
    ) -> None:
        """
        Delete a document from the vector store.

        Args:
            id: Document ID to delete
            filter_metadata: Optional metadata filter for authorization
        """
        if not self._initialized:
            await self.initialize()

        if self.collection is not None:
            try:
                self.collection.delete(ids=[id])
                logger.debug("Document deleted from vector store", id=id)
            except Exception as e:
                logger.error("Failed to delete document", error=str(e))
                raise
        else:
            self._fallback_store = [
                doc for doc in self._fallback_store
                if doc["id"] != id
            ]

    async def update(
        self,
        id: str,
        content: str | None = None,
        metadata: dict | None = None,
    ) -> None:
        """
        Update a document in the vector store.

        Args:
            id: Document ID
            content: New content (optional)
            metadata: New metadata (optional)
        """
        if not self._initialized:
            await self.initialize()

        if self.collection is not None:
            try:
                update_kwargs: dict[str, Any] = {"ids": [id]}
                if content:
                    update_kwargs["documents"] = [content]
                if metadata:
                    update_kwargs["metadatas"] = [metadata]

                self.collection.update(**update_kwargs)
                logger.debug("Document updated in vector store", id=id)
            except Exception as e:
                logger.error("Failed to update document", error=str(e))
                raise
        else:
            for doc in self._fallback_store:
                if doc["id"] == id:
                    if content:
                        doc["content"] = content
                    if metadata:
                        doc["metadata"].update(metadata)
                    break

    async def get(self, id: str) -> dict | None:
        """
        Get a document by ID.

        Args:
            id: Document ID

        Returns:
            Document dictionary or None
        """
        if not self._initialized:
            await self.initialize()

        if self.collection is not None:
            try:
                results = self.collection.get(
                    ids=[id],
                    include=["documents", "metadatas"],
                )

                if results["ids"]:
                    return {
                        "id": results["ids"][0],
                        "content": results["documents"][0] if results["documents"] else "",
                        "metadata": results["metadatas"][0] if results["metadatas"] else {},
                    }
                return None
            except Exception as e:
                logger.error("Failed to get document", error=str(e))
                return None
        else:
            for doc in self._fallback_store:
                if doc["id"] == id:
                    return doc
            return None

    async def count(self, filter_metadata: dict | None = None) -> int:
        """
        Count documents in the store.

        Args:
            filter_metadata: Optional metadata filter

        Returns:
            Number of documents
        """
        if not self._initialized:
            await self.initialize()

        if self.collection is not None:
            return self.collection.count()
        else:
            if filter_metadata:
                return len([
                    doc for doc in self._fallback_store
                    if all(
                        doc.get("metadata", {}).get(k) == v
                        for k, v in filter_metadata.items()
                    )
                ])
            return len(self._fallback_store)

    async def clear(self) -> None:
        """Clear all documents from the store."""
        if not self._initialized:
            await self.initialize()

        if self.collection is not None and self.client is not None:
            self.client.delete_collection(self.collection_name)
            self.collection = self.client.create_collection(
                name=self.collection_name,
                metadata={"hnsw:space": "cosine"},
            )
            logger.info("Vector store cleared")
        else:
            self._fallback_store = []
