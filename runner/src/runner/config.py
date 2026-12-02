# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""How this runtime reaches the things it drives: the images blocks execute in,
the network their containers join, and the object store as they see it.

Values come from the environment (and the app's `.env`), never from code. Only
the provisioner reads most of this: once the work pool's job template carries it,
every block run inherits it without anything here being consulted again.
"""

import os

from dotenv import load_dotenv


class UnknownEnvironmentError(Exception):
    """Raised when a block needs an environment this installation has no image for."""


class InvalidTimeoutsError(Exception):
    """Raised when the playbook timeout leaves no room for a block to reach its own."""


class InvalidHeartbeatError(Exception):
    """Raised when the heartbeat settings could end a playbook run that is still alive."""


MIN_HEARTBEAT_SECONDS = 30
"""The shortest heartbeat interval Prefect accepts: its
`PREFECT_FLOWS_HEARTBEAT_FREQUENCY` setting refuses anything below it."""

MIN_HEARTBEATS_PER_TIMEOUT = 3
"""How many heartbeat intervals the heartbeat timeout has to span at least, so that
one late heartbeat does not end a run."""


def exec_images() -> dict[str, str]:
    """Each block environment's execution image, from `MANTA_ENV_IMAGES`.

    Written as `pypsa=block-prefect-runtime:pypsa,other=block-prefect-runtime:other`.
    A block declares the environment it needs as a name; this is where a name
    becomes an image, so two frameworks that could never share a virtualenv can
    appear in one playbook.

    Deliberately not read from the catalogue, even though `EnvironmentSpec.image`
    exists there: the catalogue describes what a *block* needs and stays
    orchestration-agnostic, so any image it names is the bare environment image a
    block author publishes. A work pool needs the execution image derived from
    it, and that derivation belongs to whatever deploys this runtime, not to the
    block library.

    TODO(post-MVP): this whole function is a build-time shortcut, and it's a
    real limitation, not just a stopgap detail: every block environment has to
    be baked into an image maintained *here*, in this repo, so a third-party
    author adding a new modelling framework (Calliope, say) cannot do it without
    a PR against this codebase and a rebuild of its images. One possible
    direction — not a decision — is per-step, run-time resolution instead: a
    playbook names the blocks it needs and its container fetches exactly those
    from whichever library publishes them (see `MantaBlock.MANIFEST` /
    `EnvironmentSpec.manifest` / `.image`, unused today), so the targeted
    library could change per run with no image rebuild. That would need real
    design work of its own — a fetch mechanism, and a cached or prebuilt
    environment layer underneath it, since installing a solver stack from
    scratch at container start takes minutes, not seconds. `exec_image()`
    staying the single place a declared environment becomes something concrete
    is what would keep that change to one function plus a fetch step, whichever
    direction it ends up taking. See the TODO on `docker/block-image.Dockerfile`
    for the same limitation one level earlier: that file, not just this name
    mapping, is what should move to the library's own repo once it exists.
    """
    load_dotenv()
    raw = os.environ.get("MANTA_ENV_IMAGES", "")
    return dict(
        entry.split("=", 1) for entry in (part.strip() for part in raw.split(",")) if "=" in entry
    )


def exec_image(env: str) -> str:
    """The image a block declaring environment `env` executes in.

    A thin layer over that environment's bare blocks image: what a block author
    tests against, plus the Prefect the work pool needs in order to report the
    run's state (see docker/block-image.Dockerfile). Block authors neither
    build nor name it.
    """
    images = exec_images()
    if env not in images:
        raise UnknownEnvironmentError(
            f"no execution image for environment {env!r}: add it to MANTA_ENV_IMAGES "
            f"(configured: {sorted(images) or 'none'})"
        )
    return images[env]


def blocks_pool() -> str:
    """The docker work pool block runs are dispatched to."""
    load_dotenv()
    return os.environ.get("MANTA_BLOCKS_POOL", "manta-blocks")


def playbooks_pool() -> str:
    """The process work pool the playbook orchestration flow runs on."""
    load_dotenv()
    return os.environ.get("MANTA_PLAYBOOKS_POOL", "manta-playbooks")


def max_concurrent_playbook_runs() -> int:
    """How many playbook runs execute at once, from `MANTA_MAX_CONCURRENT_PLAYBOOK_RUNS`.

    Becomes the concurrency limit of the playbooks pool. A run submitted beyond it
    is still accepted: it waits in Prefect as `SCHEDULED` until a slot frees up.
    The blocks pool gets no limit of its own.
    """
    load_dotenv()
    return int(os.environ.get("MANTA_MAX_CONCURRENT_PLAYBOOK_RUNS", "20"))


def block_timeout_seconds() -> int:
    """How long one block may run, from `MANTA_BLOCK_TIMEOUT_SECONDS`.

    The timeout of the `run-block` flow. It is read where that flow executes, in
    the block's own container, which is why `job_environment` passes it on.
    """
    load_dotenv()
    return int(os.environ.get("MANTA_BLOCK_TIMEOUT_SECONDS", "3600"))


def playbook_timeout_seconds() -> int:
    """How long a whole playbook run may take, from `MANTA_PLAYBOOK_TIMEOUT_SECONDS`.

    The timeout of the `run-playbook` flow. It is read where that flow executes,
    in the playbook worker. It covers every step of the playbook, so it has to be
    larger than the block timeout (see `check_timeouts`).
    """
    load_dotenv()
    return int(os.environ.get("MANTA_PLAYBOOK_TIMEOUT_SECONDS", "10800"))


def check_timeouts() -> None:
    """Refuse a playbook timeout that is not larger than the block timeout.

    With one that is not, a block could never reach its own timeout: the playbook
    run would always time out first, and report the wrong thing.
    """
    block, playbook = block_timeout_seconds(), playbook_timeout_seconds()
    if playbook <= block:
        raise InvalidTimeoutsError(
            f"MANTA_PLAYBOOK_TIMEOUT_SECONDS ({playbook}) must be larger than "
            f"MANTA_BLOCK_TIMEOUT_SECONDS ({block}): it covers all of a playbook's steps"
        )


def playbook_heartbeat_seconds() -> int:
    """How often a playbook run reports that its process is alive, and which step it
    is waiting for, from `MANTA_PLAYBOOK_HEARTBEAT_SECONDS`."""
    load_dotenv()
    return int(os.environ.get("MANTA_PLAYBOOK_HEARTBEAT_SECONDS", "30"))


def playbook_heartbeat_timeout_seconds() -> int:
    """How long a playbook run may stay silent before Prefect ends it as crashed and
    cancels its step, from `MANTA_PLAYBOOK_HEARTBEAT_TIMEOUT_SECONDS`.

    Unrelated to the playbook and block timeouts, which end a run that is alive.
    """
    load_dotenv()
    return int(os.environ.get("MANTA_PLAYBOOK_HEARTBEAT_TIMEOUT_SECONDS", "300"))


def check_heartbeat() -> None:
    """Refuse heartbeat settings under which a run that is alive could be ended: an
    interval Prefect does not accept, or a timeout that spans too few intervals."""
    interval, timeout = playbook_heartbeat_seconds(), playbook_heartbeat_timeout_seconds()
    if interval < MIN_HEARTBEAT_SECONDS:
        raise InvalidHeartbeatError(
            f"MANTA_PLAYBOOK_HEARTBEAT_SECONDS ({interval}) must be at least "
            f"{MIN_HEARTBEAT_SECONDS}: Prefect sends no heartbeat more often than that"
        )
    if timeout < MIN_HEARTBEATS_PER_TIMEOUT * interval:
        raise InvalidHeartbeatError(
            f"MANTA_PLAYBOOK_HEARTBEAT_TIMEOUT_SECONDS ({timeout}) must be at least "
            f"{MIN_HEARTBEATS_PER_TIMEOUT} times MANTA_PLAYBOOK_HEARTBEAT_SECONDS ({interval}): "
            "a single late heartbeat must not end a run that is alive"
        )


def docker_network() -> str:
    """The compose network block containers join, so they can reach object storage."""
    load_dotenv()
    return os.environ.get("MANTA_DOCKER_NETWORK", "manta_default")


def s3_endpoint() -> str:
    """The object store's address as seen from inside a container.

    Containers reach SeaweedFS by service name on the stack's network, unlike a
    process outside it, which would use the published host port instead.
    """
    load_dotenv()
    return os.environ.get("MANTA_JOB_S3_ENDPOINT", "http://seaweedfs:8333")


def s3_credentials() -> tuple[str, str]:
    load_dotenv()
    return os.environ["S3_ACCESS_KEY"], os.environ["S3_SECRET_KEY"]


def prefect_api_url() -> str:
    """The Prefect API as a block container reaches it, to report its own state."""
    load_dotenv()
    return os.environ.get("PREFECT_API_URL", "http://prefect-server:4200/api")


def block_loggers() -> str:
    """Which loggers inside a block container ship to the Prefect API.

    Prefect captures its own loggers and, with `log_prints`, anything printed;
    a modelling framework's own output is neither, so it must be named. Which
    names those are is a property of the installed block library, not of this
    runtime, so it is configuration rather than a constant here.
    """
    load_dotenv()
    return os.environ.get("MANTA_BLOCK_LOGGERS", "playbook_library")


def block_sources() -> str:
    """Which block library modules a job container should import, e.g. `playbook_library`.

    Passed to every job container as `MANTA_BLOCK_SOURCES` (see
    `job_environment`), which is exactly the environment variable
    `playbook.blocks.registry.load_block_sources` reads by default. Without it, a
    freshly started container has nothing importing the library that actually
    registers the block being asked for, and `run_block` fails with
    `BlockNotRegisteredError`.
    """
    load_dotenv()
    return os.environ.get("MANTA_BLOCK_SOURCES", "playbook_library")


def job_environment() -> dict[str, str]:
    """The environment every block container is started with.

    How to reach the Prefect API (the flow run reports its own state and ships
    its logs), which block library to import before looking anything up, how long
    the block may run, and how to reach the object store (blocks read and write
    records through the standard AWS_* variables). Nothing else: a container that
    runs modelling code —
    eventually third-party code — gets no route to the app database or the
    identity provider.
    """
    access_key, secret_key = s3_credentials()
    return {
        "PREFECT_API_URL": prefect_api_url(),
        "PREFECT_LOGGING_EXTRA_LOGGERS": block_loggers(),
        "MANTA_BLOCK_SOURCES": block_sources(),
        "MANTA_BLOCK_TIMEOUT_SECONDS": str(block_timeout_seconds()),
        "AWS_ACCESS_KEY_ID": access_key,
        "AWS_SECRET_ACCESS_KEY": secret_key,
        "AWS_ENDPOINT_URL": s3_endpoint(),
    }
