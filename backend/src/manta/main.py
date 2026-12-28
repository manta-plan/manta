# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import asyncio
import logging
import signal
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from uuid import UUID

import uvicorn
from anyio import to_thread
from fastapi import FastAPI
from sqlalchemy.orm import Session

from manta.config.app_config import (
    app_host,
    app_port,
    app_workers,
    forwarded_allow_ips,
    request_threads,
)
from manta.config.block_library_config import block_catalogue, block_playbooks
from manta.config.database_config import get_engine
from manta.config.datarecord_session_config import (
    datarecord_session_limits,
    datarecord_session_sweep_enabled,
)
from manta.config.example_data_config import example_data_seed_enabled, example_data_stores
from manta.config.keycloak_config import get_keycloak_openid, well_known
from manta.config.logging_config import configure_logging
from manta.config.s3_config import get_s3_client, s3_bucket_name
from manta.error_handlers import add_error_handlers
from manta.instance_headers import InstanceHeadersMiddleware
from manta.migrations.runner import run_migrations
from manta.routes.v1 import router as v1_router
from manta.services.datarecord_session_service import run_datarecord_session_sweeps
from manta.services.example_data_service import ExampleDataService
from manta.services.instance_service import read_instance_id
from manta.services.playbook_service import check_playbooks_fit_instance
from manta.services.run_service import ensure_prefect_ready
from manta.services.s3_file_storage_service import S3FileStorageService
from manta.services.worker_state import (
    shared_worker_state,
    started_inside_shared_worker_state,
)

logger = logging.getLogger(__name__)

BANNER = r"""
 __  __     _    _   _  _____  _
|  \/  |   / \  | \ | ||_   _|/ \
| |\/| |  / _ \ |  \| |  | | / _ \
| |  | | / ___ \| |\  |  | |/ ___ \
|_|  |_|/_/   \_\_| \_|  |_/_/   \_\
"""


@asynccontextmanager
async def serve_as_worker(app: FastAPI) -> AsyncIterator[None]:
    """Runs what one worker needs while it serves: its share of the request threads,
    the ID of the instance, and the sweep of unused datarecord sessions.

    A worker that `main` started finds the database, the bucket and Prefect prepared.
    An app that something else serves, such as `uvicorn --reload`, prepares them here.
    """
    if not started_inside_shared_worker_state():
        await asyncio.to_thread(prepare)
    to_thread.current_default_thread_limiter().total_tokens = request_threads()
    app.state.instance_id = await asyncio.to_thread(_read_instance_id)
    sweeps = (
        asyncio.create_task(run_datarecord_session_sweeps())
        if datarecord_session_sweep_enabled()
        else None
    )
    yield
    if sweeps is not None:
        sweeps.cancel()
        with suppress(asyncio.CancelledError):
            await sweeps


def _read_instance_id() -> UUID:
    with Session(get_engine()) as db:
        return read_instance_id(db)


def prepare() -> None:
    """Brings the database, the bucket, the example data and Prefect to the state every
    worker expects. It runs once, before the workers start, because two workers that
    migrate or seed at the same time would collide."""
    logger.info("Running database migrations...")
    run_migrations()
    logger.info("Ensuring S3 bucket exists...")
    S3FileStorageService(client=get_s3_client(), bucket=s3_bucket_name()).ensure_bucket_exists()
    if example_data_seed_enabled():
        logger.info("Seeding example data...")
        with Session(get_engine()) as db:
            example_data = ExampleDataService(db, get_s3_client(), s3_bucket_name())
            example_data.seed(example_data_stores())
            example_data.ensure_admin_project(
                idp_source=well_known(get_keycloak_openid())["issuer"]
            )
    logger.info("Loading block libraries...")
    check_playbooks_fit_instance(block_playbooks(), block_catalogue())
    logger.info("Ensuring Prefect is ready...")
    ensure_prefect_ready()
    logger.info("Datarecord session limits: %s", datarecord_session_limits())
    # The process that starts several workers serves no request, so it keeps no connection.
    get_engine().dispose()


def create_app() -> FastAPI:
    configure_logging()
    app = FastAPI(title="Manta", lifespan=serve_as_worker)
    app.add_middleware(InstanceHeadersMiddleware)
    add_error_handlers(app)
    app.include_router(v1_router)
    return app


app = create_app()


def _exit(*_: object) -> None:
    """Ends the process as a return from `main` does. With one worker, uvicorn shuts
    down on SIGTERM and then sends the signal again, which would end the process
    before `main` removes the directory its workers share."""
    raise SystemExit(0)


def main():
    print(BANNER, flush=True)
    logger.info("Manta starting up with %d worker(s)...", app_workers())
    signal.signal(signal.SIGTERM, _exit)
    prepare()
    with shared_worker_state():
        uvicorn.run(
            "manta.main:app",
            host=app_host(),
            port=app_port(),
            workers=app_workers(),
            proxy_headers=True,
            forwarded_allow_ips=forwarded_allow_ips(),
        )
