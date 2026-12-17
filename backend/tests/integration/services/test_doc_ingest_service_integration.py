# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
from collections.abc import Iterator
from pathlib import Path

import httpx2
import psycopg
import pytest
from dotenv import dotenv_values
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from manta.entities import DocChunk
from manta.entities.doc_chunk import EMBEDDING_DIMENSIONS
from manta.services.doc_ingest_service import DocIngestService, DocPage

BACKEND_ENV_FILE = Path(__file__).resolve().parents[3] / ".env"

pytestmark = pytest.mark.xdist_group("doc-chunks")
"""Every test here empties and fills the one `doc_chunks` table, so they run on one
xdist worker, one after another."""

# Each topic owns one dimension, so a text about it is nearest to a question about it.
TOPICS = ("solver", "keycloak", "bucket")


def _fake_embeddings(request: httpx2.Request) -> httpx2.Response:
    data = []
    for index, text in enumerate(json.loads(request.content)["input"]):
        vector = [0.0] * EMBEDDING_DIMENSIONS
        vector[-1] = 0.01  # never a zero vector, which has no cosine distance
        for dimension, topic in enumerate(TOPICS):
            vector[dimension] = float(text.lower().count(topic))
        data.append({"index": index, "embedding": vector})
    return httpx2.Response(200, json={"data": data})


@pytest.fixture
def embed_calls() -> list[int]:
    """The number of texts in each call to the fake embeddings API."""
    return []


@pytest.fixture
def service(
    vector_postgres_service: dict[str, str], embed_calls: list[int]
) -> Iterator[DocIngestService]:
    """A service on the migrated test vector database, with a fake embeddings API.
    Leaves `doc_chunks` empty."""
    env = dotenv_values(BACKEND_ENV_FILE)
    engine = create_engine(
        f"postgresql+psycopg://{env['VECTOR_POSTGRES_USER']}:{env['VECTOR_POSTGRES_PASSWORD']}"
        f"@{vector_postgres_service['host']}:{vector_postgres_service['port']}"
        f"/{env['VECTOR_POSTGRES_DB']}"
    )

    def handler(request: httpx2.Request) -> httpx2.Response:
        embed_calls.append(len(json.loads(request.content)["input"]))
        return _fake_embeddings(request)

    client = httpx2.Client(transport=httpx2.MockTransport(handler))
    with Session(engine) as db:
        db.query(DocChunk).delete()
        db.commit()
        yield DocIngestService(db, client, "http://models.test/v1", "fake-model", None, "openai")
        db.rollback()
        db.query(DocChunk).delete()
        db.commit()
    engine.dispose()


@pytest.fixture
def docs_dir(tmp_path: Path) -> Path:
    (tmp_path / "user-guide").mkdir()
    (tmp_path / "contributing").mkdir()
    (tmp_path / "user-guide" / "runs.md").write_text(
        "# Runs\n\nA run can fail when the solver times out.\n\n"
        "## Storage\n\nResults are written to the bucket.\n",
        encoding="utf-8",
    )
    (tmp_path / "user-guide" / "login.md").write_text(
        "# Login\n\nUsers sign in through Keycloak.\n", encoding="utf-8"
    )
    (tmp_path / "contributing" / "tests.md").write_text(
        "# Tests\n\nThe solver has unit tests.\n", encoding="utf-8"
    )
    return tmp_path


def test_ingest_stores_the_chunks_of_the_chosen_sections(
    service: DocIngestService, docs_dir: Path
) -> None:
    # When
    result = service.ingest(docs_dir, ["user-guide"])

    # Then
    assert (result.embedded_docs, result.embedded_chunks, result.total_chunks) == (2, 3, 3)
    stored = service.db.query(DocChunk).order_by(DocChunk.doc_path, DocChunk.chunk_index).all()
    assert [(chunk.doc_path, chunk.heading_path, chunk.url, chunk.kind) for chunk in stored] == [
        ("user-guide/login.md", "Login", "user-guide/login.md#login", "user-guide"),
        ("user-guide/runs.md", "Runs", "user-guide/runs.md#runs", "user-guide"),
        ("user-guide/runs.md", "Runs > Storage", "user-guide/runs.md#storage", "user-guide"),
    ]
    assert all(chunk.embedding_model == "fake-model" for chunk in stored)
    assert all(len(chunk.embedding) == EMBEDDING_DIMENSIONS for chunk in stored)


def test_ingest_embeds_only_what_changed(
    service: DocIngestService, docs_dir: Path, embed_calls: list[int]
) -> None:
    # Given
    service.ingest(docs_dir, ["user-guide"])
    embed_calls.clear()

    # When nothing changed
    unchanged = service.ingest(docs_dir, ["user-guide"])

    # Then
    assert (unchanged.embedded_docs, unchanged.unchanged_docs) == (0, 2)
    assert embed_calls == []

    # When one page changes and the other is deleted
    (docs_dir / "user-guide" / "login.md").write_text(
        "# Login\n\nUsers sign in through Keycloak.\n\n## Logout\n\nPress Sign out.\n",
        encoding="utf-8",
    )
    (docs_dir / "user-guide" / "runs.md").unlink()
    changed = service.ingest(docs_dir, ["user-guide"])

    # Then
    assert (changed.embedded_docs, changed.removed_docs, changed.total_chunks) == (1, 1, 2)
    assert embed_calls == [2]
    assert {chunk.doc_path for chunk in service.db.query(DocChunk)} == {"user-guide/login.md"}


def test_ingest_embeds_again_when_forced_or_when_the_model_changes(
    service: DocIngestService, docs_dir: Path, embed_calls: list[int]
) -> None:
    # Given
    service.ingest(docs_dir, ["user-guide"])

    # When
    forced = service.ingest(docs_dir, ["user-guide"], force=True)
    service.model = "other-model"
    other_model = service.ingest(docs_dir, ["user-guide"])

    # Then
    assert forced.embedded_docs == 2
    assert other_model.embedded_docs == 2
    assert other_model.total_chunks == 3
    assert {chunk.embedding_model for chunk in service.db.query(DocChunk)} == {"other-model"}


def test_status_lists_what_ingest_would_change(service: DocIngestService, docs_dir: Path) -> None:
    # Given
    service.ingest(docs_dir, ["user-guide"])
    (docs_dir / "user-guide" / "login.md").write_text("# Login\n\nChanged.\n", encoding="utf-8")
    (docs_dir / "user-guide" / "runs.md").unlink()
    (docs_dir / "user-guide" / "solver.md").write_text("# Solver\n\nNew.\n", encoding="utf-8")

    # When
    status = service.status(docs_dir, ["user-guide"])

    # Then
    assert (status.new, status.changed, status.removed, status.unchanged) == (
        ["user-guide/solver.md"],
        ["user-guide/login.md"],
        ["user-guide/runs.md"],
        [],
    )


def test_the_app_database_holds_no_doc_chunks(
    app_server: str, db_connection: psycopg.Connection
) -> None:
    # When
    table = db_connection.execute("SELECT to_regclass('doc_chunks')").fetchone()[0]
    extension = db_connection.execute(
        "SELECT 1 FROM pg_extension WHERE extname = 'vector'"
    ).fetchone()

    # Then
    assert table is None, "doc_chunks lives in the vector database only"
    assert extension is None, "the app database runs on plain Postgres, without pgvector"


def test_search_ranks_the_matching_chunk_first(service: DocIngestService, docs_dir: Path) -> None:
    # Given
    service.ingest(docs_dir, ["user-guide"])

    # When
    hits = service.search("Why did the solver stop?", top_k=3)

    # Then
    assert hits[0].url == "user-guide/runs.md#runs"
    assert hits[0].vector_rank == 1
    assert hits[0].text_rank == 1
    assert hits[0].score > hits[1].score


def test_search_finds_a_chunk_by_an_exact_word_the_embedding_misses(
    service: DocIngestService, docs_dir: Path
) -> None:
    # Given: "written" is none of the fake embedding's topics, so only the
    # full-text half of the search can tell the chunks apart.
    service.ingest(docs_dir, ["user-guide"])

    # When
    hits = service.search("written", top_k=1)

    # Then
    assert hits[0].url == "user-guide/runs.md#storage"
    assert hits[0].text_rank == 1


def _pypsa_page(doc_path: str, markdown: str, version: str = "v1.4.0") -> DocPage:
    url = f"https://docs.test/{version}/{doc_path}"
    return DocPage(doc_path, markdown, url, doc_path.split("/", 1)[0], f"{version}:{markdown}")


def test_each_source_is_ingested_and_searched_apart(
    service: DocIngestService, docs_dir: Path
) -> None:
    # Given a PyPSA page with the same path as a Manta page has
    service.ingest(docs_dir, ["user-guide"])
    pypsa = _pypsa_page("user-guide/runs.md", "# Solving {#solving}\n\nThe solver is HiGHS.\n")

    # When
    service.ingest_pages("pypsa", [pypsa])
    again = service.ingest(docs_dir, ["user-guide"])

    # Then
    assert again.removed_docs == 0, "ingesting Manta's docs leaves the PyPSA pages in place"
    manta_hits = service.search("Why did the solver stop?", top_k=5)
    pypsa_hits = service.search("Why did the solver stop?", top_k=5, source="pypsa")
    assert {hit.url for hit in manta_hits} <= {
        "user-guide/runs.md#runs",
        "user-guide/runs.md#storage",
        "user-guide/login.md#login",
    }, "a search of Manta's docs returns no PyPSA chunk"
    assert [hit.url for hit in pypsa_hits] == [
        "https://docs.test/v1.4.0/user-guide/runs.md#solving"
    ]


def test_a_new_version_replaces_the_pypsa_pages_and_no_pages_removes_them(
    service: DocIngestService,
) -> None:
    # Given
    service.ingest_pages("pypsa", [_pypsa_page("user-guide/faq/", "# FAQ\n\nThe solver.\n")])

    # When
    newer = _pypsa_page("user-guide/faq/", "# FAQ\n\nThe solver.\n", version="v1.5.0")
    replaced = service.ingest_pages("pypsa", [newer])

    # Then
    assert replaced.embedded_docs == 1
    urls = [url for (url,) in service.db.query(DocChunk.url).filter(DocChunk.source == "pypsa")]
    assert urls == ["https://docs.test/v1.5.0/user-guide/faq/#faq"]

    # When
    removed = service.ingest_pages("pypsa", [])

    # Then
    assert removed.removed_docs == 1
    assert service.db.query(DocChunk).filter(DocChunk.source == "pypsa").count() == 0
