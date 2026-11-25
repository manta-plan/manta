# SPDX-FileCopyrightText: 2026 Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Make this stack able to run playbooks: create its work pools, register its deployments.

    python -m runner.deploy

Run as the one-shot `playbooks-provision` service in compose, before the workers
start. Running it again is harmless — pools and deployments are created or
updated, never duplicated, which is also how an image or wiring change rolls out.

Two kinds of pool, because the two kinds of work want different things:

- **docker**, for blocks. Each step gets its own throwaway container, with the
  pool's job template carrying the image, network and environment those
  containers need.
- **process**, for the playbook orchestration flow. `run_playbook` blocks for
  the whole playbook, so it runs inside a long-lived worker rather than in a
  container that would idle for hours waiting on its steps. This pool carries
  the limit on how many playbook runs go at once.

This is the local apply layer: `playbook` works out *what* a playbook needs, and
this file decides *how* it exists here. A Kubernetes-based apply layer is the
same seam, changing the pool's type rather than anything above it.
"""

import logging

from prefect.client.orchestration import get_client
from prefect.client.schemas.actions import WorkPoolCreate, WorkPoolUpdate
from prefect.exceptions import ObjectAlreadyExists
from prefect.runner.storage import LocalStorage
from prefect.types.entrypoint import EntrypointType

from runner import config
from runner.flows import BLOCK_FLOW_NAME, PLAYBOOK_FLOW_NAME, run_block, run_playbook

logging.basicConfig(level=logging.INFO, format="%(message)s")
logger = logging.getLogger(__name__)

CODE_PATH = "/app"
"""Where the worker already has this package; matches the WORKDIR both
`docker/runner-image.Dockerfile` and `docker/block-image.Dockerfile`'s
`block-prefect-runtime` stage set, since both deployments below use it.

Prefect's default storage step copies a deployment's whole working directory
before every run. Pointing it at a directory that is already there makes starting
a run a `cd` rather than a copy.
"""


def docker_job_template() -> dict:
    """A docker work pool's job template: each job is a container running a block.

    The network and environment become defaults for every job the pool runs. The
    image deliberately does not: it is a property of the *step's* environment, not
    of the pool, so every run supplies its own (see PrefectBlockRunner).
    """
    from prefect_docker.worker import DockerWorker

    template = DockerWorker.get_default_base_job_template()
    defaults = {
        # Images are built locally and never pushed, so a `latest` tag must not
        # send the worker to a registry first.
        "image_pull_policy": "Never",
        # Job containers are throwaway by design; their logs live in Prefect.
        "auto_remove": True,
        "env": config.job_environment(),
        "networks": [config.docker_network()],
    }
    variables = template["variables"]["properties"]
    for key, value in defaults.items():
        variables[key]["default"] = value
    return template


def ensure_docker_pool(name: str, base_job_template: dict) -> None:
    """Create the docker work pool `name`, or bring it up to date.

    An existing pool is updated rather than left alone: the template carries the
    image and wiring, and re-provisioning is how changes to those roll out.
    """
    create = WorkPoolCreate(name=name, type="docker", base_job_template=base_job_template)
    with get_client(sync_client=True) as client:
        try:
            client.create_work_pool(create)
            logger.info("Created work pool %r", name)
        except ObjectAlreadyExists:
            client.update_work_pool(
                work_pool_name=name, work_pool=WorkPoolUpdate(base_job_template=base_job_template)
            )
            logger.info("Updated work pool %r", name)


def ensure_process_pool(name: str, concurrency_limit: int) -> None:
    """Create the process work pool `name`, or bring its concurrency limit up to date.

    At most `concurrency_limit` of the pool's flow runs are active at once; further
    ones stay queued in Prefect until a slot frees up. An existing pool is updated
    too, because re-provisioning is how a changed limit rolls out.
    """
    with get_client(sync_client=True) as client:
        try:
            client.create_work_pool(
                WorkPoolCreate(name=name, type="process", concurrency_limit=concurrency_limit)
            )
            logger.info("Created work pool %r, limited to %d runs at once", name, concurrency_limit)
        except ObjectAlreadyExists:
            client.update_work_pool(
                work_pool_name=name, work_pool=WorkPoolUpdate(concurrency_limit=concurrency_limit)
            )
            logger.info("Updated work pool %r, limited to %d runs at once", name, concurrency_limit)


def deploy(flow, name: str, pool: str) -> str:
    """Create or update one of the two deployments a playbook run is made of."""
    deployment = flow.to_deployment(
        name=name,
        work_pool_name=pool,
        # Record `runner.flows:<flow>` rather than a file path: whatever runs it
        # finds the flow by importing it from its own installed packages.
        entrypoint_type=EntrypointType.MODULE_PATH,
    )
    deployment.storage = LocalStorage(path=CODE_PATH)
    deployment_id = str(deployment.apply())
    logger.info("Deployed %s/%s onto pool %r", name, name, pool)
    return deployment_id


def main() -> None:
    # Before anything is touched: a deploy with timeouts that cannot work stops
    # here, and the workers, which wait for this to succeed, never start.
    config.check_timeouts()

    blocks_pool = config.blocks_pool()
    ensure_docker_pool(blocks_pool, docker_job_template())
    deploy(run_block, BLOCK_FLOW_NAME, blocks_pool)

    playbooks_pool = config.playbooks_pool()
    ensure_process_pool(playbooks_pool, config.max_concurrent_playbook_runs())
    deploy(run_playbook, PLAYBOOK_FLOW_NAME, playbooks_pool)


if __name__ == "__main__":
    main()
