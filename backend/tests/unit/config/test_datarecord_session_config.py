# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import pytest

from manta.config.datarecord_session_config import datarecord_session_limits
from manta.services.datarecord_session_launcher import DatarecordSessionLimits


def test_the_session_limits_come_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    monkeypatch.setenv("DATARECORD_SESSION_MEMORY_LIMIT_MB", "6144")
    monkeypatch.setenv("DATARECORD_SESSION_CPU_LIMIT", "1.5")

    # When / Then
    assert datarecord_session_limits() == DatarecordSessionLimits(memory_mb=6144, cpus=1.5)


def test_session_limits_of_zero_are_no_limits(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    monkeypatch.setenv("DATARECORD_SESSION_MEMORY_LIMIT_MB", "0")
    monkeypatch.setenv("DATARECORD_SESSION_CPU_LIMIT", "0")

    # When / Then
    assert datarecord_session_limits().host_config() == {}


@pytest.mark.parametrize(
    ("setting", "value"),
    [
        ("DATARECORD_SESSION_MEMORY_LIMIT_MB", "-1"),
        ("DATARECORD_SESSION_CPU_LIMIT", "-1"),
        ("DATARECORD_SESSION_MEMORY_LIMIT_MB", "6g"),
        ("DATARECORD_SESSION_CPU_LIMIT", "two"),
    ],
    ids=["memory-below-zero", "cpu-below-zero", "memory-with-unit", "cpu-in-words"],
)
def test_a_session_limit_that_is_no_number_from_zero_up_is_refused(
    monkeypatch: pytest.MonkeyPatch, setting: str, value: str
) -> None:
    # Given
    monkeypatch.setenv("DATARECORD_SESSION_MEMORY_LIMIT_MB", "0")
    monkeypatch.setenv("DATARECORD_SESSION_CPU_LIMIT", "0")
    monkeypatch.setenv(setting, value)

    # When / Then
    with pytest.raises(ValueError):  # noqa: PT011
        datarecord_session_limits()
