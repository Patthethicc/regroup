"""The API. Everything lives under /api, next to the web app on the same address."""

import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from synergy import assistant, limits
from synergy.config import get_settings
from synergy.routes import (
    auth,
    champions,
    collecting,
    drafts,
    games,
    groups,
    health,
    invites,
    lineups,
    live,
    me,
    notes,
    players,
    practice,
    recaps,
    scouting,
    shares,
    teams,
)


@asynccontextmanager
async def running(app: FastAPI):
    stop = threading.Event()
    if get_settings().assistant_model:
        threading.Thread(target=assistant.keep_loaded, args=(stop,), daemon=True).start()
    yield
    stop.set()


def create_app() -> FastAPI:
    settings = get_settings()  # stops here if a setting is missing or unsafe
    app = FastAPI(
        title="League team analysis",
        lifespan=running,
        docs_url=None if settings.is_production else "/api/docs",
        redoc_url=None,
        openapi_url=None if settings.is_production else "/api/openapi.json",
    )

    @app.middleware("http")
    async def same_site_only(request: Request, call_next):
        """Other websites can't make a signed-in browser change anything."""
        changes = request.method not in ("GET", "HEAD", "OPTIONS")
        if changes and request.headers.get("origin") != settings.base_url:
            return JSONResponse({"detail": "Wrong origin"}, status_code=403)
        if limits.too_many(request):
            return JSONResponse(
                {"detail": "Too many requests. Wait a minute and try again."}, status_code=429
            )
        answer = await call_next(request)
        answer.headers["Cache-Control"] = "no-store"
        return answer

    group_pages = (
        teams,
        games,
        players,
        notes,
        practice,
        drafts,
        lineups,
        scouting,
        shares,
        recaps,
        live,
    )
    for routes in (
        health,
        auth,
        me,
        collecting,
        groups,
        invites,
        champions,
        *group_pages,
        recaps,
        live,
    ):
        app.include_router(routes.router, prefix="/api")
    app.include_router(games.trend_router, prefix="/api")
    return app
