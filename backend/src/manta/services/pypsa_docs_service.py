# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Reads the PyPSA documentation of one version from its site, as pages the docs
index can store.

The site publishes a sitemap per version. Every page of the chosen sections is
downloaded and its HTML turned into Markdown, so the same chunking, hashing and
search apply as for Manta's own docs. A page that is a rendered Jupyter notebook
is left out. The PyPSA documentation is licensed CC-BY-4.0, and each chunk keeps
the address of its section as the attribution.
"""

import hashlib
import re
from dataclasses import dataclass

import httpx2

from manta.services.doc_ingest_service import DocPage
from manta.services.html_markdown import article_markdown

_USER_AGENT = "manta-ingest-docs"
_CANONICAL_BASE_URL = "https://docs.pypsa.org"
_SITEMAP_LOC = re.compile(r"<loc>\s*([^<\s]+)\s*</loc>")
_NOTEBOOK_MARK = "jp-Notebook"


class PypsaDocsError(Exception):
    """The PyPSA documentation could not be read: the site did not answer, or the
    version has no page in the chosen sections."""


def _is_below(doc_path: str, sections: list[str]) -> bool:
    """Whether the page is one of `sections` or below one. A section matches whole
    path parts only, so `user-guide/plot` does not match `user-guide/plotting/`."""
    path = doc_path.strip("/")
    return any(
        path == section or path.startswith(f"{section}/")
        for section in (section.strip("/") for section in sections)
    )


def _is_notebook(html: str) -> bool:
    """Whether the page is a notebook as mkdocs-jupyter renders it. Such a page is
    code and its printed output with no headings between them, so it would give
    one chunk of many thousand characters that is of no use to a search."""
    return _NOTEBOOK_MARK in html


@dataclass(frozen=True)
class PypsaDocsService:
    client: httpx2.Client
    base_url: str
    """The site the pages are downloaded from: docs.pypsa.org or a mirror of it."""

    version: str
    """A version the site has built, such as `v1.4.0`."""

    sections: list[str]
    """The paths below the version whose pages are read, such as `user-guide`."""

    excluded: list[str]
    """Paths below `sections` whose pages are left out."""

    def pages(self) -> list[DocPage]:
        """Every page of the chosen sections that is not a notebook, downloaded now.
        Raises `PypsaDocsError` when the site fails or no page matches, so that a
        broken download never reads as "the documentation is empty"."""
        root = f"{self.base_url}/{self.version}/"
        addresses = [
            address
            for address in self._sitemap(root)
            if address.startswith(root) and self._is_wanted(address[len(root) :])
        ]
        if not addresses:
            raise PypsaDocsError(
                f"The PyPSA documentation at {root} lists no page below "
                f"{', '.join(self.sections) or 'any section'}. Check "
                "CHAT_PYPSA_DOCS_VERSION and CHAT_PYPSA_DOCS_SECTIONS."
            )
        downloads = ((address, self._get(address)) for address in sorted(set(addresses)))
        return [
            self._page(address[len(root) :], html)
            for address, html in downloads
            if not _is_notebook(html)
        ]

    def _is_wanted(self, doc_path: str) -> bool:
        return _is_below(doc_path, self.sections) and not _is_below(doc_path, self.excluded)

    def _sitemap(self, root: str) -> list[str]:
        return _SITEMAP_LOC.findall(self._get(f"{root}sitemap.xml"))

    def _page(self, doc_path: str, html: str) -> DocPage:
        """A page whose citation links to docs.pypsa.org, whichever site served it,
        since the chat shows only links to that site."""
        address = f"{_CANONICAL_BASE_URL}/{self.version}/{doc_path}"
        markdown = article_markdown(html)
        return DocPage(
            doc_path=doc_path,
            markdown=markdown,
            url=address,
            kind=doc_path.split("/", 1)[0],
            # The address holds the version, so a new version stores every page
            # again, with links to that version, even where the text is the same.
            content_hash=hashlib.sha256(f"{address}\n{markdown}".encode()).hexdigest(),
        )

    def _get(self, address: str) -> str:
        try:
            response = self.client.get(
                address, headers={"User-Agent": _USER_AGENT}, follow_redirects=True
            )
            response.raise_for_status()
        except httpx2.HTTPError as error:
            raise PypsaDocsError(f"Reading {address} failed: {error}") from error
        return response.text
