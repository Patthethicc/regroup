"""Teams become groups of any size. New teams of five are made from a group's members."""

import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def rename(table: str, old: str, new: str) -> None:
    op.execute(f"ALTER TABLE {table} RENAME CONSTRAINT {old} TO {new}")


def upgrade() -> None:
    # The typed-in roster is replaced by people who signed in. It was never released.
    op.drop_table("players")

    op.rename_table("teams", "groups")
    rename("groups", "pk_teams", "pk_groups")
    for table in ("memberships", "invites"):
        op.alter_column(table, "team_id", new_column_name="group_id")
        rename(table, f"fk_{table}_team_id", f"fk_{table}_group_id")
    op.execute("ALTER INDEX ix_invites_team_id RENAME TO ix_invites_group_id")

    op.add_column("users", sa.Column("riot_name", sa.String(length=16)))
    op.add_column("users", sa.Column("riot_tag", sa.String(length=5)))
    op.add_column("users", sa.Column("riot_puuid", sa.String(length=78)))
    op.create_index(
        "uq_users_riot_id",
        "users",
        [sa.text("lower(riot_name)"), sa.text("lower(riot_tag)")],
        unique=True,
    )

    op.create_table(
        "teams",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("group_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=30), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["group_id"], ["groups.id"], name="fk_teams_group_id", ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name="pk_teams"),
        sa.UniqueConstraint("id", "group_id", name="uq_teams_id_group"),
    )
    op.create_index("ix_teams_group_id", "teams", ["group_id"])
    op.create_table(
        "places",
        sa.Column("team_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.String(length=10), nullable=False),
        sa.Column("group_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.CheckConstraint(
            "position IN ('top', 'jungle', 'mid', 'bot', 'support')", name="ck_places_position"
        ),
        sa.ForeignKeyConstraint(
            ["team_id", "group_id"],
            ["teams.id", "teams.group_id"],
            name="fk_places_team",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["group_id", "user_id"],
            ["memberships.group_id", "memberships.user_id"],
            name="fk_places_member",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("team_id", "position", name="pk_places"),
        sa.UniqueConstraint("team_id", "user_id", name="uq_places_person"),
    )
    op.create_index("ix_places_member", "places", ["group_id", "user_id"])


def downgrade() -> None:
    raise NotImplementedError("Restore a backup to go back past this change")
