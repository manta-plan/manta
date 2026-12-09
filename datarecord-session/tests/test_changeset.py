# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The labels of a `set` on a datetime dimension, which the stores of the API tests lack."""

from __future__ import annotations

from datetime import datetime
from typing import Any

import pytest
from datarecord import AttributeSpec, Dimension, Schema

from datarecord_session.changeset import SetOperation, _prepare

SCHEMA = Schema(
    dimensions={"snapshot": Dimension(dtype="datetime")},
    attributes={"p_max_pu": AttributeSpec(dtype="float", dims={"snapshot"}, default=1.0)},
)


def set_(snapshot: Any) -> SetOperation:
    return SetOperation(op="set", name="p_max_pu", at={"snapshot": snapshot}, value=0.5)


@pytest.mark.parametrize(
    ("snapshot", "expected"),
    [
        ("2013-01-01T01:00:00", datetime(2013, 1, 1, 1)),
        (
            ["2013-01-01T00:00:00", "2013-01-01T01:00:00"],
            [datetime(2013, 1, 1), datetime(2013, 1, 1, 1)],
        ),
    ],
    ids=["label", "labels"],
)
def test_a_datetime_label_is_parsed(snapshot: Any, expected: Any) -> None:
    assert _prepare(SCHEMA, set_(snapshot)) == (0.5, {"snapshot": expected})


@pytest.mark.parametrize(
    "snapshot",
    ["2013-01-01T00:00:00+01:00", "not a time", 0],
    ids=["offset", "unparsable", "int"],
)
def test_a_datetime_label_is_refused(snapshot: Any) -> None:
    with pytest.raises(ValueError):
        _prepare(SCHEMA, set_(snapshot))
