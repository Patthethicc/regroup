"""Starts the background worker: uv run python -m synergy.worker"""

import logging

from synergy import jobs

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    logging.getLogger("httpx").setLevel(logging.WARNING)  # its lines hold people's account IDs
    jobs.run()
