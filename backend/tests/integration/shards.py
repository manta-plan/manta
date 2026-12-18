# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Splits the integration suite into shards that CI runs side by side, each on a stack of
its own, so that no test has to be assigned to one.

A shard is a set of whole test files, so a file's module-scoped fixtures run in one shard
only. The files are dealt out by how long each took, as `module_durations.json` records:
the longest first, each to the shard with the least time so far. A file the record does
not know counts as the average of those it does, so a new file needs nothing; rewriting
the record only keeps the shards even.

- `MANTA_TEST_SHARD=<k>/<n>` runs the files of shard k of n.
- `MANTA_STORE_MODULE_DURATIONS=true` writes into the record how long each file that ran
  took, without the stack's start and stop, which every shard pays alike. Run it as
  `pytest tests/integration`: under xdist, only a run that names this folder loads its
  conftest.py in the process that writes the record.
"""

import json
import os
import time
from pathlib import Path

import pytest

DURATIONS_FILE = Path(__file__).with_name("module_durations.json")

SHARED_FIXTURES = frozenset({"docker_services", "app_server"})
"""The session fixtures every shard sets up, however its files are chosen: their time is
no file's own."""

_SHARED_SECONDS = "shared_fixture_seconds"


def requested_shard() -> tuple[int, int] | None:
    """The shard `MANTA_TEST_SHARD` asks for, as (k, n), or None for the whole suite."""
    value = os.environ.get("MANTA_TEST_SHARD", "")
    if not value:
        return None
    index, _, count = value.partition("/")
    shard = (int(index), int(count))
    if not 1 <= shard[0] <= shard[1]:
        raise pytest.UsageError(f"MANTA_TEST_SHARD={value!r} is not <k>/<n> with 1 <= k <= n")
    return shard


def assign(modules: list[str], durations: dict[str, float], count: int) -> list[list[str]]:
    """Deals `modules` out to `count` shards by their `durations`, the longest first, each
    to the shard with the least time so far. The same input always gives the same shards,
    which xdist needs: each of its workers collects on its own."""
    known = [durations[module] for module in modules if module in durations]
    default = sum(known) / len(known) if known else 1.0
    shards: list[list[str]] = [[] for _ in range(count)]
    totals = [0.0] * count
    for module in sorted(modules, key=lambda module: (-durations.get(module, default), module)):
        lightest = totals.index(min(totals))
        shards[lightest].append(module)
        totals[lightest] += durations.get(module, default)
    return shards


def module_of(item: pytest.Item) -> str | None:
    """The test file of `item`, relative to this folder, as the record names it, or None
    for a test outside this folder, which no shard splits."""
    here = Path(__file__).parent
    return item.path.relative_to(here).as_posix() if item.path.is_relative_to(here) else None


def keep_shard(config: pytest.Config, items: list[pytest.Item]) -> None:
    """Deselects every integration test outside the shard that MANTA_TEST_SHARD asks for,
    and keeps every other test."""
    shard = requested_shard()
    if shard is None:
        return
    index, count = shard
    durations = json.loads(DURATIONS_FILE.read_text()) if DURATIONS_FILE.exists() else {}
    modules = sorted({module for item in items if (module := module_of(item)) is not None})
    kept = set(assign(modules, durations, count)[index - 1])

    def dropped(item: pytest.Item) -> bool:
        module = module_of(item)
        return module is not None and module not in kept

    deselected = [item for item in items if dropped(item)]
    if deselected:
        config.hook.pytest_deselected(items=deselected)
        items[:] = [item for item in items if not dropped(item)]


def storing_durations() -> bool:
    """Whether MANTA_STORE_MODULE_DURATIONS asks for the record to be written."""
    return os.environ.get("MANTA_STORE_MODULE_DURATIONS", "false").lower() == "true"


class SharedTimeNoter:
    """Notes on each test the time its report includes but that is no file's own: the
    set-up of SHARED_FIXTURES, and the stack's stop after the last test. Registered where
    the tests run, as the reports carry the notes to where they are added up."""

    def __init__(self) -> None:
        self.shared = 0.0

    @pytest.hookimpl(wrapper=True)
    def pytest_fixture_setup(self, fixturedef: pytest.FixtureDef, request: pytest.FixtureRequest):
        start = time.monotonic()
        try:
            return (yield)
        finally:
            if fixturedef.argname in SHARED_FIXTURES:
                self.shared += time.monotonic() - start

    @pytest.hookimpl(wrapper=True)
    def pytest_runtest_setup(self, item: pytest.Item):
        self.shared = 0.0
        try:
            return (yield)
        finally:
            item.user_properties.append((_SHARED_SECONDS, self.shared))

    @pytest.hookimpl(wrapper=True)
    def pytest_runtest_teardown(self, item: pytest.Item, nextitem: pytest.Item | None):
        start = time.monotonic()
        try:
            return (yield)
        finally:
            if nextitem is None:
                item.user_properties.append((_SHARED_SECONDS, time.monotonic() - start))


class ModuleDurations:
    """Adds up how long each file's tests took, less the time noted as shared, and merges
    it into the record at the end. Registered where every report arrives: the xdist
    controller, or the only process without xdist."""

    def __init__(self) -> None:
        self.seconds: dict[str, float] = {}
        self.subtracted: dict[str, float] = {}

    @pytest.hookimpl
    def pytest_runtest_logreport(self, report: pytest.TestReport) -> None:
        path = Path(report.nodeid.split("::", 1)[0])
        if not path.is_relative_to("tests/integration"):
            return
        module = path.relative_to("tests/integration").as_posix()
        shared = sum(value for key, value in report.user_properties if key == _SHARED_SECONDS)
        new = shared - self.subtracted.get(report.nodeid, 0.0)
        self.subtracted[report.nodeid] = shared
        self.seconds[module] = self.seconds.get(module, 0.0) + report.duration - new

    @pytest.hookimpl
    def pytest_sessionfinish(self) -> None:
        record = json.loads(DURATIONS_FILE.read_text()) if DURATIONS_FILE.exists() else {}
        record.update({module: round(max(s, 0.0), 1) for module, s in self.seconds.items()})
        DURATIONS_FILE.write_text(json.dumps(dict(sorted(record.items())), indent=2) + "\n")


def register(config: pytest.Config) -> None:
    """Registers what writes the record, if MANTA_STORE_MODULE_DURATIONS asks for it."""
    if not storing_durations():
        return
    config.pluginmanager.register(SharedTimeNoter(), "manta-shared-time-noter")
    if not hasattr(config, "workerinput"):
        config.pluginmanager.register(ModuleDurations(), "manta-module-durations")
