# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import ClassVar, Literal

from pydantic import BaseModel

from manta.services.results.proposal_result import ProposalResult
from manta.services.results.tool_result import CitationResult


class GetChatStatusResult(BaseModel):
    enabled: bool
    model: str | None
    """The chat model's id as `CHAT_MODEL` sets it, e.g. `gemini-3.5-flash-lite`.
    `None` when chat is disabled."""

    max_messages: int
    """The most messages one request may carry, the new one included."""

    max_message_chars: int
    max_history_chars: int
    """The most characters all messages of one request may have together."""

    daily_message_limit: int
    """Messages the user may send in any 24 hours."""

    messages_used_today: int
    """Messages the user sent in the last 24 hours, as far as this server process
    has seen: the count is kept in memory."""


class ChatCitedSourceResult(CitationResult):
    """A documentation section the finished answer cites, sent once per section."""

    event: ClassVar[str] = "citation"

    index: int
    """The number to show for the section, from 1, in the order the answer first
    cites it."""

    markers: list[int]
    """The numbers the answer's text cites the section by, ascending. More than one
    when the model was given the same section twice."""


class ChatTextDeltaResult(BaseModel):
    event: ClassVar[str] = "text_delta"

    text: str


class ChatToolCallResult(BaseModel):
    event: ClassVar[str] = "tool_call"

    name: str
    label: str
    """What the tool is doing in plain words, e.g. "Checking run logs". Never its
    arguments."""


class ChatToolResultSummaryResult(BaseModel):
    event: ClassVar[str] = "tool_result_summary"

    name: str
    ok: bool


class ChatProposalResult(ProposalResult):
    """A change the tool that just ended proposed, for the user to accept or reject."""

    event: ClassVar[str] = "proposal"


class ChatUsageResult(BaseModel):
    event: ClassVar[str] = "usage"

    input_tokens: int
    output_tokens: int


class ChatErrorResult(BaseModel):
    event: ClassVar[str] = "error"

    code: Literal["model_unavailable", "timeout", "internal"]
    message: str


class ChatDoneResult(BaseModel):
    event: ClassVar[str] = "done"

    finish_reason: Literal["stop", "length", "tool_limit"]


ChatEventResult = (
    ChatTextDeltaResult
    | ChatToolCallResult
    | ChatToolResultSummaryResult
    | ChatProposalResult
    | ChatCitedSourceResult
    | ChatUsageResult
    | ChatErrorResult
    | ChatDoneResult
)
"""One server-sent event of an answer: `event` is its name, the fields its data."""
