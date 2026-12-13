# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import time
from collections.abc import Callable

from manta.services.worker_state import SharedHits


class RateLimiter:
    """Allows at most `limit` hits per key in any sliding window of `window_seconds`.

    The hits are in `hits`, which every worker of the backend shares, so the limit
    counts over all of them. A restart of the backend empties them.
    """

    def __init__(
        self,
        limit: int,
        window_seconds: float,
        hits: SharedHits,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self._limit = limit
        self._window = window_seconds
        self._hits = hits
        self._clock = clock

    def hit(self, key: str) -> float | None:
        """Records a hit for `key` if it's within the limit and returns None, or
        records nothing and returns how many seconds until the next hit is allowed."""
        now = self._clock()
        with self._hits.open() as hits:
            _forget_expired(hits, now - self._window)
            of_key = hits.setdefault(key, [])
            if len(of_key) >= self._limit:
                return max(of_key[0] + self._window - now, 0.0)
            of_key.append(now)
            return None


def _forget_expired(hits: dict[str, list[float]], cutoff: float) -> None:
    """Drops every key's hits up to `cutoff`, and the keys left with none, so the file
    stays bounded by the clients seen within one window."""
    for key in list(hits):
        hits[key] = [at for at in hits[key] if at > cutoff]
        if not hits[key]:
            del hits[key]
