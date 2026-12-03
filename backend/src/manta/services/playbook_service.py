# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from fastapi import Depends, HTTPException
from playbook.blocks import Catalogue
from playbook.playbooks import (
    BlockStep,
    BlockStepDoc,
    Planned,
    PlannedBlock,
    PlannedGroup,
    Playbook,
    PlaybookDoc,
    PlaybookHasIssuesError,
    PlaybookIssue,
    PlaybookStep,
    PlaybookStepDoc,
    Step,
    StepDoc,
    apply_settings,
    effective_inputs,
    find_playbook_issues,
    plan,
    playbook_from_doc,
    resolve_inputs,
)

# TODO(post-MVP): a direct dependency on one concrete block library here is an
# MVP corner-cut, not the intended shape — see the TODO on these two
# dependencies in backend/pyproject.toml.
from playbook_library import library_catalogue
from playbook_library.playbooks import LibraryPlaybook, library_playbooks

from manta.services.results.playbook_result import (
    GetPlaybookResult,
    ListPlaybooksResult,
    PlaybookBlockResult,
    PlaybookIssueResult,
    PlaybookStepSummaryResult,
    PlaybookSummaryResult,
    ValidatePlaybookConfigResult,
)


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


def run_inputs(config: dict) -> object:
    """Return the inputs of a run with `config` (see `PlaybookService.run_playbook`)."""
    return config.get("inputs", {})


def config_of_run(playbook: Playbook, inputs: dict) -> dict:
    """Return the config a run started with, from its playbook and the inputs of its dispatch.

    The config has the inputs with their defaults filled in, and the settings of each
    step under its id. A step that ran has every expression in its settings evaluated.
    A step that did not run has its `with` as written. A nested playbook step has the
    settings of its own steps, by their ids.

    Raises:
        PlaybookHasIssuesError: If `inputs` do not fit `playbook`.
    """
    resolved = resolve_inputs(effective_inputs(playbook), inputs)
    return {"inputs": resolved, **_settings_of(playbook.steps, plan(playbook, inputs).steps)}


def _settings_of(steps: list[Step], planned: tuple[Planned, ...]) -> dict:
    ran = {step.path[-1]: step for step in planned}
    return {step.id: _step_settings(step, ran.get(step.id)) for step in steps}


def _step_settings(step: Step, planned: Planned | None) -> dict:
    if isinstance(step, PlaybookStep):
        inner = planned.steps if isinstance(planned, PlannedGroup) else ()
        return _settings_of(step.playbook.steps, inner)
    return planned.settings if isinstance(planned, PlannedBlock) else step.with_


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
                name=name,
                steps=list(map(_build_step_summary_result, playbook.doc.steps)),
            )
            for name, playbook in self.playbooks.items()
        ]
        return ListPlaybooksResult(items=items, total=len(items))

    def get_playbook(self, playbook_name: str) -> GetPlaybookResult:
        library_playbook = self._get_library_playbook(playbook_name)
        playbook = playbook_from_doc(library_playbook.doc, catalogue=self.catalogue)
        return GetPlaybookResult(
            name=playbook_name,
            inputs=effective_inputs(playbook),
            default_settings=library_playbook.default_settings,
            doc=playbook.to_doc(),
            blocks=_blocks_of(playbook),
        )

    def default_config(self, playbook_name: str) -> dict:
        """Return the config of a run that is created without one.

        The config has the default of each input that is not required under `inputs`,
        and the default settings of each step under its id.
        """
        doc = self._get_doc(playbook_name)
        inputs = effective_inputs(playbook_from_doc(doc, catalogue=self.catalogue))
        defaults = {name: spec.default for name, spec in inputs.items() if not spec.required}
        settings = self.playbooks[playbook_name].default_settings
        return {"inputs": defaults, **{step.id: settings.get(step.id, {}) for step in doc.steps}}

    def run_playbook(self, playbook_name: str, config: dict) -> Playbook:
        """Return the playbook a run of `playbook_name` with `config` uses.

        Every key of `config` but `inputs` gives the settings of a step, applied to the
        playbook with `apply_settings`.

        Raises:
            PlaybookHasIssuesError: If a setting cannot be applied.
        """
        doc = self._get_doc(playbook_name)
        settings = {key: value for key, value in config.items() if key != "inputs"}
        return apply_settings(playbook_from_doc(doc, catalogue=self.catalogue), settings)

    def find_config_issues(self, playbook_name: str, config: dict) -> list[PlaybookIssueResult]:
        """Every reason `playbook_name` cannot run with exactly `config`.

        The blocks are known here only from the catalogue, so their settings are
        checked against its JSON schemas: wrong types, missing and unknown settings are
        caught, but a rule a block only expresses in code is not, and still fails when
        that block runs.
        """
        inputs = run_inputs(config)
        if not isinstance(inputs, dict):
            message = (
                f"the inputs are a mapping of input name to value, not {inputs!r}. "
                "Write them as a mapping"
            )
            return [
                PlaybookIssueResult(
                    kind="inputs", message=message, step_path=[], input_path=[], setting_path=None
                )
            ]
        try:
            playbook = self.run_playbook(playbook_name, config)
        except PlaybookHasIssuesError as exc:
            return list(map(_build_issue_result, exc.issues))
        return list(map(_build_issue_result, find_playbook_issues(playbook, inputs)))

    def raise_for_config_issues(self, playbook_name: str, config: dict) -> None:
        """Refuse with a 422, listing every issue, if `playbook_name` cannot run with
        `config`."""
        issues = self.find_config_issues(playbook_name, config)
        if issues:
            raise HTTPException(
                status_code=422,
                detail={
                    "message": f"Playbook {playbook_name!r} cannot run with this config",
                    "issues": [issue.model_dump(mode="json") for issue in issues],
                },
            )

    def validate_playbook_config(
        self, playbook_name: str, config: dict | None
    ) -> ValidatePlaybookConfigResult:
        """Whether `playbook_name` can run with `config`, and every reason it cannot.

        The same check a run is refused by (see RunService.create_run), answered as
        data rather than an error, so an editor can show problems next to the form as
        the user edits. A missing config means the playbook's default, as for a run.
        """
        run_config = config if config is not None else self.default_config(playbook_name)
        issues = self.find_config_issues(playbook_name, run_config)
        return ValidatePlaybookConfigResult(valid=not issues, issues=issues)

    def _get_library_playbook(self, playbook_name: str) -> LibraryPlaybook:
        playbook = self.playbooks.get(playbook_name)
        if playbook is None:
            raise HTTPException(status_code=404, detail=f"Playbook {playbook_name!r} not found")
        return playbook

    def _get_doc(self, playbook_name: str) -> PlaybookDoc:
        """Return the document of `playbook_name`, for a run that takes one config.

        Raises:
            HTTPException: With a 501 if a step has the id `inputs`, which is the key
                of the input values in a config.
        """
        doc = self._get_library_playbook(playbook_name).doc
        if any(step.id == "inputs" for step in doc.steps):
            raise HTTPException(
                status_code=501,
                detail=(
                    f"Playbook {playbook_name!r} has a step called 'inputs', which the web "
                    "app cannot tell apart from the inputs of a run. Rename the step."
                ),
            )
        return doc
