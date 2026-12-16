# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Turns the documentation pages into searchable chunks, and searches them.

Each Markdown page is split into chunks by heading, every chunk is embedded by an
OpenAI-compatible embeddings API, and the chunks are stored in `doc_chunks`. A
search embeds the question the same way and merges the nearest chunks with the
best full-text matches.

The pages come from a source: Manta's own docs folder, or the PyPSA documentation
(see `pypsa_docs_service`). Each source is ingested and searched on its own.

Only public documentation goes through here, never user data.
"""

import hashlib
import logging
import re
from dataclasses import dataclass
from pathlib import Path

import httpx2
from fastapi import Depends
from sqlalchemy import func, text
from sqlalchemy.orm import Query, Session

from manta.config.chat_config import (
    ChatCredentialsError,
    chat_auth_headers,
    chat_embed_api,
    chat_embed_api_key,
    chat_embed_base_url,
    chat_embed_model,
    get_chat_http_client,
)
from manta.config.vector_database_config import get_vector_db_session
from manta.entities import DocChunk
from manta.entities.doc_chunk import EMBEDDING_DIMENSIONS, MANTA_SOURCE
from manta.services.results.doc_ingest_result import (
    DocSearchHit,
    DocsStatusResult,
    IngestDocsResult,
)

logger = logging.getLogger(__name__)

MAX_CHUNK_CHARS = 1800
"""About 500 tokens. A code block or table longer than this stays whole."""

_EMBED_BATCH_SIZE = 16
_OPENAI_EMBED_API = "openai"
_VERTEX_EMBED_API = "vertex"
# Each ranked list contributes this many candidates to the fusion.
_CANDIDATES = 20
# The usual constant of reciprocal-rank fusion: it keeps one list's top hit from
# outweighing a chunk that both lists rank well.
_RRF_K = 60

_HEADING = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
# A heading's own anchor, as in `## Title {#my-anchor}` (the attr_list extension).
_HEADING_ID = re.compile(r"\s*\{\s*#([\w-]+)[^}]*\}\s*$")
_FENCE = re.compile(r"^\s*(```|~~~)")
_LEADING_COMMENT = re.compile(r"\A\s*<!--.*?-->\s*", re.DOTALL)
_FRONT_MATTER = re.compile(r"\A---\n.*?\n---\n", re.DOTALL)
_PLANNED_STATUS = re.compile(r"^status:\s*planned\s*$", re.MULTILINE)
_PLANNED_WARNING = re.compile(r'^!!! warning "Planned"\s*$')
_WHOLE_PAGE = 0

PLANNED_LABEL = (
    "Planned: unless it says otherwise, this passage describes how Manta is meant to "
    "work, not how it works today."
)
"""Starts the text of every chunk of planned text, after its heading path. The chat's
system prompt names the word it starts with."""


@dataclass(frozen=True)
class Chunk:
    heading_path: str
    """The headings above the chunk, outermost first, joined with ` > `."""

    anchor: str
    """The anchor of the nearest heading, as the docs site generates it."""

    content: str
    """The heading path followed by the text, so the chunk reads on its own."""


@dataclass(frozen=True)
class DocPage:
    """One documentation page of a source, as Markdown."""

    doc_path: str
    """The page's path within its source, which names it in `doc_chunks`."""

    markdown: str
    url: str
    """Where the page is. A chunk's own URL is this plus `#` and its anchor."""

    kind: str
    """The docs section the page is in, such as `user-guide`."""

    content_hash: str
    """Changes whenever the page has to be embedded and stored again."""


@dataclass(frozen=True)
class _IngestPlan:
    """The pages of one source compared with its stored chunks, before anything is
    embedded."""

    new: list[DocPage]
    changed: list[DocPage]
    unchanged: list[DocPage]
    removed: list[str]


class EmbeddingError(Exception):
    """The embeddings API failed or returned vectors of an unexpected size."""


def _slugify(heading: str) -> str:
    slug = re.sub(r"[^\w\s-]", "", heading.lower())
    return re.sub(r"[\s_]+", "-", slug).strip("-")


def _blocks(lines: list[str]) -> list[str]:
    """Splits a section into blocks at blank lines. A fenced code block is one
    block even with blank lines inside, and a table has none, so neither is split."""
    blocks: list[str] = []
    current: list[str] = []
    in_fence = False
    for line in lines:
        if _FENCE.match(line):
            in_fence = not in_fence
        if not line.strip() and not in_fence:
            if current:
                blocks.append("\n".join(current))
                current = []
        else:
            current.append(line)
    if current:
        blocks.append("\n".join(current))
    return blocks


def _pack(blocks: list[str], max_chars: int) -> list[str]:
    """Joins blocks into texts of at most `max_chars`, never cutting a block."""
    texts: list[str] = []
    current = ""
    for block in blocks:
        if current and len(current) + len(block) + 2 > max_chars:
            texts.append(current)
            current = block
        else:
            current = f"{current}\n\n{block}" if current else block
    if current:
        texts.append(current)
    return texts


def _split_front_matter(markdown: str) -> tuple[str, str]:
    """The front matter of a page and the text below it, without the licence
    comment, which comes before the front matter or after it."""
    markdown = _LEADING_COMMENT.sub("", markdown, count=1)
    front_matter = _FRONT_MATTER.match(markdown)
    if front_matter is None:
        return "", markdown
    body = _LEADING_COMMENT.sub("", markdown[front_matter.end() :], count=1)
    return front_matter.group(0), body


def chunk_markdown(markdown: str, max_chars: int = MAX_CHUNK_CHARS) -> list[Chunk]:
    """Splits a page into chunks: one per heading section, and more when a section
    is longer than `max_chars`. A section without text gives no chunk.

    Every chunk of planned text has `PLANNED_LABEL` after its heading path. A page
    is planned as a whole when its front matter has `status: planned`. A section is
    planned, with the sections below its heading, when it contains the warning
    `!!! warning "Planned"`. The docs call both the labels of planned text."""
    front_matter, markdown = _split_front_matter(markdown.replace("\r\n", "\n"))

    chunks: list[Chunk] = []
    # Level, title and anchor of each heading above the current section.
    headings: list[tuple[int, str, str]] = []
    section: list[str] = []
    # Level of the heading whose section is planned, or None outside planned text.
    planned_level = _WHOLE_PAGE if _PLANNED_STATUS.search(front_matter) else None

    def close_section() -> None:
        path = " > ".join(title for _, title, _ in headings)
        anchor = headings[-1][2] if headings else ""
        label = PLANNED_LABEL if planned_level is not None else ""
        for body in _pack(_blocks(section), max_chars):
            content = "\n\n".join(part for part in (path, label, body) if part)
            chunks.append(Chunk(path, anchor, content))
        section.clear()

    in_fence = False
    for line in markdown.split("\n"):
        if _FENCE.match(line):
            in_fence = not in_fence
        heading = None if in_fence else _HEADING.match(line)
        if heading is None:
            if planned_level is None and not in_fence and _PLANNED_WARNING.match(line):
                planned_level = headings[-1][0] if headings else _WHOLE_PAGE
            section.append(line)
            continue
        close_section()
        level = len(heading.group(1))
        if planned_level is not None and level <= planned_level:
            planned_level = None
        while headings and headings[-1][0] >= level:
            headings.pop()
        title = heading.group(2)
        own_id = _HEADING_ID.search(title)
        if own_id:
            title = title[: own_id.start()]
        headings.append((level, title, own_id.group(1) if own_id else _slugify(title)))
    close_section()
    return chunks


def manta_doc_pages(docs_dir: Path, sections: list[str]) -> list[DocPage]:
    """The Markdown pages of `sections` below Manta's docs folder, each once even
    when two sections overlap."""
    pages: dict[str, DocPage] = {}
    for section in sections:
        for path in sorted((docs_dir / section).rglob("*.md")):
            doc_path = path.relative_to(docs_dir).as_posix()
            if doc_path in pages:
                continue
            markdown = path.read_text(encoding="utf-8")
            pages[doc_path] = DocPage(
                doc_path=doc_path,
                markdown=markdown,
                url=doc_path,
                kind=doc_path.split("/", 1)[0],
                content_hash=hashlib.sha256(markdown.encode()).hexdigest(),
            )
    return list(pages.values())


def _vector_literal(vector: list[float]) -> str:
    return "[" + ",".join(repr(float(value)) for value in vector) + "]"


_SEARCH_SQL = text(
    """
    WITH vector_hits AS (
        SELECT id, row_number() OVER (ORDER BY embedding <=> CAST(:embedding AS vector)) AS rank
        FROM doc_chunks
        WHERE embedding_model = :model AND source = :source
        ORDER BY embedding <=> CAST(:embedding AS vector)
        LIMIT :candidates
    ),
    -- plainto_tsquery joins the words with AND, which a whole question rarely
    -- satisfies. OR lets any of its words match, and ts_rank_cd orders the hits.
    question AS (
        SELECT CAST(
            replace(CAST(plainto_tsquery('english', :question) AS text), '&', '|') AS tsquery
        ) AS query
    ),
    text_hits AS (
        SELECT id, row_number() OVER (ORDER BY ts_rank_cd(tsv, query) DESC) AS rank
        FROM doc_chunks, question
        WHERE embedding_model = :model AND source = :source AND tsv @@ query
        ORDER BY ts_rank_cd(tsv, query) DESC
        LIMIT :candidates
    )
    SELECT c.doc_path, c.heading_path, c.url, c.content,
           coalesce(1.0 / (:rrf_k + v.rank), 0) + coalesce(1.0 / (:rrf_k + t.rank), 0) AS score,
           v.rank AS vector_rank, t.rank AS text_rank
    FROM doc_chunks c
    LEFT JOIN vector_hits v ON v.id = c.id
    LEFT JOIN text_hits t ON t.id = c.id
    WHERE v.id IS NOT NULL OR t.id IS NOT NULL
    ORDER BY score DESC, c.id
    LIMIT :top_k
    """
)


class DocIngestService:
    def __init__(
        self,
        db: Session = Depends(get_vector_db_session),
        client: httpx2.Client = Depends(get_chat_http_client),
        base_url: str = Depends(chat_embed_base_url),
        model: str = Depends(chat_embed_model),
        api_key: str | None = Depends(chat_embed_api_key),
        api: str = Depends(chat_embed_api),
    ) -> None:
        self.db = db
        self.client = client
        self.base_url = base_url
        self.model = model
        self.api_key = api_key
        self.api = api

    def embed(self, texts: list[str]) -> list[list[float]]:
        """One vector per text, in the same order. Each batch asks for its own
        headers, so a long ingest never sends an access token that has expired."""
        vectors: list[list[float]] = []
        for start in range(0, len(texts), _EMBED_BATCH_SIZE):
            batch = texts[start : start + _EMBED_BATCH_SIZE]
            try:
                batch_vectors = self._embed_batch(batch)
            except (
                ChatCredentialsError,
                httpx2.HTTPError,
                KeyError,
                TypeError,
                ValueError,
            ) as error:
                raise EmbeddingError(f"Embedding with {self.model} failed: {error}") from error
            if len(batch_vectors) != len(batch):
                raise EmbeddingError(
                    f"Asked for {len(batch)} embeddings, got {len(batch_vectors)}."
                )
            for vector in batch_vectors:
                if len(vector) != EMBEDDING_DIMENSIONS:
                    raise EmbeddingError(
                        f"{self.model} returned {len(vector)} dimensions, "
                        f"the doc_chunks table stores {EMBEDDING_DIMENSIONS}."
                    )
                vectors.append(vector)
        return vectors

    def _embed_batch(self, batch: list[str]) -> list[list[float]]:
        """The vectors of one batch, in the order of its texts, from the API that
        `CHAT_EMBED_API` names."""
        if self.api == _OPENAI_EMBED_API:
            return self._embed_batch_openai(batch)
        if self.api == _VERTEX_EMBED_API:
            return self._embed_batch_vertex(batch)
        raise ValueError(
            f"CHAT_EMBED_API is '{self.api}', but it must be "
            f"'{_OPENAI_EMBED_API}' or '{_VERTEX_EMBED_API}'."
        )

    def _embed_batch_openai(self, batch: list[str]) -> list[list[float]]:
        response = self.client.post(
            f"{self.base_url}/embeddings",
            json={
                "model": self.model,
                "input": batch,
                "dimensions": EMBEDDING_DIMENSIONS,
            },
            headers=chat_auth_headers(self.api_key),
        )
        response.raise_for_status()
        data = sorted(response.json()["data"], key=lambda item: item["index"])
        return [item["embedding"] for item in data]

    def _embed_batch_vertex(self, batch: list[str]) -> list[list[float]]:
        """Vertex AI's own `:embedContent` call, which is the only one it serves
        `gemini-embedding-2` through. It takes one text, so each text of the batch
        is a request. The base URL ends with the location
        (`.../projects/<project>/locations/global`) and the model has no `google/`
        prefix."""
        headers = chat_auth_headers(self.api_key)
        vectors: list[list[float]] = []
        for chunk_text in batch:
            response = self.client.post(
                f"{self.base_url}/publishers/google/models/{self.model}:embedContent",
                json={
                    "content": {"parts": [{"text": chunk_text}]},
                    "outputDimensionality": EMBEDDING_DIMENSIONS,
                },
                headers=headers,
            )
            response.raise_for_status()
            vectors.append(response.json()["embedding"]["values"])
        return vectors

    def ingest(self, docs_dir: Path, sections: list[str], force: bool = False) -> IngestDocsResult:
        """Brings the chunks of Manta's own docs in line with the Markdown pages of
        `sections`, as `ingest_pages` describes."""
        return self.ingest_pages(MANTA_SOURCE, manta_doc_pages(docs_dir, sections), force)

    def ingest_pages(
        self, source: str, pages: list[DocPage], force: bool = False
    ) -> IngestDocsResult:
        """Brings the chunks of `source` in line with `pages`, which are all of its
        pages: a stored page that is not among them is deleted.

        A page whose hash and embedding model are unchanged is skipped, unless
        `force` is set, which a change to the chunking needs. Each page is replaced
        in its own transaction, so a search never sees half a page."""
        plan = self._plan(source, pages)

        embedded_docs = removed_docs = embedded_chunks = 0
        for doc_path in plan.removed:
            self._stored(source, doc_path).delete()
            self.db.commit()
            removed_docs += 1

        stored = {page.doc_path for page in plan.changed + plan.unchanged}
        for page in plan.new + plan.changed + (plan.unchanged if force else []):
            doc_path = page.doc_path
            chunks = chunk_markdown(page.markdown)
            # Embedded before the delete, so a failing API leaves the old chunks in place.
            vectors = self.embed([chunk.content for chunk in chunks]) if chunks else []
            self._stored(source, doc_path).delete()
            for index, (chunk, vector) in enumerate(zip(chunks, vectors, strict=True)):
                self.db.add(
                    DocChunk(
                        source=source,
                        doc_path=doc_path,
                        chunk_index=index,
                        heading_path=chunk.heading_path,
                        url=f"{page.url}#{chunk.anchor}" if chunk.anchor else page.url,
                        kind=page.kind,
                        content=chunk.content,
                        content_hash=page.content_hash,
                        embedding_model=self.model,
                        embedding=vector,
                    )
                )
            self.db.commit()
            if chunks:
                embedded_docs += 1
                embedded_chunks += len(chunks)
            elif doc_path in stored:
                removed_docs += 1
            logger.info("Embedded %s page %s (%d chunks)", source, doc_path, len(chunks))

        return IngestDocsResult(
            embedded_docs=embedded_docs,
            unchanged_docs=0 if force else len(plan.unchanged),
            removed_docs=removed_docs,
            embedded_chunks=embedded_chunks,
            total_chunks=self.db.query(func.count(DocChunk.id)).scalar() or 0,
        )

    def status(self, docs_dir: Path, sections: list[str]) -> DocsStatusResult:
        """What `ingest` would embed or delete now, without embedding anything."""
        return self.status_of_pages(MANTA_SOURCE, manta_doc_pages(docs_dir, sections))

    def status_of_pages(self, source: str, pages: list[DocPage]) -> DocsStatusResult:
        """What `ingest_pages` would embed or delete now, without embedding anything."""
        plan = self._plan(source, pages)
        return DocsStatusResult(
            new=[page.doc_path for page in plan.new],
            changed=[page.doc_path for page in plan.changed],
            removed=plan.removed,
            unchanged=[page.doc_path for page in plan.unchanged],
        )

    def _stored(self, source: str, doc_path: str) -> Query[DocChunk]:
        """The stored chunks of one page of one source, as a query."""
        return self.db.query(DocChunk).filter(
            DocChunk.source == source, DocChunk.doc_path == doc_path
        )

    def _plan(self, source: str, pages: list[DocPage]) -> _IngestPlan:
        """Sorts `pages` by how they compare with the stored chunks of `source`: a
        page is unchanged only when its hash and embedding model match."""
        stored = {
            doc_path: (content_hash, model)
            for doc_path, content_hash, model in self.db.query(
                DocChunk.doc_path, DocChunk.content_hash, DocChunk.embedding_model
            )
            .filter(DocChunk.source == source)
            .distinct()
        }
        plan = _IngestPlan(new=[], changed=[], unchanged=[], removed=[])
        for page in pages:
            if page.doc_path not in stored:
                plan.new.append(page)
            elif stored[page.doc_path] == (page.content_hash, self.model):
                plan.unchanged.append(page)
            else:
                plan.changed.append(page)
        plan.removed.extend(sorted(stored.keys() - {page.doc_path for page in pages}))
        return plan

    def search(self, question: str, top_k: int, source: str = MANTA_SOURCE) -> list[DocSearchHit]:
        """The `top_k` chunks of `source` that best match the question, by embedding
        distance and full-text match merged with reciprocal-rank fusion."""
        embedding = self.embed([question])[0]
        self._scan_past_other_sources()
        rows = self.db.execute(
            _SEARCH_SQL,
            {
                "embedding": _vector_literal(embedding),
                "model": self.model,
                "source": source,
                "question": question,
                "candidates": _CANDIDATES,
                "rrf_k": _RRF_K,
                "top_k": top_k,
            },
        )
        return [DocSearchHit.model_validate(dict(row._mapping)) for row in rows]

    def _scan_past_other_sources(self) -> None:
        """Makes the vector index keep scanning until it has enough chunks of the
        searched source, for this transaction. Without it the index returns its
        nearest chunks of any source first and the filter then drops the others,
        which can leave fewer candidates than asked for. Needs pgvector 0.8."""
        self.db.execute(text("SELECT set_config('hnsw.iterative_scan', 'strict_order', true)"))
