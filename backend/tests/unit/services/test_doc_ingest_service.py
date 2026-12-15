# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import hashlib
import json
from pathlib import Path
from unittest.mock import MagicMock

import httpx2
import pytest

from manta.config.chat_config import ChatCredentialsError
from manta.entities.doc_chunk import EMBEDDING_DIMENSIONS
from manta.services import doc_ingest_service as doc_ingest_service_module
from manta.services.doc_ingest_service import (
    PLANNED_LABEL,
    DocIngestService,
    DocPage,
    EmbeddingError,
    chunk_markdown,
    manta_doc_pages,
)

BASE_URL = "http://models.test/v1"

PAGE = """<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Runs

A run executes a playbook.

## Start a run

Open the project and press Run.

### From the command line

```bash
# not a heading
manta run start

--project demo
```

## Empty section

## Results

| Column | Meaning |
| --- | --- |
| status | The run's state |
"""


def _service(handler, api_key: str | None = None, api: str = "openai") -> DocIngestService:
    client = httpx2.Client(transport=httpx2.MockTransport(handler))
    return DocIngestService(MagicMock(), client, BASE_URL, "bge-m3", api_key, api)


def _embeddings(request: httpx2.Request) -> httpx2.Response:
    texts = json.loads(request.content)["input"]
    data = [
        {"index": index, "embedding": [float(len(text))] * EMBEDDING_DIMENSIONS}
        for index, text in enumerate(texts)
    ]
    # Reversed on purpose: the API's `index` decides the order, not the position.
    return httpx2.Response(200, json={"data": data[::-1]})


def test_chunk_markdown_makes_one_chunk_per_section_with_text() -> None:
    chunks = chunk_markdown(PAGE)

    assert [chunk.heading_path for chunk in chunks] == [
        "Runs",
        "Runs > Start a run",
        "Runs > Start a run > From the command line",
        "Runs > Results",
    ]
    assert [chunk.anchor for chunk in chunks] == [
        "runs",
        "start-a-run",
        "from-the-command-line",
        "results",
    ]


def test_chunk_markdown_drops_the_licence_comment_and_prefixes_the_heading_path() -> None:
    first = chunk_markdown(PAGE)[0]

    assert "SPDX" not in first.content
    assert first.content == "Runs\n\nA run executes a playbook."


def test_chunk_markdown_keeps_a_code_block_whole_and_ignores_headings_inside_it() -> None:
    # Small enough that every blank-line-separated block would be its own chunk.
    chunks = chunk_markdown(PAGE, max_chars=20)

    code = [chunk for chunk in chunks if "```bash" in chunk.content]
    assert len(code) == 1
    assert "# not a heading\nmanta run start\n\n--project demo\n```" in code[0].content


def test_chunk_markdown_keeps_a_table_whole() -> None:
    chunks = chunk_markdown(PAGE, max_chars=20)

    table = [chunk for chunk in chunks if "| Column |" in chunk.content]
    assert len(table) == 1
    assert "| status | The run's state |" in table[0].content


def test_chunk_markdown_splits_a_long_section_at_blank_lines() -> None:
    page = "# Title\n\n" + "\n\n".join(f"Paragraph {n} " + "x" * 80 for n in range(6))

    chunks = chunk_markdown(page, max_chars=250)

    assert len(chunks) == 3
    assert all(chunk.heading_path == "Title" for chunk in chunks)
    assert all(len(chunk.content) <= 250 + len("Title\n\n") for chunk in chunks)


def test_chunk_markdown_strips_front_matter_and_handles_a_page_without_headings() -> None:
    chunks = chunk_markdown("---\ntitle: x\n---\nJust text.\r\nSecond line.")

    assert len(chunks) == 1
    assert chunks[0].heading_path == ""
    assert chunks[0].content == "Just text.\nSecond line."


LICENCE_BELOW_FRONT_MATTER_PAGE = """---
tags:
  - Everyone
---

<!--
SPDX-License-Identifier: CC-BY-4.0
-->

# T

x
"""


def test_chunk_markdown_drops_the_licence_comment_below_front_matter() -> None:
    chunks = chunk_markdown(LICENCE_BELOW_FRONT_MATTER_PAGE)

    assert [chunk.content for chunk in chunks] == ["T\n\nx"], "the comment is no chunk"


PLANNED_SECTION_PAGE = """# Deployment

Manta runs on one virtual machine.

## Kubernetes

!!! warning "Planned"

    This section describes work that is not built yet.

Each run gets a pod.

A second paragraph about pods.

### What it requires

A cluster.

```markdown
!!! warning "Planned"
```

## Scaling

One machine today.
"""


def test_chunk_markdown_labels_every_chunk_of_a_planned_section_and_below_it() -> None:
    chunks = chunk_markdown(PLANNED_SECTION_PAGE, max_chars=120)

    planned = {
        chunk.heading_path
        for chunk in chunks
        if chunk.content.startswith(f"{chunk.heading_path}\n\n{PLANNED_LABEL}\n\n")
    }
    kubernetes = [chunk for chunk in chunks if chunk.heading_path == "Deployment > Kubernetes"]
    assert len(kubernetes) > 1, "the section is long enough to split"
    assert planned == {
        "Deployment > Kubernetes",
        "Deployment > Kubernetes > What it requires",
    }, "the label covers the section and its subheadings, and ends at the next section"
    assert all(PLANNED_LABEL in chunk.content for chunk in kubernetes), "every piece has it"
    assert all(
        PLANNED_LABEL not in chunk.content
        for chunk in chunks
        if chunk.heading_path in ("Deployment", "Deployment > Scaling")
    ), "text before and after the planned section has no label"


def test_chunk_markdown_ignores_a_planned_warning_inside_a_code_block() -> None:
    page = '# Docs\n\n```markdown\n!!! warning "Planned"\n```\n\n## Next\n\nBuilt.'

    chunks = chunk_markdown(page)

    assert all(PLANNED_LABEL not in chunk.content for chunk in chunks), "an example is no label"


def test_chunk_markdown_labels_every_chunk_of_a_page_with_planned_status() -> None:
    page = (
        "---\nstatus: planned\ntags:\n  - Everyone\n---\n\n# Future\n\nIntro.\n\n## Part\n\nText."
    )

    chunks = chunk_markdown(page)

    assert [chunk.content for chunk in chunks] == [
        f"Future\n\n{PLANNED_LABEL}\n\nIntro.",
        f"Future > Part\n\n{PLANNED_LABEL}\n\nText.",
    ], "the front matter labels the whole page"


def test_chunk_markdown_uses_a_headings_own_anchor() -> None:
    chunks = chunk_markdown("# Open questions\n\n### Who names a record? {#who-owns-a-record}\n\nx")

    assert chunks[0].heading_path == "Open questions > Who names a record?"
    assert chunks[0].anchor == "who-owns-a-record"


def test_embed_returns_vectors_in_input_order_across_batches() -> None:
    requests: list[httpx2.Request] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        requests.append(request)
        return _embeddings(request)

    texts = ["x" * length for length in range(1, 21)]

    vectors = _service(handler).embed(texts)

    assert [vector[0] for vector in vectors] == [float(n) for n in range(1, 21)]
    assert len(requests) == 2
    assert str(requests[0].url) == f"{BASE_URL}/embeddings"
    assert json.loads(requests[0].content)["model"] == "bge-m3"


def test_embed_asks_for_the_stored_vector_size() -> None:
    # Given
    requests: list[httpx2.Request] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        requests.append(request)
        return _embeddings(request)

    # When
    _service(handler).embed(["a"])

    # Then
    assert json.loads(requests[0].content) == {
        "model": "bge-m3",
        "input": ["a"],
        "dimensions": 1024,
    }, "the request names the size the doc_chunks column stores"


def test_embed_sends_the_api_key_only_when_one_is_set(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CHAT_AUTH_HEADER", "Authorization")
    seen: list[str | None] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append(request.headers.get("Authorization"))
        return _embeddings(request)

    _service(handler).embed(["a"])
    _service(handler, api_key="secret").embed(["a"])

    assert seen == [None, "Bearer secret"]


def test_embed_sends_the_api_key_in_the_configured_header(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    monkeypatch.setenv("CHAT_AUTH_HEADER", "x-goog-api-key")
    requests: list[httpx2.Request] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        requests.append(request)
        return _embeddings(request)

    # When
    _service(handler, api_key="fake-key").embed(["a"])

    # Then
    headers = requests[0].headers
    assert headers.get("x-goog-api-key") == "fake-key", "the key goes in the configured header"
    assert "Authorization" not in headers, "no Bearer header alongside the configured one"


def test_embed_asks_for_the_headers_once_per_batch(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given an auth mode that hands out a new access token on every call
    tokens = iter(["first-token", "second-token"])
    asked: list[str | None] = []

    def auth_headers(api_key: str | None) -> dict[str, str]:
        asked.append(api_key)
        return {"Authorization": f"Bearer {next(tokens)}"}

    monkeypatch.setattr(doc_ingest_service_module, "chat_auth_headers", auth_headers)
    seen: list[str | None] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append(request.headers.get("Authorization"))
        return _embeddings(request)

    # When 20 texts are embedded, which is two batches
    _service(handler).embed(["x"] * 20)

    # Then
    assert len(asked) == 2, "the headers are built once per batch, not once per call"
    assert seen == ["Bearer first-token", "Bearer second-token"], (
        "each batch carries the token that was current when it was sent"
    )


def test_embed_turns_missing_credentials_into_an_embedding_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given a machine whose credentials cannot give a token
    def no_credentials(api_key: str | None) -> dict[str, str]:
        raise ChatCredentialsError("No Google Cloud credentials were found.")

    monkeypatch.setattr(doc_ingest_service_module, "chat_auth_headers", no_credentials)
    requests: list[httpx2.Request] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        requests.append(request)
        return _embeddings(request)

    # When/Then
    with pytest.raises(EmbeddingError, match="No Google Cloud credentials were found"):
        _service(handler).embed(["a"])
    assert requests == [], "the embeddings API is not asked without credentials"


def test_embed_sends_vertex_ai_one_request_per_text() -> None:
    # Given
    urls: list[str] = []
    bodies: list[dict] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        urls.append(str(request.url))
        body = json.loads(request.content)
        bodies.append(body)
        size = float(len(body["content"]["parts"][0]["text"]))
        return httpx2.Response(200, json={"embedding": {"values": [size] * EMBEDDING_DIMENSIONS}})

    # When
    vectors = _service(handler, api="vertex").embed(["a", "bbb"])

    # Then
    assert urls == [f"{BASE_URL}/publishers/google/models/bge-m3:embedContent"] * 2, (
        "embedContent takes one text, so each text is a request"
    )
    assert bodies == [
        {"content": {"parts": [{"text": "a"}]}, "outputDimensionality": EMBEDDING_DIMENSIONS},
        {"content": {"parts": [{"text": "bbb"}]}, "outputDimensionality": EMBEDDING_DIMENSIONS},
    ], "Vertex AI takes the vector size as a field of the request"
    assert [vector[0] for vector in vectors] == [1.0, 3.0], "vectors keep the order of the texts"


def test_embed_rejects_an_api_that_does_not_exist() -> None:
    # Given
    def handler(request: httpx2.Request) -> httpx2.Response:
        raise AssertionError("no request goes out for an unknown API")

    # When / Then
    with pytest.raises(EmbeddingError, match="CHAT_EMBED_API is 'native'"):
        _service(handler, api="native").embed(["a"])


def test_embed_rejects_a_vector_of_the_wrong_size() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        return httpx2.Response(200, json={"data": [{"index": 0, "embedding": [0.1, 0.2]}]})

    with pytest.raises(EmbeddingError, match="2 dimensions"):
        _service(handler).embed(["a"])


@pytest.mark.parametrize(
    "handler",
    [
        lambda request: httpx2.Response(500, text="model crashed"),
        lambda request: httpx2.Response(200, json={"unexpected": True}),
        lambda request: (_ for _ in ()).throw(httpx2.ConnectError("refused")),
    ],
    ids=["server-error", "malformed-body", "unreachable"],
)
def test_embed_turns_an_api_failure_into_an_embedding_error(handler) -> None:
    with pytest.raises(EmbeddingError, match="bge-m3"):
        _service(handler).embed(["a"])


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def test_status_sorts_pages_by_how_they_compare_with_the_stored_chunks(tmp_path: Path) -> None:
    # Given
    guide = tmp_path / "user-guide"
    guide.mkdir()
    for name in ("new.md", "edited.md", "same.md", "other-model.md"):
        (guide / name).write_text(f"# {name}\n\nText.\n", encoding="utf-8")
    db = MagicMock()
    db.query.return_value.filter.return_value.distinct.return_value = [
        ("user-guide/edited.md", _sha256("# edited.md\n\nOld text.\n"), "bge-m3"),
        ("user-guide/same.md", _sha256("# same.md\n\nText.\n"), "bge-m3"),
        ("user-guide/other-model.md", _sha256("# other-model.md\n\nText.\n"), "old-model"),
        ("user-guide/deleted.md", _sha256("gone"), "bge-m3"),
    ]
    service = DocIngestService(db, MagicMock(), BASE_URL, "bge-m3")

    # When
    status = service.status(tmp_path, ["user-guide"])

    # Then
    assert status.new == ["user-guide/new.md"]
    assert status.changed == ["user-guide/edited.md", "user-guide/other-model.md"], (
        "a new embedding model counts as a change"
    )
    assert status.removed == ["user-guide/deleted.md"]
    assert status.unchanged == ["user-guide/same.md"]
    assert not service.client.post.called, "status embeds nothing"


def test_status_lists_a_page_of_overlapping_sections_once(tmp_path: Path) -> None:
    # Given
    (tmp_path / "user-guide").mkdir()
    (tmp_path / "user-guide" / "runs.md").write_text("# Runs\n", encoding="utf-8")
    db = MagicMock()
    db.query.return_value.filter.return_value.distinct.return_value = []

    # When
    status = DocIngestService(db, MagicMock(), BASE_URL, "bge-m3").status(
        tmp_path, ["user-guide", "user-guide"]
    )

    # Then
    assert status.new == ["user-guide/runs.md"]


def test_manta_doc_pages_address_each_page_by_its_path_and_hash_its_text(tmp_path: Path) -> None:
    # Given
    (tmp_path / "user-guide").mkdir()
    (tmp_path / "user-guide" / "runs.md").write_text("# Runs\n", encoding="utf-8")

    # When
    pages = manta_doc_pages(tmp_path, ["user-guide"])

    # Then
    assert pages == [
        DocPage(
            doc_path="user-guide/runs.md",
            markdown="# Runs\n",
            url="user-guide/runs.md",
            kind="user-guide",
            content_hash=_sha256("# Runs\n"),
        )
    ], "the hash is of the text alone, so chunks stored before sources existed stay valid"


def test_status_of_pages_compares_with_the_chunks_of_that_source_only() -> None:
    # Given
    db = MagicMock()
    db.query.return_value.filter.return_value.distinct.return_value = [
        ("user-guide/faq/", "old-hash", "bge-m3"),
        ("user-guide/gone/", "hash", "bge-m3"),
    ]
    service = DocIngestService(db, MagicMock(), BASE_URL, "bge-m3")
    page = DocPage(
        "user-guide/faq/", "# FAQ\n", "https://docs.test/v1/faq/", "user-guide", "new-hash"
    )

    # When
    status = service.status_of_pages("pypsa", [page])

    # Then
    assert status.changed == ["user-guide/faq/"]
    assert status.removed == ["user-guide/gone/"]
    criterion = db.query.return_value.filter.call_args.args[0]
    assert criterion.right.value == "pypsa", "only the stored chunks of the source are read"
