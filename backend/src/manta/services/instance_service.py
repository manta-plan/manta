# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from manta.config.database_config import get_health_engine
from manta.entities import Instance


def check_database() -> None:
    with get_health_engine().connect() as connection:
        connection.execute(select(1))


def read_instance_id(db: Session) -> UUID:
    """The ID of this instance, which a migration created together with the database."""
    return db.execute(select(Instance.uuid)).scalar_one()
