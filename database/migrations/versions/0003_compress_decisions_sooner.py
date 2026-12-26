"""Compress ems_decisions after 2 days instead of 14: its open chunks were half of the database."""
from __future__ import annotations

from alembic import op

revision = "0003_compress_decisions_sooner"
down_revision = "0002_decisions_retention"
branch_labels = None
depends_on = None


def _set_compression(days: int) -> None:
    # One transaction: the table is never left without a policy.
    op.execute("SELECT remove_compression_policy('ems_decisions', if_exists => TRUE);")
    op.execute(f"SELECT add_compression_policy('ems_decisions', INTERVAL '{days} days');")


def upgrade() -> None:
    _set_compression(2)


def downgrade() -> None:
    _set_compression(14)
