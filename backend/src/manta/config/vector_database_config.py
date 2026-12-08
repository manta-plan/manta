# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The vector database: a Postgres with pgvector that holds only the chat's docs
index (`doc_chunks`), apart from the app database. Its content is regenerated from
the docs by `manta-ingest-docs`, so it holds nothing that a backup must keep."""

import os
from collections.abc import Generator
from functools import lru_cache

from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

VECTOR_CONNECT_TIMEOUT_SECONDS = 3
"""How long a connection to the vector database may take. It can run on another
host, so when that host is down the chat's docs search fails within seconds
instead of using up the whole chat timeout."""


def vector_database_url() -> str:
    load_dotenv()
    user = os.environ["VECTOR_POSTGRES_USER"]
    password = os.environ["VECTOR_POSTGRES_PASSWORD"]
    host = os.environ.get("VECTOR_POSTGRES_HOST", "localhost")
    port = os.environ["VECTOR_POSTGRES_PORT"]
    db = os.environ["VECTOR_POSTGRES_DB"]
    return f"postgresql+psycopg://{user}:{password}@{host}:{port}/{db}"


@lru_cache
def get_vector_engine() -> Engine:
    return create_engine(
        vector_database_url(), connect_args={"connect_timeout": VECTOR_CONNECT_TIMEOUT_SECONDS}
    )


def get_vector_db_session() -> Generator[Session]:
    session = sessionmaker(bind=get_vector_engine())()
    try:
        yield session
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
