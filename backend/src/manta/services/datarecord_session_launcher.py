# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import logging
from dataclasses import dataclass
from typing import Protocol
from uuid import UUID, uuid4

from docker import DockerClient
from docker.errors import NotFound

from manta.config.s3_config import S3_REGION, S3Credential

logger = logging.getLogger(__name__)

DATARECORD_SESSION_API_PORT = 8080
DATARECORD_SESSION_QUACK_PORT = 9494
DATARECORD_SESSION_LABEL = "manta.datarecord-session"

NO_LIMIT = 0
"""The value of a limit on a session's container that switches the limit off."""

BYTES_PER_MB = 1024 * 1024
NANO_CPUS_PER_CPU = 1_000_000_000
"""Docker takes a CPU limit in billionths of a CPU."""


@dataclass(frozen=True)
class DatarecordSessionSpec:
    session_uuid: UUID
    user_uuid: UUID
    project_uuid: UUID
    store_root: str
    s3_credential: S3Credential
    quack_token: str
    api_secret: str


@dataclass(frozen=True)
class DatarecordSessionLimits:
    """The most memory, in MiB, and the most CPUs one session's container may use.
    Zero is no limit.

    DuckDB reads both from its container: it keeps its own memory under the limit
    by moving data to temporary files, and starts one thread per CPU. A session
    past the memory limit all the same is killed, and restarted when it is next used.
    """

    memory_mb: int = NO_LIMIT
    cpus: float = NO_LIMIT

    def __post_init__(self) -> None:
        if self.memory_mb < 0 or self.cpus < 0:
            raise ValueError(
                f"A datarecord session limit must not be below zero, {NO_LIMIT} is no limit: "
                f"memory_mb={self.memory_mb}, cpus={self.cpus:g}"
            )

    def host_config(self) -> dict[str, int]:
        """The limits as Docker takes them, without the ones that are off.

        The swap limit is the memory limit, which leaves the container no swap.
        Docker would otherwise allow it as much swap as memory.
        """
        config: dict[str, int] = {}
        if self.memory_mb != NO_LIMIT:
            config["mem_limit"] = config["memswap_limit"] = self.memory_mb * BYTES_PER_MB
        if self.cpus != NO_LIMIT:
            config["nano_cpus"] = round(self.cpus * NANO_CPUS_PER_CPU)
        return config


@dataclass(frozen=True)
class DatarecordSessionInstance:
    ref: str
    endpoint: str


class DatarecordSessionLauncher(Protocol):
    def start(self, spec: DatarecordSessionSpec) -> DatarecordSessionInstance: ...

    def stop(self, ref: str) -> None: ...

    def list(self) -> set[str]: ...


class DockerDatarecordSessionLauncher:
    def __init__(
        self,
        client: DockerClient,
        image: str,
        network: str,
        s3_endpoint: str,
        limits: DatarecordSessionLimits = DatarecordSessionLimits(),
    ) -> None:
        self.client = client
        self.image = image
        self.network = network
        self.s3_endpoint = s3_endpoint
        self.limits = limits

    def start(self, spec: DatarecordSessionSpec) -> DatarecordSessionInstance:
        name = f"datarecord-session-{uuid4()}"
        container = self.client.containers.run(
            self.image,
            name=name,
            detach=True,
            network=self.network,
            labels=_labels(spec),
            environment=self._environment(spec),
            **self.limits.host_config(),
        )
        logger.info("Started datarecord session %s as container %s", spec.session_uuid, name)
        return DatarecordSessionInstance(ref=container.id, endpoint=name)

    def stop(self, ref: str) -> None:
        try:
            self.client.containers.get(ref).remove(force=True)
        except NotFound:
            logger.info("Datarecord session container %s is already gone", ref)
            return
        logger.info("Removed datarecord session container %s", ref)

    def list(self) -> set[str]:
        """The containers of all sessions, running or not.

        The listing is sparse: Docker is not asked about each container again, which
        would fail for one that another process removes in the meantime.
        """
        containers = self.client.containers.list(
            all=True,
            sparse=True,
            filters={"label": f"{DATARECORD_SESSION_LABEL}.session", "network": self.network},
        )
        return {container.id for container in containers}

    def _environment(self, spec: DatarecordSessionSpec) -> dict[str, str]:
        return {
            "DATARECORD_SESSION_STORE_ROOT": spec.store_root,
            "DATARECORD_SESSION_S3_KEY_ID": spec.s3_credential.key_id,
            "DATARECORD_SESSION_S3_SECRET": spec.s3_credential.secret,
            "DATARECORD_SESSION_S3_ENDPOINT": self.s3_endpoint,
            "DATARECORD_SESSION_S3_REGION": S3_REGION,
            "DATARECORD_SESSION_QUACK_TOKEN": spec.quack_token,
            "DATARECORD_SESSION_API_SECRET": spec.api_secret,
        }


def _labels(spec: DatarecordSessionSpec) -> dict[str, str]:
    return {
        f"{DATARECORD_SESSION_LABEL}.session": str(spec.session_uuid),
        f"{DATARECORD_SESSION_LABEL}.user": str(spec.user_uuid),
        f"{DATARECORD_SESSION_LABEL}.project": str(spec.project_uuid),
    }
