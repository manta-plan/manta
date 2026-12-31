# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import os
from collections.abc import Generator
from functools import lru_cache

from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from manta.config.app_config import request_threads

HEALTH_TIMEOUT_SECONDS = 3
HEALTH_CONNECT_SECONDS = 2

SWEEP_CONNECTIONS = 1
"""The connections a worker uses outside its request threads: the sweep of unused
datarecord sessions has one."""


def database_url() -> str:
    load_dotenv()
    user = os.environ["POSTGRES_USER"]
    password = os.environ["POSTGRES_PASSWORD"]
    host = os.environ.get("POSTGRES_HOST", "localhost")
    port = os.environ["POSTGRES_PORT"]
    db = os.environ["POSTGRES_DB"]
    return f"postgresql+psycopg://{user}:{password}@{host}:{port}/{db}"


@lru_cache
def get_engine() -> Engine:
    """The engine of this worker, with a connection for each thread it runs requests on.

    A request keeps its connection while it waits on Keycloak, S3 or Docker. With fewer
    connections than threads, the requests that overlap run out of them, and each
    further request fails after 30 seconds. Half of the connections stay open between
    requests.
    """
    threads = request_threads()
    kept_open = max(threads // 2, 1)
    return create_engine(
        database_url(),
        pool_size=kept_open,
        max_overflow=threads - kept_open + SWEEP_CONNECTIONS,
    )


@lru_cache
def get_health_engine() -> Engine:
    query_ms = (HEALTH_TIMEOUT_SECONDS - HEALTH_CONNECT_SECONDS) * 1000
    return create_engine(
        database_url(),
        poolclass=NullPool,
        connect_args={
            "connect_timeout": HEALTH_CONNECT_SECONDS,
            "options": f"-c statement_timeout={query_ms}",
            "tcp_user_timeout": HEALTH_TIMEOUT_SECONDS * 1000,
            "keepalives_idle": HEALTH_TIMEOUT_SECONDS,
            "keepalives_interval": 1,
            "keepalives_count": 3,
        },
    )


def get_db_session() -> Generator[Session]:
    session = sessionmaker(bind=get_engine())()
    try:
        yield session
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
