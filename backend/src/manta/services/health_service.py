# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from concurrent.futures import Future
from threading import Lock
from time import monotonic

from sqlalchemy import select
from sqlalchemy.exc import DBAPIError

from manta.config.database_config import HEALTH_TIMEOUT_SECONDS, get_health_engine


class HealthService:
    def __init__(self) -> None:
        self._lock = Lock()
        self._pending: Future[bool] | None = None

    def database_ready(self) -> bool:
        with self._lock:
            if self._pending is None or self._pending.done():
                self._pending = Future()
                start_check = True
            else:
                start_check = False
            check = self._pending

        if not start_check:
            try:
                return check.result(timeout=HEALTH_TIMEOUT_SECONDS)
            except TimeoutError:
                return False

        try:
            ready = self._check_database()
        except BaseException as error:
            check.set_exception(error)
            raise
        check.set_result(ready)
        return ready

    def _check_database(self) -> bool:
        deadline = monotonic() + HEALTH_TIMEOUT_SECONDS
        try:
            with get_health_engine().connect() as connection:
                if monotonic() >= deadline:
                    return False
                connection.execute(select(1))
        except DBAPIError, TimeoutError:
            return False
        return monotonic() < deadline


_service = HealthService()


def get_health_service() -> HealthService:
    return _service
