# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import logging

import pytest

from manta.usage import record_usage


@pytest.mark.parametrize(
    ("fields", "line"),
    [
        ({}, "usage event=login_page_view"),
        ({"kind": "guest"}, "usage event=login_page_view kind=guest"),
    ],
)
def test_record_usage_logs_one_countable_line(caplog, fields: dict[str, str], line: str) -> None:
    # When
    with caplog.at_level(logging.INFO, logger="manta.usage"):
        record_usage("login_page_view", **fields)

    # Then
    assert caplog.messages == [line], "one line per use, fields after the event"
