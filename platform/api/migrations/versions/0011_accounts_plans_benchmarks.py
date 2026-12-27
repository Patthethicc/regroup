"""Several Riot accounts for each person, champion plans, and more numbers from ranked games."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "riot_accounts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=16), nullable=False),
        sa.Column("tag", sa.String(length=5), nullable=False),
        sa.Column("puuid", sa.String(length=78), nullable=True),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_riot_accounts_user_id"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_riot_accounts")),
    )
    op.create_index(op.f("ix_riot_accounts_user_id"), "riot_accounts", ["user_id"])
    op.create_index(
        "uq_riot_accounts_riot_id",
        "riot_accounts",
        [sa.literal_column("lower(name)"), sa.literal_column("lower(tag)")],
        unique=True,
    )
    op.create_table(
        "plans",
        sa.Column("group_id", sa.Uuid(), nullable=False),
        sa.Column("champion", sa.String(length=30), nullable=False),
        sa.Column("seat", sa.SmallInteger(), autoincrement=False, nullable=False),
        sa.Column("text", sa.String(length=1000), nullable=False),
        sa.Column("author_id", sa.Uuid(), nullable=True),
        sa.Column("changed_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("seat BETWEEN 0 AND 4", name=op.f("ck_plans_seat")),
        sa.ForeignKeyConstraint(
            ["author_id"], ["users.id"], name=op.f("fk_plans_author_id"), ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["group_id"], ["groups.id"], name=op.f("fk_plans_group_id"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("group_id", "champion", "seat", name=op.f("pk_plans")),
    )
    op.add_column("draft_games", sa.Column("seconds", sa.Integer(), nullable=True))
    op.add_column("draft_games", sa.Column("bans", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("draft_games", "bans")
    op.drop_column("draft_games", "seconds")
    op.drop_table("plans")
    op.drop_table("riot_accounts")
