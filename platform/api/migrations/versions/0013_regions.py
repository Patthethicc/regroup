"""Ranked games are read from several regions."""

import sqlalchemy as sa
from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "ladder_players",
        sa.Column("region", sa.String(5), server_default="SG2", nullable=False),
    )


def downgrade() -> None:
    op.drop_column("ladder_players", "region")
