# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from pydantic import BaseModel

from manta.services.results.proposal_result import ProposalResult


class CitationResult(BaseModel):
    """A documentation section the model was given for this answer."""

    index: int
    """The number the model refers to the section by, from 1, within one answer."""

    title: str
    heading_path: str
    url: str
    """Relative to the docs root for Manta's docs, e.g. `user-guide/run.md#start-a-run`,
    and a full address for the PyPSA documentation."""


class ToolResult(BaseModel):
    """What one tool call gave back: `content` goes to the model that asked, and the
    web app never shows it."""

    name: str
    ok: bool
    content: str
    citations: list[CitationResult] = []
    proposal: ProposalResult | None = None
    """The change the tool proposed, for the user to accept or reject."""
