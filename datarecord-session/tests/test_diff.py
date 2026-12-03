# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Registrations of the kind `diff`, and the views every registration of a revision gets."""

from __future__ import annotations

import duckdb
import httpx
from conftest import PERIODS, STORE, Register, Revisions, remote


def diff(register: Register, name: str, revisions: Revisions, store: str = STORE) -> httpx.Response:
    return register(
        name, "", kind="diff", store=store, after=revisions.scenario, before=revisions.base
    )


def changes(quack: duckdb.DuckDBPyConnection, prefix: str) -> dict[tuple, tuple]:
    rows = remote(
        quack,
        "SELECT attribute, dim, label, bus, before, after, series_rows FROM "
        f"{prefix}.changes ORDER BY ALL",
    )
    return {(a, d, label, bus): (before, after, n) for a, d, label, bus, before, after, n in rows}


def test_a_diff_lists_what_the_revision_changes(
    register: Register, revisions: Revisions, quack: duckdb.DuckDBPyConnection
) -> None:
    prefix = diff(register, "change", revisions).raise_for_status().json()["prefix"]

    assert changes(quack, prefix) == {
        ("constant", "global_constraint", "co2", None): ("1000000.0", "500000.0", 0),
        ("efficiency", "entity", "line", "DE1"): ("0.98", "0.9", 0),
        ("p_max_pu", "entity", "wind", None): (None, None, 1),
        ("p_nom", "entity", "wind", None): ("100.0", "150.0", 0),
        ("p_nom_extendable", "entity", "line", None): (None, "true", 0),
    }


def test_a_restated_value_is_no_change(
    register: Register, revisions: Revisions, quack: duckdb.DuckDBPyConnection
) -> None:
    prefix = diff(register, "change", revisions).raise_for_status().json()["prefix"]

    assert ("p_nom", "entity", "line", None) not in changes(quack, prefix)


def test_a_diff_of_a_revision_with_itself_is_empty(
    register: Register, revisions: Revisions, quack: duckdb.DuckDBPyConnection
) -> None:
    same = register(
        "same", "", kind="diff", store=STORE, after=revisions.base, before=revisions.base
    )

    assert changes(quack, same.raise_for_status().json()["prefix"]) == {}


def test_a_diff_leaves_no_registration_but_its_own(
    api: httpx.Client, register: Register, revisions: Revisions
) -> None:
    diff(register, "change", revisions).raise_for_status()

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
    diff(register, "change", revisions).raise_for_status()
    register(
        "change", "", kind="diff", store=STORE, after=revisions.base, before=revisions.scenario
    ).raise_for_status()
    assert api.delete("/registrations/change").status_code == 204
    diff(register, "change", revisions).raise_for_status()


def test_a_diff_works_over_a_multi_dimension_snapshot(
    register: Register, stores: dict[str, Revisions], quack: duckdb.DuckDBPyConnection
) -> None:
    prefix = diff(register, "periods", stores[PERIODS], PERIODS).raise_for_status().json()["prefix"]

    assert changes(quack, prefix)[("p_max_pu", "entity", "wind", None)] == (None, None, 1)


def test_a_view_registration_lists_which_attributes_each_ctype_has(
    register: Register, revisions: Revisions, quack: duckdb.DuckDBPyConnection
) -> None:
    prefix = register("base", revisions.base).raise_for_status().json()["prefix"]

    rows = remote(quack, f"FROM {prefix}.ctype_attributes ORDER BY ALL")

    assert ("Generator", "p_nom", 1) in rows
    assert ("Line", "efficiency", 1) in rows
    assert not any(ctype == "Load" for ctype, _, _ in rows)


def test_a_view_registration_summarises_each_attribute_by_subject(
    register: Register, revisions: Revisions, quack: duckdb.DuckDBPyConnection
) -> None:
    prefix = register("base", revisions.base).raise_for_status().json()["prefix"]

    rows = remote(
        quack,
        "SELECT attribute, dim, label, bus, constant, series_rows "
        f"FROM {prefix}.attribute_summary ORDER BY ALL",
    )

    assert ("p_nom", "entity", "wind", None, "100.0", 0) in rows
    assert ("p_max_pu", "entity", "wind", None, None, 2) in rows
    assert ("p_max_pu", "entity", "line", None, "0.9", 0) in rows
    assert ("efficiency", "entity", "chp", "DE0", "0.4", 0) in rows
    assert ("busmap_1", "bus", "DE0", None, "Z1", 0) in rows
    assert ("constant", "global_constraint", "land DE0", None, "50.0", 0) in rows
