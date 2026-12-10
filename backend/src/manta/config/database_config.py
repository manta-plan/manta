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

POOL_SIZE = 20
"""How many connections the engine keeps open between requests."""

MAX_OVERFLOW = 20
"""How many more connections the engine opens under load. With `POOL_SIZE` that is one
for each of the 40 threads Starlette runs the routes on. A request keeps its connection
while it waits on Keycloak, S3 or Docker, so SQLAlchemy's default of 15 ran out once more
than 15 such requests overlapped, and each further request failed after 30 seconds."""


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
    return create_engine(database_url(), pool_size=POOL_SIZE, max_overflow=MAX_OVERFLOW)


def get_db_session() -> Generator[Session]:
    session = sessionmaker(bind=get_engine())()
    try:
        yield session
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
