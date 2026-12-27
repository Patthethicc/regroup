"""People in a group who haven't signed in yet, and what Riot last answered."""

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None

ID = [sa.text("lower(riot_name)"), sa.text("lower(riot_tag)")]


def upgrade() -> None:
    op.alter_column("users", "discord_id", nullable=True)
    op.add_column("users", sa.Column("held_by", sa.Uuid()))
    op.create_foreign_key(
        "fk_users_held_by", "users", "groups", ["held_by"], ["id"], ondelete="CASCADE"
    )
    op.create_check_constraint(
        op.f("ck_users_discord_or_held"), "users", "(discord_id IS NULL) <> (held_by IS NULL)"
    )
    op.drop_index("uq_users_riot_id", "users")
    op.create_index(
        "uq_users_riot_id", "users", ID, unique=True, postgresql_where=sa.text("held_by IS NULL")
    )
    op.create_index(
        "uq_users_held_riot_id",
        "users",
        ["held_by", *ID],
        unique=True,
        postgresql_where=sa.text("held_by IS NOT NULL"),
    )
    op.add_column("riot_pace", sa.Column("problem", sa.String(10)))


def downgrade() -> None:
    op.drop_column("riot_pace", "problem")
    op.execute("DELETE FROM users WHERE held_by IS NOT NULL")
    op.drop_index("uq_users_held_riot_id", "users")
    op.drop_index("uq_users_riot_id", "users")
    op.create_index("uq_users_riot_id", "users", ID, unique=True)
    op.drop_constraint(op.f("ck_users_discord_or_held"), "users")
    op.drop_constraint("fk_users_held_by", "users")
    op.drop_column("users", "held_by")
    op.alter_column("users", "discord_id", nullable=False)
