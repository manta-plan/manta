# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import httpx2
from keycloak.openid_connection import KeycloakOpenID
from playbook_library import library_catalogue
from playbook_library.playbooks import library_playbooks

_LIBRARY_PLAYBOOK = "capacity-expansion"
_CLUSTER = {"name": "seg_730", "segments": 730, "n_hours": None}
_AGGREGATION = {"snapshot": "seg_730", "bus": "country", "entity": "technology_group"}
_SEGMENTS = "${{ inputs.time_segments }}"
_WRITTEN_CLUSTER = {"name": f"seg_{_SEGMENTS}", "segments": _SEGMENTS, "n_hours": None}
_WRITTEN_AGGREGATION = {**_AGGREGATION, "snapshot": f"seg_{_SEGMENTS}"}
_DEFAULT_SETTINGS = library_playbooks()[_LIBRARY_PLAYBOOK].default_settings
_LIBRARY_DOC = library_playbooks()[_LIBRARY_PLAYBOOK].doc
_HIPO = {"solver_options": {"solver": "hipo"}}


def _auth_headers(app_server: str, kc_oidc_client: KeycloakOpenID) -> dict[str, str]:
    # Logging in through the app, not Keycloak directly, also creates the manta user.
    response = httpx2.post(
        f"{app_server}/v1/auth/login",
        json={"username": "manta-admin", "password": "manta-admin"},
    )
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def test_list_playbooks(app_server: str, kc_oidc_client: KeycloakOpenID) -> None:
    # Given
    headers = _auth_headers(app_server, kc_oidc_client)

    # When
    response = httpx2.get(f"{app_server}/v1/playbooks", headers=headers)

    # Then every library playbook is listed, each with its steps and their blocks
    assert response.status_code == 200
    body = response.json()
    assert body["total"] == len(library_playbooks())
    playbook = next(item for item in body["items"] if item["id"] == _LIBRARY_PLAYBOOK)
    assert (playbook["name"], playbook["description"]) == (
        _LIBRARY_DOC.name,
        _LIBRARY_DOC.description,
    )
    assert playbook["steps"] == [
        {"id": "cluster", "kind": "block", "block": "time_partition"},
        {"id": "expansion_overnight", "kind": "block", "block": "overnight_capacity_expansion"},
        {"id": "expansion_myopic", "kind": "block", "block": "myopic_capacity_expansion"},
        {"id": "expansion_perfect", "kind": "block", "block": "perfect_capacity_expansion"},
    ]


def test_get_playbook(app_server: str, kc_oidc_client: KeycloakOpenID) -> None:
    # Given
    headers = _auth_headers(app_server, kc_oidc_client)

    # When
    response = httpx2.get(f"{app_server}/v1/playbooks/{_LIBRARY_PLAYBOOK}", headers=headers)

    # Then it carries everything needed to build a config: the inputs, the default
    # settings, the document with the conditions deciding which steps run, and the
    # settings schema of each block
    assert response.status_code == 200
    body = response.json()
    assert (body["id"], body["name"]) == (_LIBRARY_PLAYBOOK, "Long-term planning")
    assert body["inputs"] == {
        "expansion_mode": {
            "type": "choice",
            "options": ["overnight", "myopic", "perfect"],
            "default": "overnight",
            "required": False,
            "description": "How to optimise capacities over the investment periods.",
        },
        "period": {
            "type": "coordinate",
            "dim": "period",
            "default": 2050,
            "required": False,
            "description": (
                "The investment period that overnight expansion decides what to build for."
            ),
        },
        "time_segments": {
            "type": "integer",
            "minimum": 1,
            "maximum": 1000,
            "default": 730,
            "required": False,
            "description": (
                "Group each period into this many stretches of similar conditions, and solve "
                "capacity expansion by them. Each period needs at least this many snapshots."
            ),
        },
    }
    assert body["default_settings"] == _DEFAULT_SETTINGS
    assert body["doc"]["inputs"] == body["inputs"]
    assert body["doc"]["steps"][:2] == [
        {
            "id": "cluster",
            "block": "time_partition",
            "if": None,
            "select": {},
            "with": _WRITTEN_CLUSTER,
        },
        {
            "id": "expansion_overnight",
            "block": "overnight_capacity_expansion",
            "if": "${{ inputs.expansion_mode == 'overnight' }}",
            "select": {"period": "${{ inputs.period }}"},
            "with": {"optimize_config": _HIPO, "aggregation": _WRITTEN_AGGREGATION},
        },
    ]
    catalogue = library_catalogue()
    assert list(body["blocks"]) == [step["block"] for step in body["doc"]["steps"]]
    for name, block in body["blocks"].items():
        assert block == {
            "summary": catalogue.blocks[name].doc,
            "config_schema": catalogue.blocks[name].config_schema,
        }


def test_get_playbook_with_unknown_name_returns_404(
    app_server: str, kc_oidc_client: KeycloakOpenID
) -> None:
    # Given
    headers = _auth_headers(app_server, kc_oidc_client)

    # When
    response = httpx2.get(f"{app_server}/v1/playbooks/does-not-exist", headers=headers)

    # Then
    assert response.status_code == 404


def test_validate_playbook_config_without_inputs_or_settings_checks_the_defaults(
    app_server: str, kc_oidc_client: KeycloakOpenID
) -> None:
    # Given
    headers = _auth_headers(app_server, kc_oidc_client)

    # When
    response = httpx2.post(
        f"{app_server}/v1/playbooks/{_LIBRARY_PLAYBOOK}/validate", json={}, headers=headers
    )

    # Then the playbook can run with its own defaults as they are, and the answer
    # has the plan of that run
    assert response.status_code == 200
    assert response.json() == {
        "valid": True,
        "issues": [],
        "skipped_steps": [["expansion_myopic"], ["expansion_perfect"]],
        "resolved_select": {"expansion_overnight": {"period": 2050}},
        "resolved_settings": {
            "cluster": _CLUSTER,
            "expansion_overnight": {"aggregation": _AGGREGATION, "optimize_config": _HIPO},
        },
    }


def test_validate_playbook_config_lists_every_issue_with_a_200(
    app_server: str, kc_oidc_client: KeycloakOpenID
) -> None:
    # Given the playbook switched to its myopic branch, with a setting of the wrong
    # type and a misspelt one
    headers = _auth_headers(app_server, kc_oidc_client)
    body = {
        "inputs": {"expansion_mode": "myopic"},
        "settings": {
            "cluster": {"n_hours": "many"},
            "expansion_myopic": {"optimize_confg": {}},
        },
    }

    # When
    response = httpx2.post(
        f"{app_server}/v1/playbooks/{_LIBRARY_PLAYBOOK}/validate",
        json=body,
        headers=headers,
    )

    # Then it is reported as data, pointing at its step and setting
    assert response.status_code == 200
    body = response.json()
    assert body["valid"] is False
    assert body["skipped_steps"] is None
    assert body["resolved_select"] is None
    assert body["resolved_settings"] is None
    assert [
        (issue["kind"], issue["step_path"], issue["input_path"], issue["setting_path"])
        for issue in body["issues"]
    ] == [
        ("config", ["cluster"], None, ["n_hours"]),
        ("config", ["expansion_myopic"], None, ["optimize_confg"]),
    ]


def test_validate_playbook_config_with_unknown_name_returns_404(
    app_server: str, kc_oidc_client: KeycloakOpenID
) -> None:
    # Given
    headers = _auth_headers(app_server, kc_oidc_client)

    # When
    response = httpx2.post(
        f"{app_server}/v1/playbooks/does-not-exist/validate", json={}, headers=headers
    )

    # Then
    assert response.status_code == 404


def test_playbooks_require_authentication(app_server: str) -> None:
    # When
    list_response = httpx2.get(f"{app_server}/v1/playbooks")
    get_response = httpx2.get(f"{app_server}/v1/playbooks/{_LIBRARY_PLAYBOOK}")
    validate_response = httpx2.post(
        f"{app_server}/v1/playbooks/{_LIBRARY_PLAYBOOK}/validate", json={}
    )

    # Then
    assert list_response.status_code == 401
    assert get_response.status_code == 401
    assert validate_response.status_code == 401
