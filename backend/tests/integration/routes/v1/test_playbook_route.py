# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import httpx2
from integration.stack import TEST_BLOCK_LIBRARY, TEST_BLOCK_LIBRARY_PATH
from keycloak.openid_connection import KeycloakOpenID
from playbook.blocks import Catalogue

_PLAYBOOK = "branching"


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

    # Then every playbook of the block library is listed, each with its steps and blocks
    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 1
    assert body["items"] == [
        {
            "id": _PLAYBOOK,
            "name": _PLAYBOOK,
            "description": "",
            "steps": [
                {"id": "prepare", "kind": "block", "block": "stamp"},
                {"id": "main", "kind": "block", "block": "stamp"},
                {"id": "alternative", "kind": "block", "block": "stamp"},
                {"id": "failing", "kind": "block", "block": "fail_on_purpose"},
            ],
        }
    ]


def test_get_playbook(app_server: str, kc_oidc_client: KeycloakOpenID) -> None:
    # Given
    headers = _auth_headers(app_server, kc_oidc_client)

    # When
    response = httpx2.get(f"{app_server}/v1/playbooks/{_PLAYBOOK}", headers=headers)

    # Then it carries everything needed to build a config: the inputs, the document
    # with the conditions deciding which steps run, and the settings schema of each block
    assert response.status_code == 200
    body = response.json()
    assert (body["id"], body["name"]) == (_PLAYBOOK, _PLAYBOOK)
    assert body["inputs"] == {
        "mode": {
            "type": "choice",
            "options": ["main", "alternative", "failing"],
            "default": "main",
            "required": False,
            "if": None,
            "description": "Which branch runs after the first step.",
        },
        "period": {
            "type": "coordinate",
            "dim": "period",
            "default": 2050,
            "required": False,
            "if": None,
            "description": "The period the main branch selects.",
        },
    }
    assert body["doc"]["inputs"] == body["inputs"]
    assert body["doc"]["steps"][:2] == [
        {
            "id": "prepare",
            "block": "stamp",
            "if": None,
            "select": {},
            "with": {"label": "prepared-${{ inputs.mode }}"},
        },
        {
            "id": "main",
            "block": "stamp",
            "if": "${{ inputs.mode == 'main' }}",
            "select": {"period": "${{ inputs.period }}"},
            "with": {"label": "main"},
        },
    ]
    catalogue = Catalogue.model_validate_json(
        (TEST_BLOCK_LIBRARY_PATH / TEST_BLOCK_LIBRARY / "catalogue.json").read_text()
    )
    assert body["blocks"] == {
        name: {"summary": block.doc, "config_schema": block.config_schema}
        for name, block in catalogue.blocks.items()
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
        f"{app_server}/v1/playbooks/{_PLAYBOOK}/validate", json={}, headers=headers
    )

    # Then the playbook can run with its own defaults as they are, and the answer
    # has the plan of that run
    assert response.status_code == 200
    assert response.json() == {
        "valid": True,
        "issues": [],
        "skipped_steps": ["alternative", "failing"],
        "skipped_inputs": [],
        "expression_inputs": {"prepare": {"label": ["mode"]}},
        "resolved_select": {"main": {"period": 2050}},
        "resolved_settings": {"prepare": {"label": "prepared-main"}, "main": {"label": "main"}},
    }


def test_validate_playbook_config_lists_every_issue_with_a_200(
    app_server: str, kc_oidc_client: KeycloakOpenID
) -> None:
    # Given the playbook switched to its alternative branch, with a setting of the
    # wrong type and a misspelt one
    headers = _auth_headers(app_server, kc_oidc_client)
    body = {
        "inputs": {"mode": "alternative"},
        "settings": {
            "prepare": {"wait_seconds": "long"},
            "alternative": {"lable": "renamed"},
        },
    }

    # When
    response = httpx2.post(
        f"{app_server}/v1/playbooks/{_PLAYBOOK}/validate",
        json=body,
        headers=headers,
    )

    # Then it is reported as data, pointing at its step and setting, next to the plan
    # of the run
    assert response.status_code == 200
    body = response.json()
    assert body["valid"] is False
    assert body["skipped_steps"] == ["main", "failing"]
    assert body["resolved_select"] == {}
    assert list(body["resolved_settings"]) == ["prepare", "alternative"]
    assert [
        (issue["code"], issue["step_path"], issue["input_path"], issue["setting_path"])
        for issue in body["issues"]
    ] == [
        ("settings.invalid", "prepare", None, ["wait_seconds"]),
        ("settings.unknown_key", "alternative", None, ["lable"]),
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
    get_response = httpx2.get(f"{app_server}/v1/playbooks/{_PLAYBOOK}")
    validate_response = httpx2.post(f"{app_server}/v1/playbooks/{_PLAYBOOK}/validate", json={})

    # Then
    assert list_response.status_code == 401
    assert get_response.status_code == 401
    assert validate_response.status_code == 401
