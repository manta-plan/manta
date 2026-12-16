# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Mapping

from fastapi import Depends, HTTPException
from playbook.blocks import BlockSpec, Catalogue, Selection
from playbook.playbooks import (
    BlockStep,
    BlockStepDoc,
    PlannedBlock,
    PlannedGroup,
    Playbook,
    PlaybookHasIssuesError,
    PlaybookIssue,
    PlaybookStep,
    PlaybookStepDoc,
    StepDoc,
    apply_settings,
    effective_inputs,
    find_playbook_issues,
    plan,
    playbook_from_doc,
    walk_planned,
)
from playbook.playbooks.syntax import CoordinateInput, DictInput, InputSpec, ListInput

# TODO(post-MVP): a direct dependency on one concrete block library here is an
# MVP corner-cut, not the intended shape — see the TODO on these two
# dependencies in backend/pyproject.toml.
from playbook_library import library_catalogue
from playbook_library.playbooks import LibraryPlaybook, library_playbooks

from manta.config.block_limit_config import solver_threads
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


def _build_issue_result(issue: PlaybookIssue) -> PlaybookIssueResult:
    return PlaybookIssueResult(**issue.model_dump())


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
    raise HTTPException(
        status_code=501,
        detail=(
            f"Playbook {playbook_id!r}, input {name!r}: the web app cannot enter a value "
            f"for a {spec.type} input. {fix}."
        ),
    )


def _block_step_paths(playbook: Playbook, outer: tuple[str, ...] = ()) -> list[str]:
    """Return the path of each block step of `playbook` and of its nested playbooks.

    A path has the id of the step after the ids of the nested playbook steps that
    contain it, joined with `/`. The runner gives the block run of a step the same name.
    """
    paths = []
    for step in playbook.steps:
        match step:
            case BlockStep():
                paths.append("/".join((*outer, step.id)))
            case PlaybookStep():
                paths.extend(_block_step_paths(step.playbook, (*outer, step.id)))
    return paths


def _settings_by_step_id(playbook: Playbook, settings: Mapping[str, object]) -> dict:
    """Return `settings`, which are by step path, in the shape that `apply_settings` takes.

    Raises:
        PlaybookHasIssuesError: With one `config` issue for each key that is not the
            path of a block step.
    """
    paths = _block_step_paths(playbook)
    issues = [
        PlaybookIssue(
            kind="config",
            message=f"there is no block step with the path {key!r}. Use one of {paths}",
            setting_path=(key,),
        )
        for key in settings
        if key not in paths
    ]
    if issues:
        raise PlaybookHasIssuesError(issues)
    by_step_id: dict = {}
    for key, entry in settings.items():
        *outer, step_id = key.split("/")
        steps = by_step_id
        for nested in outer:
            steps = steps.setdefault(nested, {})
        steps[step_id] = entry
    return by_step_id


def _has_setting(block: BlockSpec, path: tuple[str, ...]) -> bool:
    """Whether the config schema of `block` has the setting at `path`."""
    schema = block.config_schema
    for name in path:
        schema = _referred(schema, block.config_schema).get("properties", {}).get(name)
        if schema is None:
            return False
    return True


def _referred(schema: Mapping, root: Mapping) -> Mapping:
    """Return the definition in `root` that `schema` refers to, or `schema` without a `$ref`."""
    ref = schema.get("$ref")
    return schema if ref is None else root["$defs"][ref.removeprefix("#/$defs/")]


def _under(path: tuple[str, ...], value: object) -> object:
    """Return `value` under `path`, as one nested mapping for each name of the path."""
    for name in reversed(path):
        value = {name: value}
    return value


def _solver_thread_settings(playbook: Playbook, threads: int) -> dict[str, object]:
    """Return `threads` as the solver thread count of each block step that has that setting,
    in `playbook` and in its nested playbooks, in the shape that `apply_settings` takes."""
    settings: dict[str, object] = {}
    for step in playbook.steps:
        match step:
            case BlockStep() if _has_setting(step.block, SOLVER_THREADS):
                settings[step.id] = _under(SOLVER_THREADS, threads)
            case PlaybookStep():
                nested = _solver_thread_settings(step.playbook, threads)
                if nested:
                    settings[step.id] = nested
    return settings


def _with_installation_settings(playbook: Playbook) -> Playbook:
    """Return `playbook` with the settings that this installation sets for every run.

    Under a CPU limit on the block containers (`MANTA_BLOCK_CPU_LIMIT`), these are the
    solver threads of each step that has that setting (see `solver_threads`). A container
    under a CPU limit still sees every core of the machine, so the solver would otherwise
    start more threads than can run at once. Without a limit the playbook is returned as
    it is.

    Raises:
        PlaybookHasIssuesError: If the playbook sets the solver threads of a step through
            an expression.
    """
    threads = solver_threads()
    if threads is None:
        return playbook
    return apply_settings(playbook, _solver_thread_settings(playbook, threads))


def _skipped_step_paths(playbook: Playbook, planned: PlannedGroup) -> list[list[str]]:
    """Return the path of each step of `playbook` that is not in `planned`, in playbook order.

    `plan` leaves out a step whose `if` is false. A nested playbook step that runs is
    searched for the steps that it leaves out in turn. One that is left out is listed
    alone, without the steps inside it.
    """
    running = {step.path[-1]: step for step in planned.steps}
    skipped = []
    for step in playbook.steps:
        if step.id not in running:
            skipped.append([*planned.path, step.id])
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
    """Return the settings of each block step in `planned`, by the path of the step.

    A path is as `_block_step_paths` writes it.
    """
    return {
        "/".join(step.path): step.settings
        for step in walk_planned(planned)
        if isinstance(step, PlannedBlock)
    }


class PlaybookService:
    def __init__(
        self,
        playbooks: dict[str, LibraryPlaybook] = Depends(library_playbooks),
        catalogue: Catalogue = Depends(library_catalogue),
    ) -> None:
        self.playbooks = playbooks
        self.catalogue = catalogue

    def list_playbooks(self) -> ListPlaybooksResult:
        items = [
            PlaybookSummaryResult(
                id=playbook_id,
                name=playbook.doc.name,
                description=playbook.doc.description,
                steps=list(map(_build_step_summary_result, playbook.doc.steps)),
            )
            for playbook_id, playbook in self.playbooks.items()
        ]
        return ListPlaybooksResult(items=items, total=len(items))

    def get_playbook(self, playbook_id: str) -> GetPlaybookResult:
        library_playbook, written = self._get_library_playbook(playbook_id)
        playbook = _with_installation_settings(written)
        return GetPlaybookResult(
            id=playbook_id,
            name=playbook.name,
            description=playbook.description,
            inputs=effective_inputs(playbook),
            default_settings=library_playbook.default_settings,
            doc=playbook.to_doc(),
            blocks=_blocks_of(playbook),
        )

    def run_playbook(self, playbook_id: str, settings: Mapping[str, object]) -> Playbook:
        """Return the playbook a run of `playbook_id` with `settings` uses.

        `settings` has the settings of a step under its path (see `_block_step_paths`).
        The default settings of the library playbook are merged into the `with` of each
        step first, and then the settings of the run, with `apply_settings`. So a run
        can replace a default. The settings of this installation are merged last (see
        `_with_installation_settings`), so a run cannot replace those.

        Raises:
            PlaybookHasIssuesError: If a setting cannot be applied.
        """
        library_playbook, playbook = self._get_library_playbook(playbook_id)
        with_defaults = apply_settings(playbook, library_playbook.default_settings)
        of_the_run = apply_settings(with_defaults, _settings_by_step_id(playbook, settings))
        return _with_installation_settings(of_the_run)

    def find_config_issues(
        self, playbook_id: str, inputs: dict, settings: Mapping[str, object]
    ) -> list[PlaybookIssueResult]:
        """Every reason `playbook_id` cannot run with exactly `inputs` and `settings`.

        The blocks are known here only from the catalogue, so their settings are
        checked against its JSON schemas: wrong types, missing and unknown settings are
        caught, but a rule a block only expresses in code is not, and still fails when
        that block runs.
        """
        try:
            playbook = self.run_playbook(playbook_id, settings)
        except PlaybookHasIssuesError as exc:
            return list(map(_build_issue_result, exc.issues))
        return list(map(_build_issue_result, find_playbook_issues(playbook, inputs)))

    def raise_for_config_issues(
        self, playbook_id: str, inputs: dict, settings: Mapping[str, object]
    ) -> None:
        """Refuse with a 422, listing every issue, if `playbook_id` cannot run with
        `inputs` and `settings`."""
        issues = self.find_config_issues(playbook_id, inputs, settings)
        if issues:
            raise HTTPException(
                status_code=422,
                detail={
                    "message": (
                        f"Playbook {playbook_id!r} cannot run with these inputs and settings"
                    ),
                    "issues": [issue.model_dump(mode="json") for issue in issues],
                },
            )

    def validate_playbook_config(
        self, playbook_id: str, inputs: dict, settings: Mapping[str, object]
    ) -> ValidatePlaybookConfigResult:
        """Whether `playbook_id` can run with `inputs` and `settings`, and every reason
        it cannot.

        The same check a run is refused by (see RunService.create_run), answered as
        data rather than an error, so an editor can show problems next to the form as
        the user edits.

        Without issues, the answer also has the plan of the run: the steps that the
        inputs leave out, and the settings that each remaining block step receives. An
        editor reads these instead of evaluating the `if` and `with` of a step itself.
        """
        issues = self.find_config_issues(playbook_id, inputs, settings)
        if issues:
            return ValidatePlaybookConfigResult(
                valid=False,
                issues=issues,
                skipped_steps=None,
                resolved_select=None,
                resolved_settings=None,
            )
        playbook = self.run_playbook(playbook_id, settings)
        planned = plan(playbook, inputs)
        return ValidatePlaybookConfigResult(
            valid=True,
            issues=[],
            skipped_steps=_skipped_step_paths(playbook, planned),
            resolved_select=_resolved_select(planned),
            resolved_settings=_resolved_settings(planned),
        )

    def _get_library_playbook(self, playbook_id: str) -> tuple[LibraryPlaybook, Playbook]:
        library_playbook = self.playbooks.get(playbook_id)
        if library_playbook is None:
            raise HTTPException(status_code=404, detail=f"Playbook {playbook_id!r} not found")
        playbook = playbook_from_doc(library_playbook.doc, catalogue=self.catalogue)
        for name, spec in effective_inputs(playbook).items():
            _check_input(playbook_id, name, spec)
        return library_playbook, playbook
