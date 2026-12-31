# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The tools an AI model may call, and the one way to call them. The chat and the MCP
server share them. They only read, except those that propose a change, which its user then
accepts or rejects in Manta (see ProposalService).

A tool name and its arguments come from the model, so they are untrusted: only a
tool in the registry runs, its arguments are checked against a typed shape, and
the user is always the signed-in one, never one the model names. What goes back
to the model is capped, stripped of storage paths and secrets, and wrapped as
quoted data.
"""

import json
import logging
from collections import deque
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from fastapi import Depends, HTTPException
from playbook.playbooks import BlockStepDoc, PlaybookDoc, PlaybookStepDoc
from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
    model_validator,
)

from manta.config.ai_changes_config import ai_changes_enabled
from manta.config.chat_config import (
    chat_pypsa_docs_version,
    chat_rag_min_score,
    chat_rag_top_k,
)
from manta.entities.doc_chunk import MANTA_SOURCE, PYPSA_SOURCE
from manta.services.datarecord_store_service import DatarecordStoreService
from manta.services.doc_ingest_service import DocIngestService
from manta.services.errors import ProposalRefusedError
from manta.services.playbook_service import PlaybookService
from manta.services.project_service import ProjectService
from manta.services.proposal_service import DASHBOARD_ELEMENTS, ProposalService
from manta.services.redaction_service import RedactionService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.doc_ingest_result import DocSearchHit
from manta.services.results.playbook_result import GetPlaybookResult
from manta.services.results.project_result import ProjectResult
from manta.services.results.proposal_result import ProposalResult
from manta.services.results.run_result import GetRunResult, ListUserRunsResult
from manta.services.results.tool_result import CitationResult, ToolResult
from manta.services.run_service import RESULT_KIND, RUN_ID_LENGTH, RUN_LOG_PAGE_SIZE, RunService

logger = logging.getLogger(__name__)

RUN_NOT_FOUND_MESSAGE = "Run not found"
"""The answer for a run that does not exist and for one that is not the user's, so
a guessed ID does not show whether a run exists."""

PROPOSED_NOTE = "Waiting for the user to accept it in Manta. Nothing has changed yet."

_MAX_LISTED_RUNS = 20
_MAX_LOG_LINES = 200
_MAX_LOG_PAGES = 50
"""How many pages of a log a tool reads to reach its end: 10,000 lines."""

_MAX_LISTED_PROJECTS = 20
_MAX_LISTED_RECORDS = 40
"""Over all projects. Naming the scenarios of a data record reads every revision of it."""

_MAX_DOC_QUERY_CHARS = 300
_MAX_DOC_HITS = 8
_TRUNCATED = "\n[truncated]"
# Below this, a result is too short to be of use to the model.
_MIN_OUTPUT_CHARS = 200


def _clamp(low: int, high: int) -> Callable[[int], int]:
    return lambda value: max(low, min(high, value))


class _ListMyRunsArguments(BaseModel):
    status: str | None = Field(
        default=None,
        description="Only runs in this state, e.g. FAILED, RUNNING or COMPLETED.",
    )
    # Clamped, not refused: a small model that asks for 50 still gets its answer.
    limit: Annotated[int, AfterValidator(_clamp(1, _MAX_LISTED_RUNS))] = Field(
        default=10,
        description="How many runs, newest first.",
        json_schema_extra={"minimum": 1, "maximum": _MAX_LISTED_RUNS},
    )


class RunArguments(BaseModel):
    run_id: UUID | None = Field(
        default=None,
        description="The run's ID. Leave out to use the run the user is looking at.",
    )


class _RunLogsArguments(RunArguments):
    step: str | None = Field(
        default=None,
        description=(
            "A step of the run, to get the log of that step's block, which is where a "
            "solver writes. Leave out for the playbook's own log."
        ),
    )
    tail: Annotated[int, AfterValidator(_clamp(1, _MAX_LOG_LINES))] = Field(
        default=50,
        description="How many of the last log lines.",
        json_schema_extra={"minimum": 1, "maximum": _MAX_LOG_LINES},
    )


class _NoArguments(BaseModel):
    pass


class _ConfigSchemaArguments(BaseModel):
    playbook: str = Field(
        description="The playbook's id, e.g. `capacity-expansion` or the `playbook` of a run."
    )
    step: str | None = Field(
        default=None,
        description="A step of the playbook, to get the settings of that step.",
    )


class _SearchDocsArguments(BaseModel):
    query: str = Field(
        description="What to look for, in a few words or as a question.",
        min_length=1,
        max_length=_MAX_DOC_QUERY_CHARS,
    )
    k: Annotated[int, AfterValidator(_clamp(1, _MAX_DOC_HITS))] | None = Field(
        default=None,
        description="How many passages.",
        json_schema_extra={"minimum": 1, "maximum": _MAX_DOC_HITS},
    )


class _ProposalArguments(BaseModel):
    # An argument that would be dropped is refused, so the model does not tell the user
    # about something that is not in the proposal.
    model_config = ConfigDict(extra="forbid")

    project_id: UUID = Field(description="The project's ID, from list_my_projects.")

    @model_validator(mode="after")
    def _check_no_nul(self) -> Self:
        """Refuses a U+0000 anywhere, which Postgres cannot store."""
        if "\\u0000" in self.model_dump_json():
            raise ValueError("a text holds a U+0000 character, which cannot be stored")
        return self


class _ProposeRunArguments(_ProposalArguments):
    playbook_id: str = Field(description="The playbook's id, from list_playbooks.")
    store: str = Field(description="The `store` of the data record, from list_my_projects.")
    scenario: str | None = Field(
        default=None,
        description=(
            "The scenario to start from, from list_my_projects. Leave out for the data "
            "record's base scenario."
        ),
    )
    inputs: dict[str, Any] = Field(
        default_factory=dict,
        description=(
            "The playbook's inputs to set, by name, from get_config_schema. The others take "
            "their defaults."
        ),
    )
    settings: dict[str, dict[str, Any]] = Field(
        default_factory=dict,
        description=(
            "The settings to change, by step, from get_config_schema with `step`. Join the "
            "ids of nested steps with `/`. The others keep the playbook's values."
        ),
    )


_Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class _DashboardTab(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: _Label
    elements: list[Literal[*DASHBOARD_ELEMENTS]] = Field(min_length=1, max_length=12)


class _ProposeDashboardArguments(_ProposalArguments):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=256)] = (
        Field(description="The dashboard's name.")
    )
    tabs: list[_DashboardTab] = Field(
        description="The tabs, each with a label and the ids of its elements in order.",
        min_length=1,
        max_length=5,
    )
    result: str | None = Field(
        default=None,
        description=(
            "The run to show: `latest:<scenario>` for the newest run of a scenario, or a "
            "run's ID. Leave out for the newest run of the base scenario."
        ),
    )


@dataclass(frozen=True)
class _ToolCall:
    arguments: BaseModel
    user: AuthenticatedUserResult
    run_uuid: UUID | None
    """The run the user is looking at, already checked to be theirs."""

    max_chars: int
    citation_offset: int
    source_name: str | None
    """The name of the personal token an outside assistant showed. None for the chat."""


@dataclass(frozen=True)
class _ToolOutput:
    payload: object
    """Anything `json.dumps` takes."""

    citations: list[CitationResult] = field(default_factory=list)
    proposal: ProposalResult | None = None


class _ToolFailedError(Exception):
    """A tool's expected "no": the message goes to the model as the result."""


@dataclass(frozen=True)
class Tool:
    name: str
    label: str
    """Shown to the user while the tool runs."""

    description: str
    """Shown to the model."""

    arguments: type[BaseModel]
    max_chars: int
    failure_message: str
    """The result when the tool breaks, e.g. because Prefect cannot be reached."""

    handler: Callable[[_ToolCall], _ToolOutput]
    redact: bool = True
    searches_docs: bool = False
    """Whether it reads the docs index, which only an instance with the chat on has."""

    proposes: bool = False
    """Whether it stores a change for the user to accept. The others only read."""


def parameters(arguments: type[BaseModel]) -> dict:
    """The arguments as the JSON schema sent to the model, without what a small
    model does not need: titles, defaults and the `null` half of an optional."""
    schema = arguments.model_json_schema()
    definitions = schema.get("$defs", {})
    properties = {}
    for name, original in schema.get("properties", {}).items():
        prop = {key: value for key, value in original.items() if key not in ("title", "default")}
        if "anyOf" in prop:
            [value_schema] = [option for option in prop.pop("anyOf") if option != {"type": "null"}]
            prop = {**value_schema, **prop}
        properties[name] = _inlined(prop, definitions)
    return {"type": "object", "properties": properties, "required": schema.get("required", [])}


def _inlined(schema: object, definitions: dict) -> object:
    """A part of a JSON schema with each `$ref` replaced by what it refers to, and without the
    titles of that: not every model follows a `$ref`."""
    if isinstance(schema, list):
        return [_inlined(item, definitions) for item in schema]
    if not isinstance(schema, dict):
        return schema
    if "$ref" in schema:
        schema = definitions[schema["$ref"].removeprefix("#/$defs/")]
    return {
        key: _inlined(item, definitions)
        for key, item in schema.items()
        if not (key == "title" and isinstance(item, str))
    }


def _playbook_name(step: PlaybookStepDoc) -> str:
    return step.playbook.name if isinstance(step.playbook, PlaybookDoc) else step.playbook


def _step_overview(step: BlockStepDoc | PlaybookStepDoc, playbook: GetPlaybookResult) -> dict:
    """One top-level step of `playbook`: what it runs and the `if` it runs under, as
    written."""
    runs_if = step.if_ or "always"
    if isinstance(step, BlockStepDoc):
        summary = playbook.blocks[step.block].summary
        return {"step": step.id, "block": step.block, "summary": summary, "runs_if": runs_if}
    return {"step": step.id, "playbook": _playbook_name(step), "runs_if": runs_if}


def _playbook_overview(playbook: GetPlaybookResult) -> dict:
    """What tells one playbook from another: what each input means and what each
    top-level step runs."""
    return {
        "playbook": playbook.id,
        "name": playbook.name,
        "description": playbook.description,
        "inputs": {name: spec.description for name, spec in playbook.inputs.items()},
        "steps": [_step_overview(step, playbook) for step in playbook.doc.steps],
    }


def _run_name(name: str | None, label: str | None, run_uuid: UUID) -> str | None:
    """A run as the web app names it: the name its user gave it, or else as the app tells
    it from the others of its scenario, such as "Base case
    (1a2b3c4d)": the label of its scenario and the start of its uuid, which the app shows
    with every run and result. The app also names the time the run was submitted, in the
    viewer's time zone, which the backend does not know. None for a run with no name and
    no scenario."""
    if name is not None:
        return name
    if label is None:
        return None
    return f"{label} ({run_uuid.hex[:RUN_ID_LENGTH]})"


def _seconds(start: datetime | None, end: datetime | None) -> int | None:
    """How long something ran, or None when it has not both started and ended."""
    if start is None or end is None:
        return None
    return round((end - start).total_seconds())


def _dump(payload: object) -> str:
    # `</` is escaped so no text in a result can close the tag it is quoted in.
    return json.dumps(payload, ensure_ascii=False, default=str).replace("</", "<\\/")


def _quote(name: str, text: str) -> str:
    return f'<tool_result name="{name}">\n{text}\n</tool_result>'


def _proposed(proposal: ProposalResult, summary: str) -> _ToolOutput:
    return _ToolOutput(
        {
            "proposal_id": proposal.uuid,
            "summary": summary,
            "note": PROPOSED_NOTE,
        },
        proposal=proposal,
    )


@contextmanager
def _proposal_refused() -> Iterator[None]:
    """Hands the model the reason a change may not be proposed, so it can correct it."""
    try:
        yield
    except ProposalRefusedError as error:
        raise _ToolFailedError(error.detail) from None


@contextmanager
def _run_not_found() -> Iterator[None]:
    """Turns the 404 of a missing run and the 403 of someone else's into one answer."""
    try:
        yield
    except HTTPException as error:
        if error.status_code in (403, 404):
            raise _ToolFailedError(RUN_NOT_FOUND_MESSAGE) from None
        raise


class ToolService:
    def __init__(
        self,
        run_service: RunService = Depends(),
        playbook_service: PlaybookService = Depends(),
        doc_ingest_service: DocIngestService = Depends(),
        stores: DatarecordStoreService = Depends(),
        project_service: ProjectService = Depends(),
        proposal_service: ProposalService = Depends(),
        redaction_service: RedactionService = Depends(),
        rag_top_k: int = Depends(chat_rag_top_k),
        rag_min_score: float = Depends(chat_rag_min_score),
        pypsa_docs_version: str | None = Depends(chat_pypsa_docs_version),
        changes_enabled: bool = Depends(ai_changes_enabled),
    ) -> None:
        self.run_service = run_service
        self.playbook_service = playbook_service
        self.doc_ingest_service = doc_ingest_service
        self.stores = stores
        self.rag_top_k = rag_top_k
        self.rag_min_score = rag_min_score
        self.project_service = project_service
        self.proposal_service = proposal_service
        self.redaction_service = redaction_service
        # search_docs comes first: a small model leans towards the first tool, and
        # the tools about runs are only right when the user asks about their own runs.
        tools = [
            Tool(
                name="search_docs",
                label="Searching the documentation",
                description=(
                    "Searches the Manta documentation and returns numbered passages. "
                    "Use it for every question about how Manta works or how to do "
                    "something in it, e.g. 'How do I start a run?' or 'What is a playbook?'."
                ),
                arguments=_SearchDocsArguments,
                max_chars=12_000,
                failure_message="Docs search unavailable",
                handler=self._search_docs,
                # Public documentation, which shows example paths and dev defaults.
                redact=False,
                searches_docs=True,
            ),
            *self._pypsa_docs_tools(pypsa_docs_version),
            Tool(
                name="list_my_runs",
                label="Listing your runs",
                description=(
                    "Lists the runs the user has already started, newest first: ID, "
                    "name as the app shows it (the user's own name for the run, or else "
                    "scenario and short ID, e.g. 'Base case "
                    "(1a2b3c4d)'), project, playbook id and name, status, when it was "
                    "created and how many seconds it ran. Only for questions about the "
                    "user's own existing runs."
                ),
                arguments=_ListMyRunsArguments,
                max_chars=8_000,
                failure_message="Runs unavailable",
                handler=self._list_my_runs,
            ),
            Tool(
                name="get_run_status",
                label="Checking run status",
                description=(
                    "Gets one run's status, its name as the app shows it, its scenario, "
                    "its playbook's id and name, the inputs and settings it was started "
                    "with, its timings, the step it is at and the message of any failed step."
                ),
                arguments=RunArguments,
                max_chars=6_000,
                failure_message="Run status unavailable",
                handler=self._get_run_status,
            ),
            Tool(
                name="get_run_steps",
                label="Checking run steps",
                description=(
                    "Gets every step of one run in order: its block, status, timings "
                    "and, for a failed step, the error message."
                ),
                arguments=RunArguments,
                max_chars=8_000,
                failure_message="Run steps unavailable",
                handler=self._get_run_steps,
            ),
            Tool(
                name="get_run_logs",
                label="Checking run logs",
                description=(
                    "Gets the last lines of one run's log. With `step`, the log of that "
                    "step's block: what the solver printed, such as whether it found an "
                    "optimum and its objective. Without, the playbook's own log, which "
                    "says which steps ran."
                ),
                arguments=_RunLogsArguments,
                max_chars=16_000,
                failure_message="Logs unavailable",
                handler=self._get_run_logs,
            ),
            Tool(
                name="list_playbooks",
                label="Listing the playbooks",
                description=(
                    "Lists every playbook a run can execute: its name, what each of its "
                    "inputs means and what each of its steps runs. Use it to say which "
                    "playbooks exist or which one fits a question."
                ),
                arguments=_NoArguments,
                max_chars=8_000,
                failure_message="Playbooks unavailable",
                handler=self._list_playbooks,
            ),
            Tool(
                name="get_config_schema",
                label="Looking up playbook settings",
                description=(
                    "Describes what a run of a playbook can set: its inputs and its steps, "
                    "or with `step` the settings of that step."
                ),
                arguments=_ConfigSchemaArguments,
                max_chars=12_000,
                failure_message="Schema unavailable",
                handler=self._get_config_schema,
            ),
            Tool(
                name="list_my_projects",
                label="Listing your projects",
                description=(
                    "Lists the user's projects, newest first: ID, name, and the data records "
                    "of each with their scenarios, as names and as the labels the app shows. "
                    "Use it to find the project, data record or scenario the user means."
                ),
                arguments=_NoArguments,
                max_chars=6_000,
                failure_message="Projects unavailable",
                handler=self._list_my_projects,
            ),
            *(self._proposing_tools() if changes_enabled else []),
        ]
        self.tools = {tool.name: tool for tool in tools}

    def definitions(self) -> list[dict]:
        """Every tool as the chat-completions API wants it in `tools`."""
        return [
            {
                "type": "function",
                "function": {
                    "name": tool.name,
                    "description": tool.description,
                    "parameters": parameters(tool.arguments),
                },
            }
            for tool in self.tools.values()
        ]

    def label(self, name: str) -> str | None:
        """What to show the user while the tool runs. None for a name that is not a
        tool, which the model can make up."""
        tool = self.tools.get(name)
        return tool.label if tool is not None else None

    def run_tool(
        self,
        name: str,
        arguments_json: str,
        user: AuthenticatedUserResult,
        run_uuid: UUID | None,
        max_chars: int,
        citation_offset: int = 0,
        source_name: str | None = None,
    ) -> ToolResult:
        """Runs one tool as `user` and returns what the model may read.

        `max_chars` is what is left of the answer's budget for tool output; the
        tool's own cap applies as well. `citation_offset` is how many documentation
        passages this answer has numbered so far. `source_name` is the name of the personal
        token an outside assistant showed, None for the chat. Never raises: a tool that fails
        answers with its failure message.
        """
        tool = self.tools.get(name)
        if tool is None:
            return self._failed(name, f"Unknown tool. The tools are: {', '.join(self.tools)}.")
        max_chars = min(tool.max_chars, max_chars)
        if max_chars < _MIN_OUTPUT_CHARS:
            return self._failed(
                name, "No room is left for tool results in this answer. Answer with what you have."
            )
        try:
            arguments = tool.arguments.model_validate_json(arguments_json or "{}")
        except ValidationError as error:
            issues = "; ".join(
                f"{'.'.join(str(part) for part in issue['loc']) or 'arguments'}: {issue['msg']}"
                for issue in error.errors()
            )
            return self._failed(name, f"The arguments are not valid. {issues}"[:max_chars])

        try:
            output = tool.handler(
                _ToolCall(arguments, user, run_uuid, max_chars, citation_offset, source_name)
            )
        except _ToolFailedError as failure:
            return self._failed(name, str(failure))
        except Exception as error:
            # The error's own text can quote a config value or a path, so only its
            # type is logged.
            logger.warning("Tool %s failed with %s", name, type(error).__name__)
            return self._failed(name, tool.failure_message)

        payload = self.redaction_service.redact(output.payload) if tool.redact else output.payload
        text = _dump(payload)
        if len(text) > max_chars:
            text = text[: max_chars - len(_TRUNCATED)] + _TRUNCATED
        return ToolResult(
            name=name,
            ok=True,
            content=_quote(name, text),
            citations=output.citations,
            proposal=output.proposal,
        )

    def _failed(self, name: str, message: str) -> ToolResult:
        payload = self.redaction_service.redact({"error": message})
        return ToolResult(name=name, ok=False, content=_quote(name, _dump(payload)))

    def _run_uuid(self, call: _ToolCall) -> UUID:
        run_uuid = call.arguments.run_id or call.run_uuid
        if run_uuid is None:
            raise _ToolFailedError(
                "No run was given. Ask the user which run they mean, or call list_my_runs."
            )
        return run_uuid

    def _list_my_runs(self, call: _ToolCall) -> _ToolOutput:
        arguments = call.arguments
        result = self._list_user_runs(
            call.user, arguments.limit, [arguments.status] if arguments.status else None
        )
        if not result.items:
            # A bare empty list reads to a small model as "nothing came back".
            return _ToolOutput({"runs": [], "note": "The user has no runs that match."})
        playbook_names = self._playbook_names()
        return _ToolOutput(
            {
                "runs": [
                    {
                        "run_id": run.uuid,
                        "name": _run_name(run.name, run.scenario_label, run.uuid),
                        "project": run.project_name,
                        "playbook": run.playbook,
                        "playbook_name": playbook_names.get(run.playbook),
                        "status": run.status,
                        "created_at": run.created_at,
                        "seconds": _seconds(run.start_time, run.end_time),
                    }
                    for run in result.items
                ]
            }
        )

    def _get_run_status(self, call: _ToolCall) -> _ToolOutput:
        run_uuid = self._run_uuid(call)
        with _run_not_found():
            run = self._get_run(run_uuid, call.user)
            steps = self.run_service.get_run_steps(run_uuid, user=call.user).steps
        starts = [step.start_time for step in steps if step.start_time is not None]
        ends = [step.end_time for step in steps if step.end_time is not None]
        scenario = self._scenario_label(run)
        return _ToolOutput(
            {
                "run_id": run.uuid,
                "name": _run_name(run.name, scenario, run.uuid),
                "scenario": scenario,
                "playbook": run.playbook,
                "playbook_name": self._playbook_names().get(run.playbook),
                "inputs": run.inputs,
                "settings": run.settings,
                "status": run.status,
                "created_at": run.created_at,
                "first_step_started_at": min(starts, default=None),
                "last_step_ended_at": max(ends, default=None),
                "running_steps": [step.name for step in steps if step.status == "RUNNING"],
                "failed_steps": [
                    {"step": step.name, "status": step.status, "message": step.message}
                    for step in steps
                    if step.status in ("FAILED", "CRASHED")
                ],
            }
        )

    def _get_run_steps(self, call: _ToolCall) -> _ToolOutput:
        run_uuid = self._run_uuid(call)
        with _run_not_found():
            result = self.run_service.get_run_steps(run_uuid, user=call.user)
        return _ToolOutput(
            {
                "run_id": result.uuid,
                "run_status": result.run_status,
                # A step's output is a storage address, so it is left out.
                "steps": [
                    {
                        "step": step.name,
                        "block": step.block,
                        "status": step.status,
                        "cached": step.cached,
                        "cached_from": (
                            step.cached_from.model_dump() if step.cached_from is not None else None
                        ),
                        "started_at": step.start_time,
                        "ended_at": step.end_time,
                        "seconds": _seconds(step.start_time, step.end_time),
                        "message": step.message,
                    }
                    for step in result.steps
                ],
            }
        )

    def _get_run_logs(self, call: _ToolCall) -> _ToolOutput:
        run_uuid = self._run_uuid(call)
        step = call.arguments.step
        with _run_not_found():
            if step is not None:
                self._require_step(run_uuid, step, call.user)
            run_status, tail = self._log_tail(run_uuid, step, call.arguments.tail, call.user)
        # The end of a log says why a run stopped, so when the cap is hit it is the
        # oldest lines that go. Counted after redaction, which is what gets sent.
        lines: list[str] = []
        room = call.max_chars - _MIN_OUTPUT_CHARS
        for line in reversed(tail):
            room -= len(_dump(self.redaction_service.redact(line))) + 2
            if room < 0:
                break
            lines.append(line)
        lines.reverse()
        payload = {"run_id": run_uuid, "step": step, "run_status": run_status, "last_lines": lines}
        if step is not None and not lines:
            payload["note"] = "This step has written no log: it has not started or was skipped."
        return _ToolOutput(payload)

    def _require_step(self, run_uuid: UUID, step: str, user: AuthenticatedUserResult) -> None:
        """Fails with the steps the run has when `step` is not one of them, so the model
        can ask again with a name that exists."""
        names = [item.name for item in self.run_service.get_run_steps(run_uuid, user=user).steps]
        if step not in names:
            raise _ToolFailedError(f"Step not found. The steps are: {', '.join(names)}.")

    def _log_tail(
        self, run_uuid: UUID, step: str | None, tail: int, user: AuthenticatedUserResult
    ) -> tuple[str, list[str]]:
        """The run's status and the last `tail` lines of its log, or of the log of `step`.

        A log is read a page at a time from its start, so reaching its end takes every
        page: at most `_MAX_LOG_PAGES` of them, after which the lines are the last of
        what was read."""
        lines: deque[str] = deque(maxlen=tail)
        for page in range(_MAX_LOG_PAGES):
            result = self.run_service.get_run_logs(
                run_uuid, user=user, step=step, offset=page * RUN_LOG_PAGE_SIZE
            )
            lines.extend(result.logs)
            if len(result.logs) < RUN_LOG_PAGE_SIZE:
                break
        return result.run_status, list(lines)

    def _get_run(self, run_uuid: UUID, user: AuthenticatedUserResult) -> GetRunResult:
        """The run with its scenario, or without it when the project's
        stores cannot be read: a status that names no scenario is still an answer. A
        run that is missing or someone else's raises as `RunService.get_run` does."""
        try:
            return self.run_service.get_run(run_uuid, user=user, stores=self.stores)
        except HTTPException as error:
            if error.status_code in (403, 404):
                raise
            logger.warning("The tools could not place a run: HTTP %s", error.status_code)
        except Exception as error:
            logger.warning("The tools could not place a run: %s", type(error).__name__)
        return self.run_service.get_run(run_uuid, user=user)

    def _list_user_runs(
        self, user: AuthenticatedUserResult, limit: int, status_filters: list[str] | None
    ) -> ListUserRunsResult:
        """The user's runs with their scenarios, or without them when a
        project's stores cannot be read: a list that names no scenario is still an answer."""
        try:
            return self.run_service.list_user_runs(
                user=user, limit=limit, status_filters=status_filters, stores=self.stores
            )
        except Exception as error:
            logger.warning("The tools could not place the runs: %s", type(error).__name__)
        return self.run_service.list_user_runs(
            user=user, limit=limit, status_filters=status_filters
        )

    def _scenario_label(self, run: GetRunResult) -> str | None:
        """The label of the scenario the run started from, which is what the web app
        shows, or its name when the store file has no such reference. None for a run
        with no scenario."""
        if run.scenario is None:
            return None
        store = run.data_record.store_url.rstrip("/").rsplit("/", 1)[-1]
        file = self.stores.store_file(run.project_uuid, store)
        reference = file.references.get(run.scenario) if file is not None else None
        return reference.label if reference is not None else run.scenario

    def _playbook_names(self) -> dict[str, str]:
        """The name users see of each playbook, by id. A run of a playbook the library
        no longer has is not in it."""
        return {item.id: item.name for item in self.playbook_service.list_playbooks().items}

    def _list_playbooks(self, call: _ToolCall) -> _ToolOutput:
        ids = [item.id for item in self.playbook_service.list_playbooks().items]
        return _ToolOutput(
            {
                "playbooks": [
                    _playbook_overview(self.playbook_service.get_playbook(id_)) for id_ in ids
                ],
                "note": "Call get_config_schema for an input's options or a step's settings.",
            }
        )

    def _get_config_schema(self, call: _ToolCall) -> _ToolOutput:
        arguments = call.arguments
        try:
            playbook = self.playbook_service.get_playbook(arguments.playbook)
        except HTTPException as error:
            if error.status_code != 404:
                raise
            ids = ", ".join(
                f"{item.id} ({item.name})" for item in self.playbook_service.list_playbooks().items
            )
            raise _ToolFailedError(
                f"Playbook {arguments.playbook!r} not found. The playbook ids are: {ids}."
            ) from None

        if arguments.step is None:
            return _ToolOutput(
                {
                    "playbook": playbook.id,
                    "name": playbook.name,
                    "description": playbook.description,
                    "inputs": {
                        name: spec.model_dump(mode="json", exclude_none=True)
                        for name, spec in playbook.inputs.items()
                    },
                    "steps": [_step_overview(step, playbook) for step in playbook.doc.steps],
                    "note": "Call again with `step` for the settings of one step.",
                }
            )

        steps = {step.id: step for step in playbook.doc.steps}
        step = steps.get(arguments.step)
        if step is None:
            raise _ToolFailedError(f"Step not found. The steps are: {', '.join(steps)}.")
        if not isinstance(step, BlockStepDoc):
            raise _ToolFailedError(
                f"Step {step.id} runs the playbook {_playbook_name(step)}, not a block, "
                "so it has no settings of its own."
            )
        block = playbook.blocks[step.block]
        return _ToolOutput(
            {
                "playbook": playbook.id,
                "step": step.id,
                "block": step.block,
                "summary": block.summary,
                "with": step.with_,
                "settings_schema": block.config_schema,
            }
        )

    def _list_my_projects(self, call: _ToolCall) -> _ToolOutput:
        result = self.project_service.list_projects(
            limit=_MAX_LISTED_PROJECTS, offset=0, user=call.user
        )
        if not result.items:
            return _ToolOutput({"projects": [], "note": "The user has no projects."})
        projects = []
        room = _MAX_LISTED_RECORDS
        for project in result.items:
            records = self._data_records(project, room, call.user)
            room -= len(records or [])
            projects.append(
                {"project_id": project.uuid, "name": project.name, "data_records": records}
            )
        payload: dict = {"projects": projects}
        if result.total > len(projects) or room <= 0:
            payload["note"] = "The user has more than is listed here. Say so."
        return _ToolOutput(payload)

    def _data_records(
        self, project: ProjectResult, limit: int, user: AuthenticatedUserResult
    ) -> list[dict] | None:
        """The first `limit` data records of the project with their scenarios, or None when
        they cannot be read, so that one broken data record does not hide every project."""
        try:
            return [
                {
                    "store": store.name,
                    "label": store.label,
                    "scenarios": [
                        {"scenario": reference.name, "label": reference.label}
                        for reference in self.stores.list_revisions(
                            project.uuid, store.name, user
                        ).references
                        if reference.kind != RESULT_KIND
                    ],
                }
                for store in self.stores.list_stores(project.uuid, user).items[:limit]
            ]
        except Exception as error:
            logger.warning("The tools could not read data records: %s", type(error).__name__)
            return None

    def _proposing_tools(self) -> list[Tool]:
        elements = ", ".join(f"{id_} ({title})" for id_, title in DASHBOARD_ELEMENTS.items())
        return [
            Tool(
                name="propose_run",
                label="Preparing a run",
                description=(
                    "Proposes a new run of a playbook. It does not start the run: the user has "
                    "to accept it in Manta first. Use it only when the user asks for a run."
                ),
                arguments=_ProposeRunArguments,
                max_chars=4_000,
                failure_message="The run could not be proposed",
                handler=self._propose_run,
                proposes=True,
            ),
            Tool(
                name="propose_dashboard",
                label="Preparing a dashboard",
                description=(
                    "Proposes a new dashboard of a run's results. It does not create the "
                    "dashboard: the user has to accept it in Manta first. Use it only when the "
                    f"user asks for a dashboard. The elements are: {elements}."
                ),
                arguments=_ProposeDashboardArguments,
                max_chars=4_000,
                failure_message="The dashboard could not be proposed",
                handler=self._propose_dashboard,
                proposes=True,
            ),
        ]

    def _propose_run(self, call: _ToolCall) -> _ToolOutput:
        arguments = call.arguments
        with _proposal_refused():
            proposal = self.proposal_service.propose_run(
                arguments.project_id,
                playbook=arguments.playbook_id,
                store=arguments.store,
                scenario=arguments.scenario,
                inputs=arguments.inputs,
                settings=arguments.settings,
                user=call.user,
                source_name=call.source_name,
            )
        change = proposal.change
        return _proposed(
            proposal,
            f"Start a run of {change.playbook_name} from scenario {change.scenario} of "
            f"{change.store} in project {proposal.project_name}",
        )

    def _propose_dashboard(self, call: _ToolCall) -> _ToolOutput:
        arguments = call.arguments
        with _proposal_refused():
            proposal = self.proposal_service.propose_dashboard(
                arguments.project_id,
                name=arguments.name,
                tabs=[(tab.label, tab.elements) for tab in arguments.tabs],
                result=arguments.result,
                user=call.user,
                source_name=call.source_name,
            )
        return _proposed(
            proposal,
            f"Create the dashboard {proposal.change.name} in project {proposal.project_name}",
        )

    def _pypsa_docs_tools(self, version: str | None) -> list[Tool]:
        """The search of the PyPSA documentation, or no tool when the instance
        indexes no version of it."""
        if version is None:
            return []
        return [
            Tool(
                name="search_pypsa_docs",
                label="Searching the PyPSA documentation",
                description=(
                    f"Searches the documentation of PyPSA {version.removeprefix('v')}, the "
                    "modelling framework Manta's runs use, and returns numbered passages. "
                    "Use it to explain a PyPSA term that appears in a setting, a result or "
                    "a log: an attribute such as 'p_nom_opt' or 'marginal_cost', a "
                    "component such as 'Link' or 'StorageUnit', or a term of the "
                    "optimisation such as 'unit commitment'. Search for the term itself. "
                    "It knows nothing about Manta."
                ),
                arguments=_SearchDocsArguments,
                max_chars=12_000,
                failure_message="PyPSA docs search unavailable",
                handler=self._search_pypsa_docs,
                redact=False,
                searches_docs=True,
            )
        ]

    def _search_docs(self, call: _ToolCall) -> _ToolOutput:
        return self._search(call, MANTA_SOURCE, title_prefix="", name="documentation")

    def _search_pypsa_docs(self, call: _ToolCall) -> _ToolOutput:
        return self._search(call, PYPSA_SOURCE, title_prefix="PyPSA: ", name="PyPSA documentation")

    def _search(self, call: _ToolCall, source: str, title_prefix: str, name: str) -> _ToolOutput:
        """The passages of one source that match the query, each with its citation.
        `title_prefix` goes before the page title of every citation, so the user
        sees whose documentation a source is from."""
        arguments = call.arguments
        hits = self.doc_ingest_service.search(
            arguments.query, top_k=arguments.k or self.rag_top_k, source=source
        )
        passages: list[dict] = []
        citations: list[CitationResult] = []
        room = call.max_chars - _MIN_OUTPUT_CHARS
        # Vector search always returns its nearest chunks, however far away they
        # are, so an off-topic question still has hits. Those score too low.
        for hit in [hit for hit in hits if hit.score >= self.rag_min_score]:
            citation = self._citation(call.citation_offset + len(citations) + 1, hit, title_prefix)
            passage = {**citation.model_dump(), "content": hit.content}
            room -= len(_dump(passage)) + 2
            if room < 0:
                # A passage that does not fit is not sent, and so not cited either.
                # Only the best one is cut short instead, so there is an answer.
                kept_chars = len(hit.content) + room
                if passages or kept_chars <= 0:
                    break
                passage["content"] = hit.content[:kept_chars]
            passages.append(passage)
            citations.append(citation)
        if not passages:
            return _ToolOutput({"passages": [], "note": f"The {name} has nothing on this. Say so."})
        return _ToolOutput({"passages": passages}, citations)

    def _citation(self, index: int, hit: DocSearchHit, title_prefix: str) -> CitationResult:
        return CitationResult(
            index=index,
            # The page's own title is the outermost heading of every chunk on it.
            title=title_prefix + (hit.heading_path.split(" > ")[0] or hit.doc_path),
            heading_path=hit.heading_path,
            url=hit.url,
        )
