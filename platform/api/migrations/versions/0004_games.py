"""Imported games, and the shared pace for Riot's API."""

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None

MOMENT = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.add_column("groups", sa.Column("check_asked_at", MOMENT))
    op.add_column("groups", sa.Column("checked_at", MOMENT))
    op.create_table(
        "matches",
        sa.Column("id", sa.String(20), nullable=False),
        sa.Column("state", sa.String(10), nullable=False),
        sa.Column("played_at", MOMENT),
        sa.Column("seconds", sa.Integer()),
        sa.Column("patch", sa.String(10)),
        sa.Column("blue_won", sa.Boolean()),
        sa.Column("details", sa.LargeBinary()),
        sa.Column("timeline", sa.LargeBinary()),
        sa.CheckConstraint(
            "state IN ('waiting', 'ready', 'skipped')", name=op.f("ck_matches_state")
        ),
        sa.PrimaryKeyConstraint("id", name="pk_matches"),
    )
    op.create_index("ix_matches_state", "matches", ["state"])
    # Already gzipped, so PostgreSQL needn't try to compress them again.
    for column in ("details", "timeline"):
        op.execute(f"ALTER TABLE matches ALTER COLUMN {column} SET STORAGE EXTERNAL")
    op.create_table(
        "match_players",
        sa.Column("match_id", sa.String(20), nullable=False),
        sa.Column("slot", sa.SmallInteger(), autoincrement=False, nullable=False),
        sa.Column("puuid", sa.String(78), nullable=False),
        sa.Column("champion", sa.String(30), nullable=False),
        *(
            sa.Column(name, sa.Integer(), nullable=False)
            for name in ("kills", "deaths", "assists", "cs", "gold")
        ),
        sa.CheckConstraint("slot BETWEEN 1 AND 10", name=op.f("ck_match_players_slot")),
        sa.ForeignKeyConstraint(
            ["match_id"], ["matches.id"], name="fk_match_players_match_id", ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("match_id", "slot", name="pk_match_players"),
    )
    op.create_index("ix_match_players_puuid", "match_players", ["puuid"])
    op.create_table(
        "group_matches",
        sa.Column("group_id", sa.Uuid(), nullable=False),
        sa.Column("match_id", sa.String(20), nullable=False),
        sa.Column("blue", sa.Boolean()),
        sa.ForeignKeyConstraint(
            ["group_id"], ["groups.id"], name="fk_group_matches_group_id", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["match_id"], ["matches.id"], name="fk_group_matches_match_id", ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("group_id", "match_id", name="pk_group_matches"),
    )
    op.create_index("ix_group_matches_match_id", "group_matches", ["match_id"])
    op.create_table(
        "riot_pace",
        sa.Column("server", sa.String(10), nullable=False),
        sa.Column("next_at", MOMENT, nullable=False),
        sa.PrimaryKeyConstraint("server", name="pk_riot_pace"),
    )


def downgrade() -> None:
    for table in ("riot_pace", "group_matches", "match_players", "matches"):
        op.drop_table(table)
    op.drop_column("groups", "checked_at")
    op.drop_column("groups", "check_asked_at")
