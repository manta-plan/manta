# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from sqlalchemy import Engine, func, select
from sqlalchemy.orm import Session

from manta.entities import Instance
from manta.services.instance_service import read_instance_id


def test_the_migrations_create_one_instance(db_engine: Engine) -> None:
    # Given a database that the migrations prepared
    with Session(db_engine) as db:
        # When
        instances = db.scalar(select(func.count()).select_from(Instance))
        instance_id = read_instance_id(db)

        # Then
        assert instances == 1, "the migrations create the instance once, and nothing else does"
        assert instance_id.version == 4, "the ID is a random UUID"
