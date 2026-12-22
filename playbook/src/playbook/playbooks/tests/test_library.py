# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
from collections.abc import Callable, Iterator

import pytest

from playbook.blocks import BlockRegistrationError, known_catalogue
from playbook.playbooks import PlaybookLoadError, known_playbooks, library_playbooks


def _catalogue(env: str) -> str:
    block = f"{env}_block"
    return json.dumps(
        {
            "blocks": {block: {"name": block, "env": env, "module": f"{env}:Block"}},
            "environments": {env: {"name": env}},
        }
    )


def _playbook(name: str, block: str) -> str:
    return f"name: {name}\nsteps:\n  - id: run\n    block: {block}\n"


_LIBRARIES = {
    "alpha": {
        "catalogue.json": _catalogue("alpha"),
        "playbooks/alpha.yaml": _playbook("alpha-run", "alpha_block"),
    },
    "beta": {
        "catalogue.json": _catalogue("beta"),
        "playbooks/beta.yaml": _playbook("beta-run", "beta_block"),
    },
    "bare": {"catalogue.json": _catalogue("bare")},
    "twin": {"playbooks/alpha.yaml": _playbook("twin-run", "alpha_block")},
    "broken": {"playbooks/broken.yaml": "name: broken-run\nsteps: [\n"},
    "hostile": {
        "__init__.py": "raise RuntimeError('pblib_hostile ran its code')\n",
        "catalogue.json": _catalogue("hostile"),
        "playbooks/hostile.yaml": _playbook("hostile-run", "hostile_block"),
    },
    "nested": {
        "__init__.py": "raise RuntimeError('pblib_nested ran its code')\n",
        "blocks/catalogue.json": _catalogue("nested"),
        "blocks/playbooks/nested.yaml": _playbook("nested-run", "nested_block"),
    },
}


@pytest.fixture(scope="module", autouse=True)
def _installed_libraries(tmp_path_factory: pytest.TempPathFactory) -> Iterator[None]:
    root = tmp_path_factory.mktemp("libraries")
    for library, files in _LIBRARIES.items():
        for name, text in {"__init__.py": "", **files}.items():
            path = root / f"pblib_{library}" / name
            path.parent.mkdir(parents=True, exist_ok=True)
            (path.parent / "__init__.py").touch()
            path.write_text(text)
    with pytest.MonkeyPatch.context() as monkeypatch:
        monkeypatch.syspath_prepend(root)
        yield


def _libraries(*names: str) -> list[str]:
    return [f"pblib_{name}" for name in names]


def test_the_catalogues_of_every_block_library_are_merged() -> None:
    catalogue = known_catalogue(_libraries("alpha", "beta", "bare"))
    assert set(catalogue.blocks) == {"alpha_block", "beta_block", "bare_block"}
    assert set(catalogue.environments) == {"alpha", "beta", "bare"}


def test_a_block_library_without_a_catalogue_is_refused() -> None:
    with pytest.raises(BlockRegistrationError, match=r"twin'? has no catalogue\.json"):
        known_catalogue(_libraries("alpha", "twin"))


def test_the_playbooks_of_every_block_library_are_merged() -> None:
    playbooks = known_playbooks(_libraries("alpha", "beta", "bare"))
    assert list(playbooks) == ["alpha", "beta"]


def test_a_library_without_playbooks_ships_none() -> None:
    assert library_playbooks("pblib_bare") == {}


def test_two_block_libraries_cannot_ship_one_playbook_id() -> None:
    with pytest.raises(PlaybookLoadError, match="alpha"):
        known_playbooks(_libraries("alpha", "twin"))


def test_a_library_document_that_is_not_yaml_is_refused() -> None:
    with pytest.raises(PlaybookLoadError, match="broken.yaml is not valid YAML"):
        library_playbooks("pblib_broken")


@pytest.mark.parametrize(
    ("library", "env"), [("hostile", "hostile"), ("nested.blocks", "nested")], ids=["top", "dotted"]
)
def test_a_library_is_read_without_running_its_code(library: str, env: str) -> None:
    assert set(known_catalogue(_libraries(library)).blocks) == {f"{env}_block"}
    assert list(known_playbooks(_libraries(library))) == [env]


@pytest.mark.parametrize("read", [known_catalogue, known_playbooks])
def test_a_library_that_is_not_installed_is_refused(read: Callable[[list[str]], object]) -> None:
    with pytest.raises(BlockRegistrationError, match="'pblib_absent' is not an installed package"):
        read(_libraries("absent"))
