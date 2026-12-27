"""The assistant runs on the server itself, so questions no longer cost anything."""

import sqlalchemy as sa
from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_column("questions", "dollars")


def downgrade() -> None:
    op.add_column("questions", sa.Column("dollars", sa.Float(), server_default="0", nullable=False))
    op.alter_column("questions", "dollars", server_default=None)
