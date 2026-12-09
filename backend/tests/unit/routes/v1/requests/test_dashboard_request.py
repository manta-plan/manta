# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import pytest
from pydantic import ValidationError

from manta.routes.v1.requests.dashboard_request import SaveDashboardRequest
from manta.routes.v1.requests.document_request import MAX_DOCUMENT_BYTES
from manta.routes.v1.requests.saved_element_request import SaveSavedElementRequest


def test_save_dashboard_request_accepts_a_name_content_and_no_version() -> None:
    # When
    request = SaveDashboardRequest(name="Overview", content={"elements": []})

    # Then
    assert request.version is None
    assert request.content == {"elements": []}


def test_save_dashboard_request_keeps_the_version() -> None:
    # When
    request = SaveDashboardRequest(name="Overview", content={}, version=2)

    # Then
    assert request.version == 2


@pytest.mark.parametrize("name", ["", "a" * 257], ids=["empty", "too_long"])
def test_save_dashboard_request_rejects_a_name_out_of_bounds(name) -> None:
    # When/Then
    with pytest.raises(ValidationError):
        SaveDashboardRequest(name=name, content={})


@pytest.mark.parametrize("name", ["a", "a" * 256], ids=["min_length", "max_length"])
def test_save_dashboard_request_accepts_a_name_within_bounds(name) -> None:
    # When
    request = SaveDashboardRequest(name=name, content={})

    # Then
    assert request.name == name


def test_save_dashboard_request_rejects_a_version_below_1() -> None:
    # When/Then
    with pytest.raises(ValidationError):
        SaveDashboardRequest(name="Overview", content={}, version=0)


@pytest.mark.parametrize("content", [[], "text", 3, None], ids=["list", "str", "int", "null"])
def test_save_dashboard_request_rejects_content_that_is_not_an_object(content) -> None:
    # When/Then
    with pytest.raises(ValidationError):
        SaveDashboardRequest(name="Overview", content=content)


def test_save_dashboard_request_requires_content() -> None:
    # When/Then
    with pytest.raises(ValidationError):
        SaveDashboardRequest(name="Overview")


def test_save_dashboard_request_rejects_content_over_1_mib() -> None:
    # Given
    content = {"blob": "x" * MAX_DOCUMENT_BYTES}

    # When/Then
    with pytest.raises(ValidationError, match="over the limit"):
        SaveDashboardRequest(name="Overview", content=content)


def test_save_dashboard_request_accepts_content_of_exactly_1_mib() -> None:
    # Given a compact document of {"b":"<x...>"}, 8 bytes of structure around the text
    content = {"b": "x" * (MAX_DOCUMENT_BYTES - 8)}

    # When
    request = SaveDashboardRequest(name="Overview", content=content)

    # Then
    assert request.content == content


def test_save_dashboard_request_counts_bytes_not_characters() -> None:
    # Given
    content = {"b": "é" * (MAX_DOCUMENT_BYTES // 2)}

    # When/Then
    with pytest.raises(ValidationError, match="over the limit"):
        SaveDashboardRequest(name="Overview", content=content)


@pytest.mark.parametrize("title", ["", "a" * 257], ids=["empty", "too_long"])
def test_save_saved_element_request_rejects_a_title_out_of_bounds(title) -> None:
    # When/Then
    with pytest.raises(ValidationError):
        SaveSavedElementRequest(title=title, content={})


def test_save_saved_element_request_accepts_a_title_and_object_content() -> None:
    # When
    request = SaveSavedElementRequest(title="Load curve", content={"kind": "chart"})

    # Then
    assert (request.title, request.content) == ("Load curve", {"kind": "chart"})


@pytest.mark.parametrize("content", [[], "text", None], ids=["list", "str", "null"])
def test_save_saved_element_request_rejects_content_that_is_not_an_object(content) -> None:
    # When/Then
    with pytest.raises(ValidationError):
        SaveSavedElementRequest(title="Load curve", content=content)


def test_save_saved_element_request_rejects_content_over_1_mib() -> None:
    # When/Then
    with pytest.raises(ValidationError, match="over the limit"):
        SaveSavedElementRequest(title="Load curve", content={"b": "x" * MAX_DOCUMENT_BYTES})


@pytest.mark.parametrize(
    "content",
    [{"note": "a\x00b"}, {"a\x00b": 1}, {"tabs": [{"items": ["\x00"]}]}],
    ids=["string", "key", "nested_in_list"],
)
def test_save_dashboard_request_rejects_a_nul_character_anywhere_in_the_content(content) -> None:
    # When/Then
    with pytest.raises(ValidationError, match="U\\+0000"):
        SaveDashboardRequest(name="Overview", content=content)
