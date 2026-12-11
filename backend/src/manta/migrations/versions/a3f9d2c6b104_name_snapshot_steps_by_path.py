# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""name snapshot steps by path

A step of a run's snapshot had the id of a top-level step as its `name`. It now has
its `path`, as `GET /v1/runs/{run_uuid}/steps` returns a step.

Revision ID: a3f9d2c6b104
Revises: e5a1c8d3f7b2
Create Date: 2026-12-11 12:00:00.000000

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a3f9d2c6b104"
down_revision: str | Sequence[str] | None = "e5a1c8d3f7b2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _rewrite_steps(old_key: str, new_value: str) -> str:
    """The statement that gives each snapshot step that has `old_key` the entry
    `new_value` in its place, keeping the order of the steps."""
    # Both arguments are the literals in this file, never a value from outside.
    return f"""
        UPDATE runs
        SET snapshot = jsonb_set(
            snapshot,
            '{{steps}}',
            (
                SELECT COALESCE(jsonb_agg(
                    CASE WHEN step ? '{old_key}'
                        THEN (step - '{old_key}') || {new_value}
                        ELSE step
                    END
                    ORDER BY position
                ), '[]'::jsonb)
                FROM jsonb_array_elements(snapshot -> 'steps') WITH ORDINALITY
                    AS steps(step, position)
            )
        )
        WHERE snapshot IS NOT NULL
    """  # noqa: S608


def upgrade() -> None:
    """Upgrade schema."""
    op.execute(
        _rewrite_steps("name", "jsonb_build_object('path', jsonb_build_array(step -> 'name'))")
    )


def downgrade() -> None:
    """Downgrade schema.

    A step inside a nested playbook gets the last id of its path as its name, which
    is the closest a snapshot without paths has.
    """
    op.execute(_rewrite_steps("path", "jsonb_build_object('name', step -> 'path' -> -1)"))
