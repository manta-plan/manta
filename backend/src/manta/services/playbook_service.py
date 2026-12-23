# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Mapping

from fastapi import Depends
from playbook.blocks import Catalogue, RecordContents, Selection
from playbook.playbooks import (
    BlockStep,
    BlockStepDoc,
    PlannedBlock,
    PlannedGroup,
    Playbook,
    PlaybookDoc,
    PlaybookIssue,
    PlaybookIssueKind,
    PlaybookStep,
    PlaybookStepDoc,
    StepDoc,
    apply_settings,
    check_playbook,
    coordinate_dims,
    effective_inputs,
    expression_inputs,
    playbook_from_doc,
    walk_planned,
)
from playbook.playbooks.syntax import CoordinateInput, DictInput, InputSpec, ListInput

from manta.config.block_library_config import block_catalogue, block_playbooks
from manta.config.block_limit_config import solver_threads
from manta.services.errors import InvalidRequestError, NotFoundError, NotSupportedError
from manta.services.results.playbook_result import (
    GetPlaybookResult,
    ListPlaybooksResult,
    PlaybookBlockResult,
    PlaybookIssueResult,
    PlaybookStepSummaryResult,
    PlaybookSummaryResult,
    ValidatePlaybookConfigResult,
)

SOLVER_THREADS = ("optimize_config", "solver_options", "threads")
"""The path of the setting that tells the solver of a block how many threads to start."""

_UNPLANNED: frozenset[PlaybookIssueKind] = frozenset({"structure", "reference", "inputs"})
"""There is no plan of the run to show if there is an issue of one of these kinds."""


class InstanceConflictError(Exception):
    """Raised when a value that the instance fixes is also set in a playbook."""

    def __init__(self, conflicts: list[str]) -> None:
        listed = "\n".join(conflicts)
        super().__init__(
            "A playbook sets a value that this instance fixes for every run, so the backend "
            f"cannot serve it. Remove the value from the playbook, or lift the limit that "
            f"fixes it:\n{listed}"
        )


def _build_issue_result(issue: PlaybookIssue) -> PlaybookIssueResult:
    return PlaybookIssueResult(
        **issue.model_dump(exclude={"step_path"}), step_path="/".join(issue.step_path) or None
    )


def _build_step_summary_result(step: StepDoc) -> PlaybookStepSummaryResult:
    match step:
        case BlockStepDoc():
            return PlaybookStepSummaryResult(id=step.id, kind="block", block=step.block)
        case PlaybookStepDoc():
            return PlaybookStepSummaryResult(id=step.id, kind="playbook", block=None)


def _blocks_of(playbook: Playbook) -> dict[str, PlaybookBlockResult]:
    """Return each block that a step of `playbook` or of its nested playbooks runs, by name."""
    blocks = {}
    for step in playbook.steps:
        match step:
            case BlockStep():
                blocks[step.block.name] = PlaybookBlockResult(
                    summary=step.block.description.doc, config_schema=step.block.config_schema
                )
            case PlaybookStep():
                blocks.update(_blocks_of(step.playbook))
    return blocks


def _lacks_default(spec: InputSpec) -> bool:
    """Whether a run from the web app has no value for `spec`.

    The web app cannot enter a list or a dict, so a run takes the default. It picks a
    member for a coordinate input, but not for a coordinate entry of a dict.
    """
    if isinstance(spec, DictInput):
        return any(
            sub.required or (isinstance(sub, CoordinateInput | ListInput) and sub.default is None)
            for sub in spec.properties.values()
        )
    return isinstance(spec, ListInput) and spec.default is None


def _check_input(playbook_id: str, name: str, spec: InputSpec) -> None:
    if not _lacks_default(spec):
        return
    fix = (
        "Give each entry under `properties` a `default`"
        if isinstance(spec, DictInput)
        else "Give the input a `default`"
    )
    raise NotSupportedError(
        "playbook.input_unsupported",
        f"Playbook {playbook_id!r}, input {name!r}: the web app cannot enter a value "
        f"for a {spec.type} input. {fix}.",
    )


def _fixed_by_instance() -> dict[tuple[str, ...], object]:
    """Return the values that this instance fixes for every run, by setting path.

    Currently, only the number of solver threads is fixed (see `solver_threads`), and
    only if the block containers have a CPU limit (`MANTA_BLOCK_CPU_LIMIT`). Every core
    of the machine is still visible in a container under a CPU limit, so the solver
    would otherwise start more threads than can run at once.
    """
    threads = solver_threads()
    return {} if threads is None else {SOLVER_THREADS: threads}


def check_playbooks_fit_instance(
    playbooks: Mapping[str, PlaybookDoc], catalogue: Catalogue
) -> None:
    """Raise an error if a value that this instance fixes for every run is also set in a
    playbook.

    The backend calls this at startup, so it does not start with such a playbook.

    Raises:
        InstanceConflictError: With each `settings.instance_conflict` issue, and its
            playbook, step, and setting.
    """
    fixed = _fixed_by_instance()
    conflicts = []
    for playbook_id, doc in playbooks.items():
        _, issues = apply_settings(playbook_from_doc(doc, catalogue=catalogue), {}, fixed)
        conflicts.extend(f"  playbook {playbook_id!r}: {issue}" for issue in issues)
    if conflicts:
        raise InstanceConflictError(conflicts)


def _skipped_step_paths(playbook: Playbook, planned: PlannedGroup) -> list[str]:
    """Return the path of each step of `playbook` that is not in `planned`, in playbook order.

    `plan` leaves out a step whose `if` is false. A nested playbook step that runs is
    searched for the steps that it leaves out in turn. One that is left out is listed
    alone, without the steps inside it.
    """
    running = {step.path[-1]: step for step in planned.steps}
    skipped = []
    for step in playbook.steps:
        if step.id not in running:
            skipped.append("/".join((*planned.path, step.id)))
        elif isinstance(step, PlaybookStep):
            skipped.extend(_skipped_step_paths(step.playbook, running[step.id]))
    return skipped


def _resolved_select(planned: PlannedGroup) -> dict[str, Selection]:
    selections: dict[str, Selection] = {}
    for step in walk_planned(planned):
        parent = "/".join(step.path[:-1])
        selection = {**selections.get(parent, {}), **step.select}
        if selection:
            selections["/".join(step.path)] = selection
    return selections


def _resolved_settings(planned: PlannedGroup) -> dict[str, dict]:
    """Return the settings of each block step in `planned`, by step path (see `apply_settings`)."""
    return {
        "/".join(step.path): step.settings
        for step in walk_planned(planned)
        if isinstance(step, PlannedBlock)
    }


class PlaybookService:
    def __init__(
        self,
        playbooks: dict[str, PlaybookDoc] = Depends(block_playbooks),
        catalogue: Catalogue = Depends(block_catalogue),
    ) -> None:
        self.playbooks = playbooks
        self.catalogue = catalogue

    def list_playbooks(self) -> ListPlaybooksResult:
        items = [
            PlaybookSummaryResult(
                id=playbook_id,
                name=doc.name,
                description=doc.description,
                steps=list(map(_build_step_summary_result, doc.steps)),
            )
            for playbook_id, doc in self.playbooks.items()
        ]
        return ListPlaybooksResult(items=items, total=len(items))

    def get_playbook(self, playbook_id: str) -> GetPlaybookResult:
        playbook, _ = self._apply(playbook_id, {})
        return GetPlaybookResult(
            id=playbook_id,
            name=playbook.name,
            description=playbook.description,
            inputs=effective_inputs(playbook),
            doc=playbook.to_doc(),
            blocks=_blocks_of(playbook),
            expression_inputs=expression_inputs(playbook),
        )

    def coordinate_dims(self, playbook_id: str) -> frozenset[str]:
        """Return the dimensions whose labels a check of `playbook_id` compares with the record.

        Pass them to `DatarecordStoreService.record_contents`.
        """
        return coordinate_dims(self._get_library_playbook(playbook_id))

    def run_playbook(
        self,
        playbook_id: str,
        inputs: dict,
        settings: Mapping[str, dict],
        record: RecordContents,
    ) -> Playbook:
        """Return the playbook `playbook_id` with `settings` applied, as a run uses it.

        The blocks are known here only from the catalogue, so their settings are
        checked against its JSON schemas: wrong types, missing and unknown settings, and
        broken rules between settings are caught. The names and labels that the inputs,
        the selections and the settings refer to are checked against `record`. What a
        block checks in the data itself still fails when that block runs.

        Raises:
            InvalidRequestError: A 422 `run.has_issues` that lists every reason the
                playbook cannot run on `record` with `inputs` and `settings`.
        """
        playbook, _, issues = self._check(playbook_id, inputs, settings, record)
        if issues:
            raise InvalidRequestError(
                "run.has_issues",
                f"Playbook {playbook_id!r} cannot run with these inputs and settings. "
                f"Correct each input and setting that `issues` lists",
                list(map(_build_issue_result, issues)),
            )
        return playbook

    def _check(
        self,
        playbook_id: str,
        inputs: dict,
        settings: Mapping[str, dict],
        record: RecordContents,
    ) -> tuple[Playbook, PlannedGroup | None, list[PlaybookIssue]]:
        """Return the playbook that a run uses, its plan, and every reason that it cannot run.

        A setting that cannot be applied becomes an issue and is left out. The other
        checks then run on the playbook with the remaining settings, so that every issue
        is reported at once.
        """
        playbook, issues = self._apply(playbook_id, settings)
        planned, found = check_playbook(playbook, inputs, record)
        return playbook, planned, [*issues, *found]

    def _apply(
        self, playbook_id: str, settings: Mapping[str, dict]
    ) -> tuple[Playbook, list[PlaybookIssue]]:
        playbook = self._get_library_playbook(playbook_id)
        return apply_settings(playbook, settings, _fixed_by_instance())

    def validate_playbook_config(
        self,
        playbook_id: str,
        inputs: dict,
        settings: Mapping[str, dict],
        record: RecordContents,
    ) -> ValidatePlaybookConfigResult:
        """Check whether `playbook_id` can run on `record` with `inputs` and `settings`.

        A run goes through the same check (see `RunService.create_run`), but here the
        issues are returned rather than raised. An editor can therefore show each
        problem next to the form as the user edits.

        The plan has the inputs and the steps that are left out, and the selection and
        the settings of each remaining step, so an editor does not have to evaluate an
        `if` or a `with` itself. If an issue with the structure or a
        reference prevents the inputs from being checked, there is no plan. If there is
        an issue with an input value, the plan has only the inputs that are left out. An
        issue with a dimension or a setting leaves the plan complete.
        """
        playbook, planned, issues = self._check(playbook_id, inputs, settings, record)
        shown = None if {issue.kind for issue in issues} & _UNPLANNED else planned
        return ValidatePlaybookConfigResult(
            valid=not issues,
            issues=list(map(_build_issue_result, issues)),
            skipped_steps=None if shown is None else _skipped_step_paths(playbook, shown),
            skipped_inputs=None if planned is None else list(planned.skipped_inputs),
            resolved_select=None if shown is None else _resolved_select(shown),
            resolved_settings=None if shown is None else _resolved_settings(shown),
        )

    def _get_library_playbook(self, playbook_id: str) -> Playbook:
        doc = self.playbooks.get(playbook_id)
        if doc is None:
            listed = ", ".join(map(repr, self.playbooks))
            raise NotFoundError(
                "playbook.not_found",
                f"There is no playbook {playbook_id!r}. Use one of {listed}",
            )
        playbook = playbook_from_doc(doc, catalogue=self.catalogue)
        for name, spec in effective_inputs(playbook).items():
            _check_input(playbook_id, name, spec)
        return playbook
