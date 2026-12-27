"""Ranked games to learn champions from, and saved practice drafts."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None

TIME = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "draft_games",
        sa.Column("id", sa.String(20), nullable=False),
        sa.Column("patch", sa.String(10)),
        sa.Column("played_at", TIME, nullable=False),
        sa.Column("blue_won", sa.Boolean()),
        sa.Column("picks", JSONB()),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_draft_games")),
    )
    op.create_index(op.f("ix_draft_games_played_at"), "draft_games", ["played_at"])
    op.create_table(
        "ladder_players",
        sa.Column("puuid", sa.String(78), nullable=False),
        sa.PrimaryKeyConstraint("puuid", name=op.f("pk_ladder_players")),
    )
    op.create_table(
        "draft_tables",
        sa.Column("id", sa.SmallInteger(), nullable=False),
        sa.Column("games", sa.Integer(), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_draft_tables")),
    )
    op.create_table(
        "drafts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("group_id", sa.Uuid(), nullable=False),
        sa.Column("author_id", sa.Uuid()),
        sa.Column("name", sa.String(60), nullable=False),
        sa.Column("board", JSONB(), nullable=False),
        sa.Column("created_at", TIME, server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(
            ["group_id"], ["groups.id"], name=op.f("fk_drafts_group_id"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["author_id"], ["users.id"], name=op.f("fk_drafts_author_id"), ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_drafts")),
    )
    op.create_index(op.f("ix_drafts_group_id"), "drafts", ["group_id"])


def downgrade() -> None:
    for name in ("drafts", "draft_tables", "ladder_players", "draft_games"):
        op.drop_table(name)
