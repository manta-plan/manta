# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from manta.entities.base import Base


class Instance(Base):
    """The one row that names this instance. Its `uuid` is made with the database, so it
    changes when the data is reset and at no other deployment."""

    __tablename__ = "instances"
