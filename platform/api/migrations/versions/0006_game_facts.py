"""What the analysis needs of each game, much smaller than Riot's answers."""

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("matches", sa.Column("facts", sa.LargeBinary()))
    op.add_column(
        "matches", sa.Column("facts_version", sa.SmallInteger(), server_default="0", nullable=False)
    )
    op.execute("ALTER TABLE matches ALTER COLUMN facts SET STORAGE EXTERNAL")


def downgrade() -> None:
    op.drop_column("matches", "facts_version")
    op.drop_column("matches", "facts")
