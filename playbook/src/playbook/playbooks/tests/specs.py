# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The fixture playbooks, a loader that finds them by name, and documents built in a test."""

from pathlib import Path

import yaml

from playbook.blocks import Catalogue, describe_block
from playbook.blocks.tests.fakes import FakeOtherEnv
from playbook.playbooks.syntax import PlaybookDoc
from playbook.playbooks.yaml_io import LoadedPlaybook, PlaybookLoadError

FIXTURES = Path(__file__).parent / "fixtures"
SPEC_PLAYBOOKS = ["capacity_expansion", "expand_and_dispatch"]
SPEC_REQUIRED_INPUTS = {
    "capacity_expansion": {},
    "expand_and_dispatch": {"dispatch_resolution": "1w"},
}
"""A value for each required input of each fixture playbook."""


def spec_raw(name: str) -> dict:
    return yaml.safe_load((FIXTURES / f"{name}.yaml").read_text())


def spec_doc(name: str) -> PlaybookDoc:
    return PlaybookDoc.model_validate(spec_raw(name))


class InMemoryPlaybookLoader:
    """A loader that reads from a dict of documents, not from a file."""

    def __init__(self, docs: dict[str, PlaybookDoc]) -> None:
        self._docs = docs

    def load(self, locator: str) -> LoadedPlaybook:
        if locator not in self._docs:
            raise PlaybookLoadError(f"no playbook stored under {locator!r}")
        return LoadedPlaybook(key=locator, doc=self._docs[locator], loader=self)


SPEC_LOADER = InMemoryPlaybookLoader({name: spec_doc(name) for name in SPEC_PLAYBOOKS})
"""A loader that finds a fixture playbook by its name, as `expand_and_dispatch` requires."""

STRING = {"type": "string", "default": "a"}
RELOCATED = Catalogue(
    blocks={
        "relocated": describe_block(FakeOtherEnv).description.model_copy(
            update={"name": "relocated", "manifest": "other/pixi.toml"}
        )
    }
)
"""A block that defines the environment of `fake_other_env` differently."""


def steps(*listed: dict, **inputs: dict) -> dict:
    return {"name": "p", "inputs": inputs, "steps": list(listed)}


def with_period(doc: dict) -> dict:
    return {**doc, "initial_data": {"dims": ["period"]}}


def block(step_id: str, name: str = "fake_passthrough", **extra: object) -> dict:
    return {"id": step_id, "block": name, **extra}
