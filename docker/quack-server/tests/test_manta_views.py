# SPDX-FileCopyrightText: 2026 Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The record catalogue and the `manta` views against the sample store
BEL-pre-aggregated-incl-patches-incl-results (the inputs, a patch,
and three runs solved for each), in `data/records` (the
server's local root; see the README). The store opens as the server opens it:
on demand, after the lockdown. Counts and changes as its README describes
them.

`RECORD_TEST_ROOT=s3://…` also runs the remote test against that root, with
the AWS_* environment (server/.env)."""

from __future__ import annotations

import dataclasses
import json
import os
import shutil
import threading
import uuid
from pathlib import Path

import pytest
from app import stores
from app.quack import DISABLED_FILESYSTEMS
from app.scenarios import KIND
from app.stores import Catalogue, configure
from datarecord import Workspace

ROOT = Path(__file__).resolve().parents[1] / "data/records"
STORE = "BEL-pre-aggregated-incl-patches-incl-results"
PREFIX = "bel_pre_aggregated_incl_patches_incl_results"
PATCH_NAME = "wind_and_solar_stress_test"
SCENARIOS = ["base", PATCH_NAME]
RUNS = ["perfect", "myopic", "overnight2050"]
RESULT_NAMES = [f"{scenario}/{run}" for scenario in SCENARIOS for run in RUNS]
BASE = f"{PREFIX}__base"
PATCH = f"{PREFIX}__{PATCH_NAME}"
RESULTS = f"{PREFIX}__base_myopic"

pytestmark = pytest.mark.skipif(
    not (ROOT / STORE).is_dir(), reason="sample record not present"
)


def named() -> dict:
    """The sample store's `store.json`."""
    return json.loads((ROOT / STORE / "store.json").read_text())


def manifests() -> dict[str, dict]:
    """The sample store's layer manifests, by reference name."""
    layers = ROOT / STORE / "layers"
    return {
        name: json.loads((layers / r["revision"] / "manifest.json").read_text())
        for name, r in named()["references"].items()
    }


def open_catalogue(root: str) -> tuple[Workspace, Catalogue]:
    """A catalogue locked down as the server locks down (quack.serve), before
    any store opens."""
    ws = Workspace()
    configure(ws.con)
    catalogue = Catalogue(ws, root)
    ws.con.execute(f"SET disabled_filesystems = '{','.join(DISABLED_FILESYSTEMS)}'")
    ws.con.execute("SET lock_configuration = true")
    return ws, catalogue


@pytest.fixture(scope="module")
def opened():
    ws, catalogue = open_catalogue(str(ROOT))
    catalogue.open(STORE)
    yield ws.con, catalogue
    ws.close()


@pytest.fixture(scope="module")
def con(opened):
    return opened[0]


def rows(con, sql: str) -> list[tuple]:
    return con.execute(sql).fetchall()


def test_listing(tmp_path):
    ws, catalogue = open_catalogue(str(tmp_path))
    try:
        assert catalogue.stores() == {}
        link_store(tmp_path)
        # The listing is kept for a while, then sees the new store.
        assert catalogue.stores() == {}
        catalogue._listed -= stores.LISTING_TTL_S + 1
        assert list(catalogue.stores()) == [STORE]
        assert not catalogue.is_open(STORE)
    finally:
        ws.close()


def test_summary(opened):
    _, catalogue = opened
    assert STORE in catalogue.stores()
    listed = catalogue.get(STORE).as_json()
    references = named()["references"]
    assert (listed["label"], listed["description"]) == (
        named()["label"],
        named()["description"],
    )
    assert listed["references"][0]["id"] == "base"
    assert sorted(listed["references"], key=lambda r: r["id"]) == sorted(
        (
            {"id": name, "label": r["label"], "revision": r["revision"]}
            for name, r in references.items()
        ),
        key=lambda r: r["id"],
    )
    assert listed["files"] > 400 and listed["size"] > 10_000_000


def test_open(opened):
    _, catalogue = opened
    record = catalogue.open(STORE).as_json()
    assert record["defaultScenario"] == "base"
    # Every revision has a catalog; only scenarios are attached on opening.
    assert {r["name"]: (r["catalog"], r["open"]) for r in record["revisions"]} == {
        **{name: (f"{PREFIX}__{name}", True) for name in SCENARIOS},
        **{
            name: (f"{PREFIX}__{name.replace('/', '_')}", False)
            for name in RESULT_NAMES
        },
    }
    results = {r["name"]: r["results"] for r in record["revisions"]}
    assert all(results[name] == [] for name in SCENARIOS)
    assert {"p", "p_nom_opt", "marginal_price"} <= set(results["base/myopic"])
    assert (
        "p_max_pu" in record["views"]["attributes"]
        and "bus" in record["views"]["dimensions"]
    )
    with pytest.raises(KeyError):
        catalogue.open("nope")


def test_catalogs_alike(con):
    def names(catalog: str) -> set[tuple]:
        return set(
            rows(
                con,
                f"SELECT schema_name, table_name FROM duckdb_tables() WHERE database_name = '{catalog}' "
                f"UNION ALL SELECT schema_name, view_name FROM duckdb_views() WHERE database_name = '{catalog}' "
                "AND NOT internal",
            )
        )

    assert names(BASE) == names(PATCH)
    assert ("manta", "scenario_changes") in names(BASE)


def test_locations(con):
    # 5 regions, each an AC bus with an H2 bus at the same location.
    assert rows(con, f"SELECT count(*), sum(buses) FROM {BASE}.manta.locations") == [
        (5, 10)
    ]
    assert rows(con, f"SELECT DISTINCT carriers FROM {BASE}.manta.locations") == [
        (["AC", "H2"],)
    ]
    assert rows(
        con, f"SELECT count(*) FROM {BASE}.manta.bus_location WHERE virtual"
    ) == [(0,)]


def test_no_zones(con):
    # The network is aggregated already: no busmap_*.
    assert rows(con, f"SELECT count(*) FROM {BASE}.manta.location_zones") == [(0,)]


def test_regions(con):
    # From the AC buses' shape properties: one onshore region each, and an
    # offshore one for the coastal region.
    regions = rows(
        con,
        f"SELECT component, count(*), count(DISTINCT location) FROM {BASE}.manta.regions GROUP BY ALL ORDER BY 1",
    )
    assert regions == [("offshore", 1, 1), ("onshore", 5, 5)]
    assert rows(
        con,
        f"SELECT entity, bus FROM {BASE}.manta.regions WHERE component = 'offshore'",
    ) == [("BE0 0AC offshore", "BE0 0AC")]
    assert rows(
        con,
        f"SELECT count(*) FROM {BASE}.manta.regions WHERE wkt NOT SIMILAR TO '(MULTI)?POLYGON.*'",
    ) == [(0,)]


def test_branches(con):
    by_scope = rows(
        con,
        f"SELECT ctype, scope, count(DISTINCT entity) FROM {BASE}.manta.branches GROUP BY ALL ORDER BY 1",
    )
    assert by_scope == [("Line", "between", 6), ("Link", "within", 30)]
    links = rows(
        con,
        f"SELECT carrier, count(*) FROM {BASE}.manta.branches WHERE ctype = 'Link' GROUP BY ALL ORDER BY 1",
    )
    assert links == [("H2 Electrolysis", 15), ("H2 Fuel Cell", 15)]


@pytest.mark.xfail(
    strict=True,
    reason="datarecord 0.1.0a2 drops GlobalConstraint.bus (energy-models/datarecord#164)",
)
def test_attached(con):
    counts = dict(
        rows(con, f"SELECT ctype, count(*) FROM {BASE}.manta.attached GROUP BY ALL")
    )
    # The land-use limits are global constraints at their bus.
    assert counts == {
        "Generator": 128,
        "GlobalConstraint": 54,
        "Load": 5,
        "Store": 15,
        "StorageUnit": 5,
    }


def test_attribute_summary(con):
    # Inputs only: no result attributes.
    assert rows(
        con,
        f"SELECT count(*) FROM {BASE}.manta.attribute_summary WHERE attribute = 'p_nom_opt'",
    ) == [(0,)]
    # p_max_pu varies for every entity that has it: series only, no constants.
    assert rows(
        con,
        f"""SELECT count(*), sum(series_rows), count(constant) FROM {BASE}.manta.attribute_summary
                         WHERE attribute = 'p_max_pu'""",
    ) == [(83, 181770, 0)]
    # Connection attributes are per connection: a link's efficiency per output bus.
    assert rows(
        con,
        f"SELECT count(*), count(bus) FROM {BASE}.manta.attribute_summary WHERE attribute = 'efficiency'",
    ) == [(158, 158)]
    used = {
        a
        for (a,) in rows(
            con,
            f"SELECT attribute FROM {BASE}.manta.ctype_attributes WHERE ctype = 'Generator'",
        )
    }
    assert {"p_nom", "p_max_pu", "capital_cost"} <= used


def test_revisions(con):
    revisions = rows(
        con,
        f"SELECT name, parent, kind, label, description FROM {BASE}.manta.revisions",
    )
    references = named()["references"]
    parents = {
        "base": None,
        PATCH_NAME: "base",
        **{name: name.split("/")[0] for name in RESULT_NAMES},
    }
    kinds = {name: "scenario" if name in SCENARIOS else "result" for name in parents}
    assert [name for name, *_ in revisions[:2]] == SCENARIOS
    assert sorted(revisions) == sorted(
        (name, parents[name], kinds[name], r["label"], r.get("description", ""))
        for name, r in references.items()
    )
    # The same table in every catalog of the record.
    assert (
        rows(con, f"FROM {PATCH}.manta.revisions EXCEPT FROM {BASE}.manta.revisions")
        == []
    )


def test_scenario_changes(con):
    changes = rows(
        con,
        f"""SELECT attribute, dim, count(*), sum(series_rows), round(median(ratio), 2) FROM {BASE}.manta.scenario_changes
            WHERE scenario = '{PATCH_NAME}' GROUP BY ALL ORDER BY 1""",
    )
    # As the store's README says: offshore wind cost ×1.3, onshore wind
    # potential ×0.5 (generators' p_nom_max and the land-use limits'
    # constant), solar availability ×0.9.
    assert changes == [
        ("capital_cost", "entity", 13, 0, 1.3),
        ("constant", "entity", 15, 0, 0.5),
        ("p_max_pu", "entity", 40, 70416, 0.9),
        ("p_nom_max", "entity", 15, 0, 0.5),
    ]
    assert rows(
        con,
        f"""SELECT DISTINCT e.ctype FROM {BASE}.manta.scenario_changes c
                         JOIN {BASE}.properties.entity e ON e.entity = c.label WHERE c.attribute = 'constant'""",
    ) == [("GlobalConstraint",)]
    # The base case changes nothing: it has no parent.
    assert rows(
        con,
        f"SELECT count(*) FROM {BASE}.manta.scenario_changes WHERE scenario = 'base'",
    ) == [(0,)]


def test_each_catalog_reads_its_own_values(con):
    # Each catalog's summary is its own revision's: offshore wind ×1.3 in the stress test.
    ratio = rows(
        con,
        f"""
        SELECT count(*), round(median(TRY_CAST(p.constant AS DOUBLE) / TRY_CAST(b.constant AS DOUBLE)), 2)
        FROM {PATCH}.manta.attribute_summary p JOIN {BASE}.manta.attribute_summary b
          ON (b.attribute, b.dim, b.label) = (p.attribute, p.dim, p.label) AND b.bus IS NOT DISTINCT FROM p.bus
        WHERE p.attribute = 'capital_cost' AND p.constant IS DISTINCT FROM b.constant""",
    )
    assert ratio == [(13, 1.3)]
    # Views too: p_max_pu's series is lower in the stress test.
    assert rows(
        con,
        f"SELECT sum(TRY_CAST(value AS DOUBLE)) < (SELECT sum(TRY_CAST(value AS DOUBLE)) FROM {BASE}.attributes.p_max_pu) "
        f"FROM {PATCH}.attributes.p_max_pu",
    ) == [(True,)]


def test_open_run_result(opened):
    con, catalogue = opened
    assert rows(
        con,
        f"SELECT count(*) FROM duckdb_databases() WHERE database_name = '{RESULTS}'",
    ) == [(0,)]
    store = catalogue.open_revision(STORE, "base/myopic")
    assert next(r for r in store.revisions if r.name == "base/myopic").open
    # Its catalog is like a scenario's, with the result attributes too.
    assert rows(
        con,
        f"SELECT count(*) FROM {RESULTS}.manta.attribute_summary WHERE attribute = 'p_nom_opt'",
    ) != [(0,)]
    assert rows(con, f"SELECT count(*) FROM {RESULTS}.manta.locations") == [(5,)]
    assert (
        rows(con, f"FROM {RESULTS}.manta.revisions EXCEPT FROM {BASE}.manta.revisions")
        == []
    )
    assert rows(con, f"SELECT count(*) FROM {RESULTS}.attributes.p") == [(492750,)]
    assert catalogue.open_revision(STORE, "base/myopic") is store
    with pytest.raises(KeyError):
        catalogue.open_revision(STORE, "nope")


def link_store(root: Path) -> None:
    """The sample store under `root`."""
    (root / STORE).symlink_to(ROOT / STORE, target_is_directory=True)


def test_opens_once(tmp_path):
    link_store(tmp_path)
    ws, catalogue = open_catalogue(str(tmp_path))
    try:
        results = []
        threads = [
            threading.Thread(target=lambda: results.append(catalogue.open(STORE)))
            for _ in range(3)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        assert len(results) == 3 and all(r is results[0] for r in results)
        assert rows(
            ws.con,
            f"SELECT count(*) FROM duckdb_databases() WHERE database_name LIKE '{PREFIX}__%'",
        ) == [(2,)]
    finally:
        ws.close()


def add_layer(
    root: Path, parent: str, meta: dict[str, str], name: str | None = None
) -> str:
    """The sample store under `root`, its layers linked, with a new input
    layer over `parent` that restates the patch's layer; named `name` in
    `store.json`, with a description, or left without a name."""
    layers = root / STORE / "layers"
    if not layers.is_dir():
        layers.mkdir(parents=True)
        for layer in (ROOT / STORE / "layers").iterdir():
            (layers / layer.name).symlink_to(layer, target_is_directory=True)
        shutil.copy(ROOT / STORE / "store.json", root / STORE)
    patch = manifests()[PATCH_NAME]
    id = str(uuid.uuid4())
    shutil.copytree(ROOT / STORE / "layers" / patch["id"], layers / id)
    (layers / id / "manifest.json").write_text(
        json.dumps({**patch, "id": id, "parent": parent, "meta": meta})
    )
    if name is not None:
        store = json.loads((root / STORE / "store.json").read_text())
        store["references"][name] = {
            "revision": id,
            "label": name,
            "description": f"About {name}",
        }
        (root / STORE / "store.json").write_text(json.dumps(store))
    return id


def test_scenario_on_a_run_result(tmp_path):
    # A scenario built on a revision without a name, itself built on a run
    # result: the revision without a name isn't shown, and the scenario's
    # changes are read against that result, whose catalog is attached when
    # the store opens, as the scenarios' are.
    unnamed = add_layer(tmp_path, manifests()["base/perfect"]["id"], {KIND: "scenario"})
    add_layer(tmp_path, unnamed, {KIND: "scenario"}, name="after")
    ws, catalogue = open_catalogue(str(tmp_path))
    try:
        record = catalogue.open(STORE)
        assert unnamed not in {r.id for r in record.revisions}
        assert {r.name: r.parent for r in record.revisions if r.open} == {
            "base": None,
            PATCH_NAME: "base",
            "after": "base/perfect",
            "base/perfect": "base",
        }
        assert rows(
            ws.con,
            f"SELECT description FROM {BASE}.manta.revisions WHERE name = 'after'",
        ) == [("About after",)]
        changed = rows(
            ws.con,
            f"SELECT scenario, count(*) > 0 FROM {BASE}.manta.scenario_changes GROUP BY ALL ORDER BY 1",
        )
        assert changed == [("after", True), (PATCH_NAME, True)]
    finally:
        ws.close()


@pytest.mark.parametrize(
    ("meta", "references", "error"),
    [
        pytest.param({}, lambda refs: refs, f"have no {KIND}", id="no kind"),
        pytest.param(
            {KIND: "scenario"},
            lambda refs: {
                "original" if name == "base" else name: ref
                for name, ref in refs.items()
            },
            "no 'base' reference",
            id="no base",
        ),
        pytest.param(
            {KIND: "scenario"},
            lambda refs: {**refs, "base": refs["base/perfect"]},
            "'base' reference is no scenario",
            id="base is a result",
        ),
    ],
)
def test_store_with_broken_names(tmp_path, meta, references, error):
    # Given a named layer without a kind, a store without a `base` reference,
    # or one whose `base` is a run result
    add_layer(tmp_path, manifests()["base"]["id"], meta, name="after")
    store = json.loads((tmp_path / STORE / "store.json").read_text())
    store["references"] = references(store["references"])
    (tmp_path / STORE / "store.json").write_text(json.dumps(store))

    # When / Then listing the root fails
    with pytest.raises(ValueError, match=error):
        open_catalogue(str(tmp_path))


def test_folder_without_store_json_is_no_store(tmp_path):
    # Given a store whose `store.json` isn't written yet
    add_layer(tmp_path, manifests()["base"]["id"], {KIND: "scenario"}, name="after")
    (tmp_path / STORE / "store.json").unlink()

    # When
    ws, catalogue = open_catalogue(str(tmp_path))

    # Then
    try:
        assert STORE not in catalogue.stores()
    finally:
        ws.close()


def test_files_endpoint(opened):
    from types import SimpleNamespace

    from app.main import record_files

    _, catalogue = opened
    request = SimpleNamespace(
        app=SimpleNamespace(state=SimpleNamespace(catalogue=catalogue))
    )
    found = record_files(STORE, request)
    names = found["revisions"]
    assert list(names)[:2] == SCENARIOS and set(names) == {*SCENARIOS, *RESULT_NAMES}
    assert (
        set(found["layers"])
        == set(names.values())
        == {m["id"] for m in manifests().values()}
    )
    assert all("schema" not in m and "files" in m for m in found["layers"].values())
    assert "p_nom_opt" in found["schema"]["attributes"]
    perfect = found["layers"][names["base/perfect"]]
    assert (
        perfect["parent"] == names["base"]
        and "p_nom_opt" in perfect["files"]["attributes"]
    )
    assert perfect["meta"][KIND] == "result"


class FakeS3:
    """Copies from the local root, as boto3's download_file would from the
    bucket; counts the copies."""

    def __init__(self) -> None:
        self.copied: list[str] = []

    def download_file(self, bucket: str, key: str, path: str) -> None:
        self.copied.append(key)
        shutil.copyfile(ROOT / key, path)


def test_copy_to_disk(tmp_path):
    ws, catalogue = open_catalogue(str(ROOT))
    # As for a bucket root, with the bucket faked.
    s3 = FakeS3()
    catalogue.remote, catalogue.cache = True, tmp_path
    catalogue._s3 = lambda: (s3, "bucket", "")
    try:
        record = catalogue.open(STORE)
        summary = catalogue.get(STORE)
        # Data only of the layers the shown revisions read (here, every
        # layer is shown); every layer's manifest, to find them.
        shown = [r.id for r in record.revisions]
        data = {
            f.split("/")[2]
            for f in s3.copied
            if f.split("/")[1] == "layers" and f.count("/") > 3
        }
        assert data == set(shown)
        assert all((tmp_path / key).is_file() for key in s3.copied)
        # Opened from the copy, and its run results too.
        assert record.default_scenario == "base"
        assert rows(
            ws.con,
            f"SELECT count(*) FROM {PATCH}.manta.scenario_changes WHERE scenario = '{PATCH_NAME}'",
        ) == [(83,)]
        catalogue.open_revision(STORE, "base/myopic")
        assert rows(
            ws.con, f"SELECT count(*) > 0 FROM {RESULTS}.attributes.p_nom_opt"
        ) == [(True,)]
        # Data of a layer copied once isn't copied again; the small files
        # (manifests, READMEs), which can change in place, are.
        copied = len(s3.copied)
        catalogue._download(summary, shown)
        again = s3.copied[copied:]
        assert again and all(
            not (k.startswith(f"{STORE}/layers/") and k.count("/") > 3) for k in again
        )
        assert {f"{STORE}/layers/{id}/manifest.json" for id in shown} <= set(again)
    finally:
        ws.close()


def test_copy_stays_in_the_cache(tmp_path):
    ws, catalogue = open_catalogue(str(ROOT))
    s3 = FakeS3()
    catalogue.remote, catalogue.cache = True, tmp_path / "cache"
    catalogue._s3 = lambda: (s3, "bucket", "")
    try:
        summary = catalogue.get(STORE)
        planted = stores.StoreFile("../../escaped.json", 2, summary.files[0].modified)
        with pytest.raises(ValueError, match="outside the store"):
            catalogue._download(
                dataclasses.replace(summary, files=[planted, *summary.files]), []
            )
        assert not (tmp_path / "escaped.json").exists() and not s3.copied
    finally:
        ws.close()


@pytest.mark.skipif(
    not os.environ.get("RECORD_TEST_ROOT"), reason="RECORD_TEST_ROOT not set"
)
def test_remote_root():
    ws, catalogue = open_catalogue(os.environ["RECORD_TEST_ROOT"])
    try:
        assert STORE in catalogue.stores()
        record = catalogue.open(STORE)
        assert record.default_scenario == "base"
        assert rows(
            ws.con,
            f"SELECT count(*) FROM {BASE}.manta.scenario_changes WHERE scenario = '{PATCH_NAME}'",
        ) == [(83,)]
        # Opened from its copy on disk.
        assert (catalogue.cache / STORE / "layers").is_dir()
        catalogue.open_revision(STORE, "base/myopic")
    finally:
        ws.close()


def test_missing_bucket_lists_nothing():
    """A root whose bucket isn't created yet is an empty root, not a crash: the
    dev stack's server may start before the backend makes the bucket."""

    class NoSuchBucket(Exception):
        pass

    class Paginator:
        def paginate(self, **_):
            raise NoSuchBucket

    class Client:
        exceptions = type("Exceptions", (), {"NoSuchBucket": NoSuchBucket})

        def get_paginator(self, _):
            return Paginator()

    catalogue = object.__new__(Catalogue)
    catalogue.remote = True
    catalogue.root = "s3://nowhere/example-data"
    catalogue._s3 = lambda: (Client(), "nowhere", "example-data/")
    assert catalogue._objects() == []
