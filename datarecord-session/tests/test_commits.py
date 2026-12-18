# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""`POST /commits`: a changeset applied to a working record on the parent, then committed."""

from __future__ import annotations

import json
import math
from collections.abc import Callable, Iterator
from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import duckdb
import httpx
import pytest
from conftest import PERIODS, STORE, Register, Revisions, remote, result
from datarecord import Workspace

CLAIM_META = {"manta.kind": "scenario", "manta.created_by": "a-user"}

Claim = Callable[..., dict[str, Any]]
Commit = Callable[..., httpx.Response]


@pytest.fixture(scope="module")
def claim(project: tuple[Path, dict[str, Revisions]]) -> Iterator[Claim]:
    """A claim made as the backend makes it, in the form it sends: the store by name."""
    ws = Workspace()

    def make(store: str = STORE, parent: str | None = None) -> dict[str, Any]:
        opened = ws.store(str(project[0] / store))
        revision = opened.revision(UUID(parent or project[1][store].base))
        claimed = opened.claim(parent=revision, meta=CLAIM_META)
        return {**claimed.model_dump(mode="json"), "store": store}

    yield make
    ws.close()


def changes(*operations: dict[str, Any], version: int = 1) -> dict[str, Any]:
    return {"format": version, "operations": list(operations)}


@pytest.fixture
def commit(api: httpx.Client) -> Commit:
    def post(
        claimed: dict[str, Any], *operations: dict[str, Any], **overrides: Any
    ) -> httpx.Response:
        body = {
            "claim": claimed,
            "changeset": changes(*operations),
            **overrides,
        }
        headers = {"Content-Type": "application/json"}
        return api.post("/commits", content=json.dumps(body), headers=headers)

    return post


def set_(name: str, **fields: Any) -> dict[str, Any]:
    return {"op": "set", "name": name, **fields}


P_NOM = "SELECT entity, value FROM {}.attributes.p_nom ORDER BY ALL"
SERIES = (
    "SELECT snapshot.timestep, value FROM {}.attributes.p_max_pu WHERE entity = 'wind' ORDER BY ALL"
)
CARRIER = "SELECT entity, carrier FROM {}.properties.entity WHERE entity = 'wind'"


@pytest.mark.parametrize(
    ("store", "operations", "query", "expected"),
    [
        (
            STORE,
            [set_("p_nom", at={"entity": "wind"}, value=120)],
            P_NOM,
            [("line", 50.0), ("wind", 120.0)],
        ),
        (
            STORE,
            [set_("p_nom", at={"entity": "wind"}, value="inf")],
            P_NOM,
            [("line", 50.0), ("wind", math.inf)],
        ),
        (
            STORE,
            [set_("p_nom", where={"ctype": "Generator"}, value=7)],
            P_NOM,
            [("line", 50.0), ("wind", 7.0)],
        ),
        (
            STORE,
            [set_("p_nom", at={"entity": "wind"}, value=900), set_("p_nom", value=950)],
            P_NOM,
            [(None, 950.0)],
        ),
        (
            STORE,
            [set_("p_nom", value=950), set_("p_nom", at={"entity": "wind"}, value=900)],
            P_NOM,
            [("wind", 900.0), (None, 950.0)],
        ),
        (
            STORE,
            [set_("p_max_pu", at={"entity": "wind", "timestep": 0}, value=0.5)],
            SERIES,
            [(0, 0.5), (1, 0.8)],
        ),
        (
            STORE,
            [set_("p_max_pu", at={"entity": "wind", "timestep": [0, 1]}, values=[0.1, 0.2])],
            SERIES,
            [(0, 0.1), (1, 0.2)],
        ),
        (
            PERIODS,
            [
                set_(
                    "p_max_pu",
                    at={"entity": "wind", "period": 2030, "timestep": [0, 1]},
                    values=[0.1, 0.2],
                )
            ],
            SERIES,
            [(0, 0.1), (1, 0.2)],
        ),
        (
            STORE,
            [set_("efficiency", at={"entity": "line", "port": 1}, value=0.5)],
            "SELECT connection.entity, value FROM {}.attributes.efficiency ORDER BY ALL",
            [("chp", 0.4), ("line", 0.5)],
        ),
        (
            STORE,
            [set_("entity.carrier", at={"entity": "wind"}, value="solar")],
            CARRIER,
            [("wind", "solar")],
        ),
        (
            STORE,
            [set_("entity.carrier", at={"entity": "wind"}, value=None)],
            CARRIER,
            [("wind", None)],
        ),
    ],
    ids=[
        "constant",
        "inf",
        "where",
        "every-label-covers-earlier",
        "later-label-beside-every-label",
        "series-point",
        "series-timesteps",
        "series-period-timesteps",
        "connection",
        "property",
        "property-cleared",
    ],
)
def test_commit_reads_back(
    commit: Commit,
    claim: Claim,
    register: Register,
    quack: duckdb.DuckDBPyConnection,
    store: str,
    operations: list[dict[str, Any]],
    query: str,
    expected: list[tuple[Any, ...]],
) -> None:
    response = commit(claim(store), *operations)

    assert response.status_code == 201, response.text
    revision = response.json()["manifest"]["id"]
    prefix = result(register("committed", revision, store=store))["prefix"]
    assert remote(quack, query.format(prefix)) == expected


def test_the_manifest_is_the_claims(commit: Commit, claim: Claim, revisions: Revisions) -> None:
    claimed = claim()

    manifest = commit(claimed, set_("p_nom", value=7)).json()["manifest"]

    assert (manifest["id"], manifest["parent"]) == (claimed["id"], revisions.base)
    committed_at = manifest["meta"].pop("manta.committed_at")
    assert manifest["meta"] == CLAIM_META, "the commit keeps the claim's meta"
    assert datetime.fromisoformat(committed_at).tzinfo is not None


@pytest.mark.parametrize(
    ("operation", "exception"),
    [
        (set_("nope", value=1.0), "KeyError"),
        (set_("connection.port", at={"entity": "line"}, value=2), "ValueError"),
        (set_("p_nom", at={"bus": "DE0"}, value=1.0), "ValueError"),
        (set_("efficiency", at={"connection": "line"}, value=1.0), "KeyError"),
        (set_("efficiency", at={"entity": "line"}, value=1.0), "ValueError"),
        (set_("p_nom", where={"entity": "wind"}, value=1.0), "ValueError"),
        (set_("p_nom", at={"entity": 1}, value=1.0), "ValueError"),
        (set_("efficiency", at={"entity": "line", "port": 1.5}, value=1.0), "ValueError"),
        (set_("efficiency", at={"entity": "line", "port": 2**53}, value=1.0), "KeyError"),
        (set_("p_nom", at={"entity": "wind"}, value="1.0"), "ValueError"),
        (set_("p_nom", at={"entity": "wind"}, value=True), "ValueError"),
        (set_("p_nom", at={"entity": "wind"}, value=float("nan")), "ValueError"),
        (set_("p_nom", at={"entity": "wind"}, value=None), "ValueError"),
        (set_("p_nom_extendable", at={"entity": "wind"}, value=1), "ValueError"),
        (set_("busmap_1", at={"bus": "DE0"}, value=1.5), "ValueError"),
        (set_("p_nom", at={"entity": ["wind", "line"]}, values=[1.0]), "ValueError"),
        (set_("p_nom", values=[1.0]), "ValueError"),
        (
            set_("connection.bus", at={"entity": ["line"], "port": [0]}, values=["DE0"]),
            "ValueError",
        ),
        (set_("p_nom", at={"entity": "coal"}, value=1.0), "KeyError"),
    ],
    ids=[
        "unknown-attribute",
        "field",
        "foreign-dimension",
        "multi-dimension-by-name",
        "partial-tuple",
        "where-on-own-dimension",
        "mistyped-label",
        "fraction-for-int-label",
        "unsafe-int-label",
        "string-for-float",
        "bool-for-float",
        "nan",
        "null-for-attribute",
        "int-for-bool",
        "float-for-str",
        "misaligned-values",
        "values-without-list",
        "values-on-multi-dimension-property",
        "label-off-axis",
    ],
)
def test_a_refused_operation_names_its_index(
    commit: Commit, claim: Claim, register: Register, operation: dict[str, Any], exception: str
) -> None:
    claimed = claim()

    response = commit(claimed, set_("p_nom", at={"entity": "wind"}, value=1.0), operation)

    assert response.status_code == 422
    detail = response.json()["detail"]
    message = detail.pop("message")
    assert detail == {
        "code": "operation_refused",
        "index": 1,
        "op": "set",
        "exception": exception,
    }, message
    assert register("refused", claimed["id"]).status_code == 404, (
        "a refused changeset commits nothing"
    )


@pytest.mark.parametrize("value", [2**53, 10**400], ids=["huge", "overflowing"])
def test_an_integer_beyond_json_precision_is_refused_with_the_limit(
    commit: Commit, claim: Claim, value: int
) -> None:
    response = commit(claim(), set_("p_nom", at={"entity": "wind"}, value=value))

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert (detail["code"], detail["exception"]) == ("operation_refused", "ValueError")
    assert "is an integer beyond ±9007199254740991" in detail["message"]
    assert "a float literal such as 1.0e16" in detail["message"], "the message names the fix"


@pytest.mark.parametrize(
    ("changeset", "index"),
    [
        (changes(), None),
        (changes(set_("p_nom", value=1.0), version=2), None),
        (changes(set_("p_nom", value=1.0), set_("p_nom", at={"entity": None}, value=1.0)), 1),
        (changes(set_("p_nom", value=1.0), set_("p_nom", at={"entity": []}, value=1.0)), 1),
        (changes(set_("p_nom", where={"carrier": None}, value=1.0)), 0),
        (changes(set_("p_nom", at={"entity": "wind"})), 0),
        (changes(set_("p_nom", at={"entity": ["wind"]}, value=1.0, values=[1.0])), 0),
        (changes(set_("p_nom", table="t0")), 0),
        (changes(set_("p_nom", value=1.0), {"op": "add", "dim": "entity", "labels": ["pv"]}), 1),
        (changes({"op": "nope"}, {"op": "set"}), None),
    ],
    ids=[
        "no-operations",
        "unknown-format",
        "null-label",
        "empty-list",
        "null-where",
        "no-value",
        "value-and-values",
        "table",
        "add",
        "two-operations",
    ],
)
def test_a_malformed_changeset_is_refused(
    commit: Commit, claim: Claim, changeset: dict[str, Any], index: int | None
) -> None:
    response = commit(claim(), changeset=changeset)

    assert response.status_code == 422
    detail = response.json()["detail"]
    message = detail.pop("message")
    assert detail == {
        "code": "invalid_changeset",
        "index": index,
        "op": None,
        "exception": "ValidationError",
    }, message
    assert message.startswith("changeset."), "the message locates each error in the changeset"


def test_a_malformed_claim_beside_a_malformed_changeset_is_no_refusal(
    commit: Commit, claim: Claim
) -> None:
    response = commit({**claim(), "id": "no-uuid"}, {"op": "nope"})

    assert response.status_code == 422
    assert {tuple(error["loc"][:2]) for error in response.json()["detail"]} == {
        ("body", "claim"),
        ("body", "changeset"),
    }, "a request the backend got wrong answers FastAPI's list, without a code"


def test_a_malformed_request_keeps_its_credential(api: httpx.Client) -> None:
    credentials = {"key_id": "key", "secret": "a-secret", "session_token": "a-token"}
    body = {"credentials": credentials, "changeset": changes(set_("p_nom", value=1.0))}

    response = api.post("/commits", json=body)

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "claim"]
    assert "a-secret" not in response.text and "a-token" not in response.text, (
        "a refused request echoes no credential"
    )


def test_a_local_root_takes_no_write_credential(commit: Commit, claim: Claim) -> None:
    credentials = {"key_id": "key", "secret": "secret", "session_token": "token"}

    response = commit(claim(), set_("p_nom", value=1.0), credentials=credentials)

    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "commit_refused"


def test_a_claim_commits_once(commit: Commit, claim: Claim) -> None:
    claimed = claim()
    commit(claimed, set_("p_nom", value=1.0)).raise_for_status()

    response = commit(claimed, set_("p_nom", value=1.0))

    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "commit_refused"


def test_an_unknown_parent_is_not_found(commit: Commit, claim: Claim) -> None:
    response = commit({**claim(), "parent": str(uuid4())}, set_("p_nom", value=1.0))

    assert response.status_code == 404
    assert "detail" in response.json()
