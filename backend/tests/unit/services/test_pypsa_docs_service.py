# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import hashlib

import httpx2
import pytest

from manta.services.pypsa_docs_service import PypsaDocsError, PypsaDocsService

BASE_URL = "https://docs.test"
ROOT = f"{BASE_URL}/v1.4.0/"

SITEMAP = f"""<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
    <url><loc>{ROOT}</loc><lastmod>2026-10-09</lastmod></url>
    <url><loc>{ROOT}user-guide/components/generators/</loc></url>
    <url><loc>{ROOT}user-guide/faq/</loc></url>
    <url><loc>{ROOT}user-guide/clustering/</loc></url>
    <url><loc>{ROOT}user-guide/plotting/maps/</loc></url>
    <url><loc>{ROOT}user-guide/plotting-tips/</loc></url>
    <url><loc>{ROOT}examples/unit-commitment/</loc></url>
    <url><loc>{ROOT}api/networks/network/</loc></url>
    <url><loc>{BASE_URL}/latest/user-guide/faq/</loc></url>
</urlset>
"""

NOTEBOOK = (
    '<html><body><article><div class="jp-Notebook"><div class="jp-Cell">'
    "<pre>n.cluster()</pre></div></div></article></body></html>"
)


def _page(title: str) -> str:
    return (
        "<html><body><nav>Menu</nav>"
        f'<article class="md-content__inner md-typeset"><h1 id="{title.lower()}">{title}</h1>'
        f"<p>About {title}.</p></article></body></html>"
    )


def _site(requests: list[httpx2.Request], failing: str | None = None) -> httpx2.Client:
    """A site that serves the sitemap and one page per address, and answers 503
    for the address that ends with `failing`."""

    def handler(request: httpx2.Request) -> httpx2.Response:
        requests.append(request)
        address = str(request.url)
        if failing is not None and address.endswith(failing):
            return httpx2.Response(503)
        if address.endswith("sitemap.xml"):
            return httpx2.Response(200, text=SITEMAP)
        if address.endswith("clustering/"):
            return httpx2.Response(200, text=NOTEBOOK)
        return httpx2.Response(200, text=_page(address.rstrip("/").rsplit("/", 1)[-1].title()))

    return httpx2.Client(transport=httpx2.MockTransport(handler))


def _service(client: httpx2.Client, **overrides) -> PypsaDocsService:
    settings = {"sections": ["user-guide"], "excluded": ["user-guide/plotting"], **overrides}
    return PypsaDocsService(client, BASE_URL, "v1.4.0", **settings)


def test_pages_are_the_chosen_sections_of_the_version_as_markdown() -> None:
    # Given
    requests: list[httpx2.Request] = []

    # When
    pages = _service(_site(requests)).pages()

    # Then
    assert [page.doc_path for page in pages] == [
        "user-guide/components/generators/",
        "user-guide/faq/",
        "user-guide/plotting-tips/",
    ], (
        "an excluded path matches whole path parts, and other versions and rendered "
        "notebooks are left out"
    )
    generators = pages[0]
    assert generators.url == "https://docs.pypsa.org/v1.4.0/user-guide/components/generators/", (
        "the citation links to docs.pypsa.org, not to the mirror that served the page"
    )
    assert generators.kind == "user-guide"
    assert generators.markdown.startswith("# Generators {#generators}")
    assert "Menu" not in generators.markdown, "only the article is kept"
    assert str(requests[0].url) == f"{ROOT}sitemap.xml"
    assert len(requests) == 5, "pages outside the chosen sections are not downloaded"


def test_a_page_hash_covers_its_address_so_a_new_version_is_stored_again() -> None:
    # Given
    page = _service(_site([])).pages()[0]

    # Then
    assert page.content_hash == hashlib.sha256(f"{page.url}\n{page.markdown}".encode()).hexdigest()


def test_pages_fail_when_the_version_has_no_page_in_the_sections() -> None:
    # When
    with pytest.raises(PypsaDocsError) as raised:
        _service(_site([]), sections=["reference"]).pages()

    # Then
    assert "CHAT_PYPSA_DOCS_SECTIONS" in str(raised.value)


@pytest.mark.parametrize("failing", ["sitemap.xml", "user-guide/faq/"])
def test_pages_fail_as_a_whole_when_one_download_fails(failing: str) -> None:
    # When
    with pytest.raises(PypsaDocsError) as raised:
        _service(_site([], failing=failing)).pages()

    # Then
    assert failing in str(raised.value), "the message names the address that failed"
