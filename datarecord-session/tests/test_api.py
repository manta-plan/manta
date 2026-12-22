# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The internal API: the API secret, and registrations of the kind `view`."""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import duckdb
import httpx
import pytest
from conftest import API_SECRET, BARE, STORE, Endpoints, Register, Revisions, lines, remote, result


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer wrong"}])
@pytest.mark.parametrize("path", ["/health", "/registrations"])
def test_every_route_needs_the_api_secret(
    endpoints: Endpoints, headers: dict[str, str], path: str
) -> None:
    assert httpx.get(endpoints.api + path, headers=headers).status_code == 401


def test_health(api: httpx.Client) -> None:
    assert api.get("/health").json() == {"status": "ok"}


def test_put_is_idempotent(api: httpx.Client, register: Register, revisions: Revisions) -> None:
    first = result(register("twice", revisions.base))
    second = register("twice", revisions.base)

    assert lines(second) == [{"type": "result", "result": first}], (
        "an equal request answers the result alone"
    )
    assert (first["name"], first["prefix"]) == ("twice", 'manta."twice"')
    assert api.get("/registrations").json() == ["twice"]


def test_put_of_another_revision_replaces_the_registration(
    api: httpx.Client, register: Register, revisions: Revisions
) -> None:
    result(register("moved", revisions.root))
    result(register("moved", revisions.base))

    detail = api.get("/registrations/moved").json()
    assert detail["revision"] == revisions.base
    assert detail["manifest"]["id"] == revisions.base


def test_get_lists_the_views(api: httpx.Client, registered: str, revisions: Revisions) -> None:
    detail = api.get("/registrations/base").json()

    assert detail["prefix"] == registered
    assert (detail["kind"], detail["store"], detail["packs"]) == ("view", STORE, ["pypsa-eur"])
    assert detail["manifest"]["parent"] == revisions.root
    views = detail["views"]
    assert views["attributes"] == [
        "busmap_1",
        "constant",
        "efficiency",
        "marginal_cost",
        "p_max_pu",
        "p_nom",
        "p_nom_extendable",
        "snapshot_weighting_generators",
        "snapshot_weighting_objective",
    ]
    assert views["static"] == ["static_float", "static_int", "static_bool", "static_str"]
    assert "bus_location" in views["pypsa-eur"]


def test_delete_unregisters(api: httpx.Client, register: Register, revisions: Revisions) -> None:
    result(register("gone", revisions.base))

    assert api.delete("/registrations/gone").status_code == 204
    assert api.get("/registrations/gone").status_code == 404
    assert api.delete("/registrations/gone").status_code == 404
    assert api.get("/registrations").json() == []


@pytest.mark.parametrize(
    ("name", "overrides"),
    [
        ("r", {"store": "../other-project"}),
        ("r", {"store": "europe/layers"}),
        ("r", {"store": ".."}),
        ("r", {"kind": "diff"}),
        ("r", {"packs": ["unknown"]}),
        ("r", {"revision": "not-a-uuid"}),
        ("Upper", {}),
        ("a.b", {}),
        ("_fold", {}),
        ("main", {}),
        ("manta", {}),
        ("memory", {}),
        ("system", {}),
        ("temp", {}),
    ],
)
def test_put_refuses_bad_input(
    register: Register, revisions: Revisions, name: str, overrides: dict[str, Any]
) -> None:
    response = register(name, revisions.base, **overrides)

    assert response.status_code == 422


def test_a_failed_replacement_keeps_the_registration(
    api: httpx.Client,
    endpoints: Endpoints,
    register: Register,
    revisions: Revisions,
    bare_revision: str,
    quack: duckdb.DuckDBPyConnection,
) -> None:
    prefix = result(register("kept", revisions.base))["prefix"]
    before = api.get("/registrations/kept").json()

    response = register("kept", bare_revision, store=BARE, packs=["pypsa-eur"])

    *steps, last = lines(response)
    assert last["type"] == "error", last
    assert last["step"] == steps[-1]["step"], "a build that fails says the step it was in"
    assert last["detail"], "the error line carries a detail"
    kept = httpx.get(
        f"{endpoints.api}/registrations/kept", headers={"Authorization": f"Bearer {API_SECRET}"}
    )
    assert kept.json() == before
    assert remote(quack, f"SELECT count(*) FROM {prefix}.attributes.p_nom") == [(2,)]


@pytest.mark.parametrize("store", [STORE, "absent"])
def test_put_of_an_unknown_revision_is_not_found(
    api: httpx.Client, register: Register, store: str
) -> None:
    response = register("r", str(uuid4()), store=store)

    assert response.status_code == 404
    assert api.get("/registrations").json() == []


def test_a_view_registration_streams_its_steps(register: Register, revisions: Revisions) -> None:
    *steps, last = lines(register("steps", revisions.base, packs=["pypsa-eur"]))

    names = [step["step"] for step in steps]
    assert all(step["type"] == "step" for step in steps), steps
    assert [n for i, n in enumerate(names) if i == 0 or names[i - 1] != n] == [
        "views",
        "static",
        "summary",
        "packs",
    ], "the steps come in order, once each"
    counted = [(s["done"], s["total"]) for s in steps if s["step"] == "summary"]
    total = counted[0][1]
    assert counted == [(done, total) for done in range(total + 1)], "one line per attribute"
    assert total == 8, "an attribute with stored rows counts once"
    assert all("done" not in s for s in steps if s["step"] != "summary"), steps
    assert last["type"] == "result" and last["result"]["name"] == "steps", last


def test_a_view_registration_without_packs_has_no_packs_step(
    register: Register, revisions: Revisions
) -> None:
    steps = [line["step"] for line in lines(register("plain", revisions.base)) if "step" in line]

    assert "packs" not in steps, steps


def test_a_diff_registration_streams_one_step(register: Register, revisions: Revisions) -> None:
    response = register(
        "d", "", kind="diff", store=STORE, after=revisions.scenario, before=revisions.base
    )

    steps = lines(response)
    assert steps[:-1] == [{"type": "step", "step": "diff"}], steps
    assert steps[-1]["result"]["views"] == {"diff": ["changes"]}, steps


def test_the_lines_are_compact_json(register: Register, revisions: Revisions) -> None:
    response = register("compact", revisions.base)

    assert response.text.splitlines()[0] == '{"type":"step","step":"views"}', response.text
