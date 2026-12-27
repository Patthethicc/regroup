FROM python:3.15-slim
COPY --from=ghcr.io/astral-sh/uv:0.14 /uv /bin/
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never PATH="/app/.venv/bin:$PATH"
WORKDIR /app
# Libraries first, so changing our own code doesn't download them again.
COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --locked --no-dev --no-install-project
COPY . .
RUN uv sync --locked --no-dev && useradd --system app
USER app
EXPOSE 8000
CMD ["uvicorn", "--factory", "synergy.main:create_app", "--host", "0.0.0.0", "--port", "8000"]
