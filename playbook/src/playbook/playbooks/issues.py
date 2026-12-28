# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The issue that reports one problem with a playbook, and the error that lists every issue."""

from typing import Literal, cast, get_args

from pydantic import BaseModel, ConfigDict, computed_field

PlaybookIssueKind = Literal["structure", "reference", "inputs", "dims", "settings", "environment"]
"""The kind of problem that an issue reports:

- `structure`: two steps have the same id, an inherited input has a name that is
  taken or an `if` that reads an input the step sets, a step that runs reads an input
  whose `if` is false, or a playbook contains itself
- `reference`: an expression reads an input that does not exist, or a step sets an
  input that its nested playbook does not declare
- `inputs`: an input value is unknown, missing, null where it cannot be, of the wrong
  type, or not an option, or an expression cannot be evaluated with the input values
- `dims`: a step requires a dimension that the data does not have when the step runs, or
  a step or an input names a label that its dimension does not have
- `settings`: a setting does not fit what its block accepts, or a setting a run gives
  cannot be applied
- `environment`: two blocks describe the same environment differently
"""

PlaybookIssueCode = Literal[
    "structure.duplicate_step_id",
    "structure.circular_nesting",
    "structure.inherited_input_taken",
    "structure.inherited_input_if",
    "structure.skipped_input_read",
    "reference.whole_inputs",
    "reference.unknown_input",
    "reference.unknown_entry",
    "reference.nested_input_unknown",
    "inputs.unknown",
    "inputs.required",
    "inputs.null",
    "inputs.not_a_dict",
    "inputs.invalid_value",
    "inputs.if_unevaluatable",
    "inputs.unevaluatable",
    "dims.coordinate_dim_mismatch",
    "dims.dim_missing",
    "dims.dim_selected_away",
    "dims.dim_excluded",
    "dims.member_conflict",
    "dims.not_selectable",
    "dims.member_missing",
    "dims.member_type",
    "dims.multi_dimension",
    "settings.required",
    "settings.unknown_key",
    "settings.invalid",
    "settings.unknown_step",
    "settings.set_by_expression",
    "settings.written_out",
    "settings.expression_given",
    "settings.fixed_by_instance",
    "settings.instance_conflict",
    "environment.conflict",
]
"""The cause of an issue, which stays the same when the text of its message changes.

The part before the dot is the kind of the issue.
"""

PLAYBOOK_ISSUE_CODES: tuple[PlaybookIssueCode, ...] = get_args(PlaybookIssueCode)

SettingPath = tuple[str | int, ...]
"""The position of a value in the settings of a block: keys, and indexes into lists."""

SettingProblem = tuple[SettingPath, PlaybookIssueCode, str]
"""The position of a setting that a step cannot use, and the code and message of its issue."""


class PlaybookIssue(BaseModel):
    """One problem with a playbook, or with the input values of a run."""

    model_config = ConfigDict(frozen=True)

    code: PlaybookIssueCode
    message: str

    step_path: tuple[str, ...] = ()
    """The step with the problem, as ids from the outermost playbook inwards, e.g.
    `("regional", "dispatch")` for a step of the playbook nested as `regional`. Empty
    for a problem with the playbook as a whole."""

    input_path: tuple[str, ...] | None = None
    """The input with the problem, e.g. `("expansion_mode",)`."""

    setting_path: SettingPath | None = None
    """The setting of the step with the problem, e.g. `("optimize_config", "horizon")`."""

    @computed_field
    @property
    def kind(self) -> PlaybookIssueKind:
        return cast(PlaybookIssueKind, self.code.partition(".")[0])

    def __str__(self) -> str:
        where = f"step {'/'.join(self.step_path)!r}" if self.step_path else "playbook"
        if self.input_path is not None:
            where += f", input {'.'.join(self.input_path)!r}"
        if self.setting_path:
            where += f", setting {'.'.join(str(part) for part in self.setting_path)!r}"
        return f"[{self.code}] {where}: {self.message}"


class PlaybookHasIssuesError(Exception):
    """Raised when a playbook cannot run as written, carrying every issue found."""

    def __init__(self, issues: list[PlaybookIssue]) -> None:
        self.issues = issues
        listed = "\n".join(f"  {issue}" for issue in issues)
        super().__init__(f"{len(issues)} issue(s) found:\n{listed}")
