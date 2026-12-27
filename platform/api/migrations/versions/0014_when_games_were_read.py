"""When each ranked game was read, so the app can say whether games are arriving."""

import sqlalchemy as sa
from alembic import op

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("draft_games", sa.Column("read_at", sa.DateTime(timezone=True)))
    op.create_index("ix_draft_games_read_at", "draft_games", ["read_at"])


def downgrade() -> None:
    op.drop_index("ix_draft_games_read_at", "draft_games")
    op.drop_column("draft_games", "read_at")
