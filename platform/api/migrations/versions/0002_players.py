"""players"""

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "players",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("team_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=30), nullable=False),
        sa.Column("position", sa.String(length=10), nullable=False),
        sa.Column("starter", sa.Boolean(), nullable=False),
        sa.CheckConstraint(
            "position IN ('top', 'jungle', 'mid', 'bot', 'support')",
            name=op.f("ck_players_position"),
        ),
        sa.ForeignKeyConstraint(
            ["team_id"], ["teams.id"], name=op.f("fk_players_team_id"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_players")),
    )
    op.create_index("ix_players_team_id", "players", ["team_id"])
    op.create_index(
        "uq_players_starter",
        "players",
        ["team_id", "position"],
        unique=True,
        postgresql_where=sa.text("starter"),
    )


def downgrade() -> None:
    op.drop_table("players")
