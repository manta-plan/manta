# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from docker import DockerClient
from docker.errors import NotFound

from manta.config.s3_config import S3Credential
from manta.services.datarecord_session_launcher import (
    DatarecordSessionLimits,
    DatarecordSessionSpec,
    DockerDatarecordSessionLauncher,
)

LIMIT_ARGUMENTS = {"mem_limit", "memswap_limit", "nano_cpus"}


def _spec() -> DatarecordSessionSpec:
    return DatarecordSessionSpec(
        session_uuid=uuid4(),
        user_uuid=uuid4(),
        project_uuid=uuid4(),
        store_root="s3://manta/project/",
        s3_credential=S3Credential(key_id="key", secret="secret"),  # noqa: S106
        quack_token="quack-token",  # noqa: S106
        api_secret="api-secret",  # noqa: S106
    )


def _started_with(limits: DatarecordSessionLimits | None) -> dict:
    """The arguments a launcher with `limits` hands Docker when it starts a session."""
    client = MagicMock()
    arguments = {} if limits is None else {"limits": limits}
    launcher = DockerDatarecordSessionLauncher(
        client, image="session", network="manta_default", s3_endpoint="http://s3", **arguments
    )
    launcher.start(_spec())
    return client.containers.run.call_args.kwargs


def test_limits_of_zero_are_no_limits() -> None:
    # Given
    limits = DatarecordSessionLimits(memory_mb=0, cpus=0)

    # When / Then
    assert limits.host_config() == {}
    assert DatarecordSessionLimits() == limits, "no limits is the default"


def test_a_memory_limit_is_given_to_docker_in_bytes_and_leaves_no_swap() -> None:
    # Given
    limits = DatarecordSessionLimits(memory_mb=6144)

    # When
    config = limits.host_config()

    # Then
    assert config == {"mem_limit": 6144 * 1024 * 1024, "memswap_limit": 6144 * 1024 * 1024}


@pytest.mark.parametrize(
    ("cpus", "nano_cpus"),
    [(2, 2_000_000_000), (1.5, 1_500_000_000), (0.1, 100_000_000)],
    ids=["whole", "fraction", "tenth"],
)
def test_a_cpu_limit_is_given_to_docker_in_billionths_of_a_cpu(cpus: float, nano_cpus: int) -> None:
    # Given
    limits = DatarecordSessionLimits(cpus=cpus)

    # When / Then
    assert limits.host_config() == {"nano_cpus": nano_cpus}


@pytest.mark.parametrize("limits", [{"memory_mb": -1}, {"cpus": -0.5}], ids=["memory", "cpu"])
def test_a_limit_below_zero_is_refused(limits: dict) -> None:
    # When / Then
    with pytest.raises(ValueError, match="must not be below zero"):
        DatarecordSessionLimits(**limits)


@pytest.mark.parametrize("limits", [None, DatarecordSessionLimits()], ids=["not-given", "zero"])
def test_a_session_container_starts_without_limits_by_default(
    limits: DatarecordSessionLimits | None,
) -> None:
    # When
    arguments = _started_with(limits)

    # Then
    assert not LIMIT_ARGUMENTS & set(arguments), "zero must not reach Docker as a limit"


def test_a_session_container_starts_with_the_limits_of_its_launcher() -> None:
    # When
    arguments = _started_with(DatarecordSessionLimits(memory_mb=6144, cpus=2))

    # Then: beside what a session container is started with anyway
    assert arguments["mem_limit"] == 6144 * 1024 * 1024
    assert arguments["memswap_limit"] == 6144 * 1024 * 1024
    assert arguments["nano_cpus"] == 2_000_000_000
    assert arguments["network"] == "manta_default"
    assert arguments["detach"] is True


def test_a_container_removed_while_the_sessions_are_listed_does_not_fail_the_listing() -> None:
    # Given a container that is gone once Docker has listed it
    client = DockerClient(version="1.41")
    client.api = MagicMock()
    client.api.containers.return_value = [{"Id": "kept"}, {"Id": "removed"}]
    client.api.inspect_container.side_effect = NotFound("No such container")
    launcher = DockerDatarecordSessionLauncher(
        client, image="session", network="manta_default", s3_endpoint="http://s3"
    )

    # When / Then
    assert launcher.list() == {"kept", "removed"}, "stop() copes with a container that is gone"
