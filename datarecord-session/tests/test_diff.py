# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Registrations of the kind `diff`, and the views every registration of a revision gets."""

from __future__ import annotations

from collections.abc import Callable

import duckdb
import httpx
import pytest
from conftest import PERIODS, STORE, Register, Revisions, remote, result


def diff(register: Register, name: str, revisions: Revisions, store: str = STORE) -> httpx.Response:
    return register(
        name, "", kind="diff", store=store, after=revisions.scenario, before=revisions.base
    )


def changes(quack: duckdb.DuckDBPyConnection, prefix: str) -> dict[tuple, tuple]:
    """The changes of `prefix`, each with the dimensions its `before_varies` flags, sorted."""
    rows = remote(
        quack,
        "SELECT attribute, dim, label, bus, before, after, series_rows, before_varies FROM "
        f"{prefix}.changes ORDER BY ALL",
    )
    return {
        (a, d, label, bus): (*values, sorted(dim for dim, flag in varies.items() if flag))
        for a, d, label, bus, *values, varies in rows
    }


def test_a_diff_lists_what_the_revision_changes(
    register: Register, revisions: Revisions, quack: duckdb.DuckDBPyConnection
) -> None:
    prefix = result(diff(register, "change", revisions))["prefix"]

    assert changes(quack, prefix) == {
        ("constant", "global_constraint", "co2", None): ("1000000.0", "500000.0", 0, []),
        ("efficiency", "entity", "line", "DE1"): ("0.98", "0.9", 0, []),
        ("p_max_pu", "entity", "wind", None): (None, None, 1, []),
        ("p_nom", "entity", "wind", None): ("100.0", "150.0", 0, []),
        ("p_nom_extendable", "entity", "line", None): (None, "true", 0, []),
    }


def test_a_restated_value_is_no_change(
    register: Register, revisions: Revisions, quack: duckdb.DuckDBPyConnection
) -> None:
    prefix = result(diff(register, "change", revisions))["prefix"]

    assert ("p_nom", "entity", "line", None) not in changes(quack, prefix)


@pytest.mark.parametrize(
    ("pair", "expected"),
    [
        pytest.param(
            lambda r: (r.child, r.base),
            {
                ("constant", "global_constraint", "co2", None): ("1000000.0", "500000.0", 0, []),
                ("efficiency", "entity", "chp", None): ("0.4", None, 0, []),
                ("efficiency", "entity", "line", "DE1"): ("0.98", "0.9", 0, []),
                ("p_max_pu", "entity", "wind", None): (None, "0.7", 0, ["snapshot"]),
                ("p_nom", "entity", "pv", None): (None, "30.0", 0, []),
                ("p_nom", "entity", "wind", None): ("100.0", "200.0", 0, []),
                ("p_nom_extendable", "entity", "line", None): (None, "true", 0, []),
            },
            id="two layers, the newest wins, a removal drops a row, a new NULL is no change, "
            "one value for every snapshot replaces a series",
        ),
        pytest.param(
            lambda r: (r.child, r.scenario),
            {
                ("p_max_pu", "entity", "wind", None): (None, "0.7", 0, ["snapshot"]),
                ("p_nom", "entity", "pv", None): (None, "30.0", 0, []),
                ("p_nom", "entity", "wind", None): ("150.0", "200.0", 0, []),
            },
            id="a removal shows only on what the layers wrote",
        ),
        pytest.param(
            lambda r: (r.series, r.child),
            {("p_max_pu", "entity", "line", None): (None, None, 1, [])},
            id="a series over one value for every snapshot differs where it differs",
        ),
        pytest.param(
            lambda r: (r.everywhere, r.series),
            {("constant", "global_constraint", "co2", None): (None, "700000.0", 0, ["scenario"])},
            id="one value for every scenario replaces one per scenario",
        ),
        pytest.param(
            lambda r: (r.central, r.everywhere),
            {("constant", "global_constraint", "co2", None): ("700000.0", "350000.0", 0, [])},
            id="a value per scenario differs from the one before held for every scenario",
        ),
        pytest.param(
            lambda r: (r.central, r.series),
            {
                ("constant", "global_constraint", "co2", None): (
                    "500000.0",
                    "350000.0",
                    0,
                    ["scenario"],
                )
            },
            id="a subject replacing values per scenario and changing one has one row",
        ),
        pytest.param(
            lambda r: (r.windy, r.flat),
            {("marginal_cost", "entity", "wind", None): ("3.0", "6.0", 0, [])},
            id="a value per entity differs from the one before held for every entity",
        ),
        pytest.param(
            lambda r: (r.tuned, r.lined),
            {("marginal_cost", "entity", "wind", None): ("6.0", "7.0", 0, [])},
            id="a value differs from the most specific one before held, and rows of different "
            "subjects whose dimensions cross never meet",
        ),
    ],
)
def test_a_diff_lists_what_the_layers_between_change(
    register: Register,
    revisions: Revisions,
    quack: duckdb.DuckDBPyConnection,
    pair: Callable[[Revisions], tuple[str, str]],
    expected: dict[tuple, tuple],
) -> None:
    after, before = pair(revisions)
    response = register("pair", "", kind="diff", store=STORE, after=after, before=before)

    assert changes(quack, result(response)["prefix"]) == expected


@pytest.mark.parametrize(
    ("pair", "reason"),
    [
        pytest.param(
            lambda r: (r.base, r.child), "is not an ancestor", id="before the child of after"
        ),
        pytest.param(
            lambda r: (r.scenario, r.series),
            "is not an ancestor",
            id="before several layers past after",
        ),
        pytest.param(
            lambda r: (r.crossed, r.priced),
            "rows of 'marginal_cost' cross",
            id="a row crossing one of an older layer",
        ),
        pytest.param(
            lambda r: (r.crossed, r.costed),
            "rows of 'marginal_cost' cross",
            id="a row crossing one of before",
        ),
        pytest.param(
            lambda r: (r.hidden, r.priced),
            "rows of 'marginal_cost' cross",
            id="rows hiding one of an older layer wherever they cross it",
        ),
        pytest.param(
            lambda r: (r.hidden, r.costed),
            "rows of 'marginal_cost' cross",
            id="rows hiding one of before wherever they cross it",
        ),
    ],
)
def test_a_diff_the_layers_cannot_tell_is_refused(
    register: Register,
    revisions: Revisions,
    pair: Callable[[Revisions], tuple[str, str]],
    reason: str,
) -> None:
    after, before = pair(revisions)
    response = register("pair", "", kind="diff", store=STORE, after=after, before=before)

    assert response.status_code == 422, response.text
    assert response.json()["detail"]["code"] == "diff_refused"
    assert reason in response.json()["detail"]["message"]


def test_a_diff_has_the_ratio_to_a_value_before_held_for_every_subject(
    register: Register, revisions: Revisions, quack: duckdb.DuckDBPyConnection
) -> None:
    response = register(
        "pair", "", kind="diff", store=STORE, after=revisions.windy, before=revisions.flat
    )

    rows = remote(quack, f"SELECT label, before, ratio FROM {result(response)['prefix']}.changes")

    assert rows == [("wind", "3.0", 2.0)]


def test_a_diff_of_a_revision_with_itself_is_empty(
    register: Register, revisions: Revisions, quack: duckdb.DuckDBPyConnection
) -> None:
    same = register(
        "same", "", kind="diff", store=STORE, after=revisions.base, before=revisions.base
    )

    assert changes(quack, result(same)["prefix"]) == {}


def test_a_diff_leaves_no_registration_but_its_own(
    api: httpx.Client, register: Register, revisions: Revisions
) -> None:
    result(diff(register, "change", revisions))

    detail = api.get("/registrations/change").json()
    assert api.get("/registrations").json() == ["change"]
    assert (detail["kind"], detail["after"], detail["before"]) == (
        "diff",
        revisions.scenario,
        revisions.base,
    )
    assert detail["views"] == {"diff": ["changes"]}


def test_a_diff_can_be_replaced_and_deleted(
    api: httpx.Client, register: Register, revisions: Revisions
) -> None:
    result(diff(register, "change", revisions))
    register(
        "change", "", kind="diff", store=STORE, after=revisions.child, before=revisions.scenario
    ).raise_for_status()
    assert api.delete("/registrations/change").status_code == 204
    result(diff(register, "change", revisions))


def test_a_diff_works_over_a_multi_dimension_snapshot(
    register: Register, stores: dict[str, Revisions], quack: duckdb.DuckDBPyConnection
) -> None:
    prefix = result(diff(register, "periods", stores[PERIODS], PERIODS))["prefix"]

    assert changes(quack, prefix)[("p_max_pu", "entity", "wind", None)] == (None, None, 1, [])


def test_a_view_registration_lists_which_attributes_each_ctype_has(
    register: Register, revisions: Revisions, quack: duckdb.DuckDBPyConnection
) -> None:
    prefix = result(register("base", revisions.base))["prefix"]

    rows = remote(quack, f"FROM {prefix}.ctype_attributes ORDER BY ALL")

    assert ("Generator", "p_nom", 1) in rows
    assert ("Line", "efficiency", 1) in rows
    assert not any(ctype == "Load" for ctype, _, _ in rows)


def test_a_view_registration_summarises_each_attribute_by_subject(
    register: Register, revisions: Revisions, quack: duckdb.DuckDBPyConnection
) -> None:
    prefix = result(register("base", revisions.base))["prefix"]

    rows = remote(
        quack,
        "SELECT attribute, dim, label, bus, constant, is_series "
        f"FROM {prefix}.attribute_summary ORDER BY ALL",
    )

    assert ("p_nom", "entity", "wind", None, "100.0", False) in rows
    assert ("p_max_pu", "entity", "wind", None, None, True) in rows
    assert ("p_max_pu", "entity", "line", None, "0.9", False) in rows
    assert ("efficiency", "entity", "chp", "DE0", "0.4", False) in rows
    assert ("busmap_1", "bus", "DE0", None, "Z1", False) in rows
    assert ("constant", "global_constraint", "land DE0", None, "50.0", False) in rows
