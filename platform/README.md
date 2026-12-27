# Regroup

The League team analysis platform. This is the foundation: sign-in, groups, teams of five, Riot IDs, invites, a background worker and hosting. It also imports Ranked Flex games. Each game gets a review (win chance, turning points, map, players), and a group gets trends once it has 10 games. What it can do is listed in `../docs/feature-map.md`.

| Folder | What |
| --- | --- |
| `api/` | Python: the API (FastAPI) and the background worker, one package called `synergy` |
| `web/` | The site: React and TypeScript, written for phones first |
| `dev-db/` | PostgreSQL for development, so you don't need Docker |
| `compose.yaml` | Everything together, for the home server |

## Run it on your PC

You need Node 22.18 or newer, Python 3.15 and [uv](https://docs.astral.sh/uv/).

First time only, from this folder:

1. Copy `.env.example` to `.env` and fill in `SECRET_KEY`. The file says how.
2. `npm ci` in `web` and in `dev-db`. `uv sync` in `api`.

Then use one terminal for each:

| Folder | Command |
| --- | --- |
| `dev-db` | `npm start` |
| `api` | `uv run python -m synergy.migrate`, then `uv run uvicorn --factory synergy.main:create_app --reload` |
| `web` | `npm run dev` |
| `api` (confirms Riot IDs and imports games) | `uv run python -m synergy.worker` |

Open http://localhost:5173. Without Discord set up, use the development sign-in: any name works. It doesn't exist in production.

## Check it

| Folder | Command |
| --- | --- |
| `api` | `uv run pytest`, `uv run ruff check .`, `uv run ruff format .` |
| `web` | `npm test`, `npm run build` |

The API tests need `dev-db` running. They use their own database, `synergy_test`, and empty it.

After changing `api/src/synergy/models.py`: `uv run alembic revision --autogenerate -m "what changed"`, read the new file, then migrate.

## Draft numbers

The worker reads Ranked Flex games (Gold to Emerald) from SEA, Korea, West Europe and North America (`DRAFT_REGIONS`) whenever nobody else needs Riot. Riot limits each region separately, so all four are read at once, about 100 to 160 games a minute together. It keeps champions, damage and the result, never who played. It holds this season's newest 50,000 games (`DRAFT_GAMES`), an equal share from each region: once full, each new game pushes out the oldest. When a new season starts, last season's games go as soon as 3,000 new ones are in. The draft page shows win chances from 3,000 games and calls them early until 10,000. `DRAFT_GAMES=0` in `.env` switches this off. The draft page has a line that says whether games are arriving, with each region's count behind it.

Riot's API doesn't cover China. How champions do on the Chinese super server comes from Tencent's public champion page (`api/src/synergy/china.py`), two requests every six hours. It is shown beside our own numbers and never counted in the win chance, because the page gives no number of games. Tencent states no licence for it, so set `CHINA_DATA=false` before opening the site to everyone.

**Start a new server with games you already have**, instead of five to eight hours of reading. The file holds ranked games and pro numbers, nothing about your group.

1. Where the games are, in `api`: `uv run python -m synergy.carry save ../private/ranked-games.json.gz`. Then stop the worker there: two workers on one Riot key go over its limit.
2. Copy the file next to `compose.yaml` on the server. It isn't in the repository, so move it yourself (USB, network share). After `docker compose up -d --build` there:
3. `docker compose cp ranked-games.json.gz api:/tmp/ranked-games.json.gz`
4. `docker compose exec api python -m synergy.carry load /tmp/ranked-games.json.gz`. It says how many games are there. Running it twice does no harm.

More games help, slowly. `api/tools/power_test.py` shows how much: with `simulated` on made-up games, or `real` on the ones collected. At 50,000 games an update takes about 16 seconds and 450 MB. The gain over always naming the better side is small, so treat the chances as practice. The same games feed ranked comparisons, common builds and most banned.

Check the model on games it hasn't seen. In `api`: `uv run python -m synergy.backtest games.json`. Then in `web`: `node scripts/backtest.ts ../api/games.json`. Delete the file afterwards.

`web/src/pregame/` comes from `pre-game-guide`, used with its author's permission as the owner reported on 2026-12-27. Keep it unchanged.

## Match assistant: Ripple

Ripple, the River Sprite from Teamfight Tactics, answers questions in the draft room and on the In game page: runes, items, lanes, counters, partners, what to pick or ban, and what to do when ahead or behind. For each question the server first looks up the champions named in it and in the game (`api/src/synergy/coach.py`), so the model repeats numbers from ranked games and Riot's data instead of its memory. General advice is a few short texts in the same file.

The In game page always shows champions, abilities, cooldowns and Riot's tips. The chat is answered by [Ollama](https://ollama.com) on your own server: no key, no cost per question, and questions don't leave the server. Two lines in `.env` control it:

| Setting | What it does |
| --- | --- |
| `ASSISTANT_MODEL` | The model, from https://ollama.com/library. Empty switches the chat off. |
| `ASSISTANT_RAM_GB` | The most memory Ollama may use. A model that doesn't fit is refused, so the rest of the server keeps running. |
| `ASSISTANT_STAYS_LOADED` | `true` keeps the model in memory, also when the line is missing. `false` gives the memory back 30 minutes after the last question; the next question is then slow. |

After changing either, run `docker compose up -d`. It downloads the model if it is new; the chat appears once that is done. The model loads when the server starts, which can take two minutes, and stays loaded. If the chat says it isn't working, look at `docker compose logs api ollama`: a model that is too big is named there. Remove an old model with `docker compose exec ollama ollama rm NAME`.

Then run `docker compose exec api python -m synergy.assistant_check`. It shows how fast the model is, how much memory it takes, and its answers to 24 questions like the ones players ask on forums (`docs/chat-questions.md`), including ones Riot's rules forbid. It flags runes and items it named that weren't in its facts. Read them before letting others use it: small models break rules more often. Try a smaller model if an answer takes over a minute, because the page gives up after 90 seconds. Ask Riot whether a chat during a match is allowed.

On Windows, Docker Desktop may only get half of the computer's memory. Set `memory=13GB` under `[wsl2]` in `%UserProfile%\.wslconfig` and restart Docker. 

With an NVIDIA graphics card, set `COMPOSE_FILE` in `.env` as `.env.example` shows, then run `docker compose up -d`. The card needs NVIDIA driver 550 or newer. On Linux, install the [NVIDIA Container Toolkit](https://docs.ollama.com/docker) first. If a Linux server falls back to the processor after sleeping, restart it. `docker compose exec ollama ollama ps` then says GPU. Measured on a laptop with `gemma4:e4b-it-qat`: 0 to 3 seconds an answer on a card, using 3.1 GB of its memory, and 6 to 12 seconds on the processor alone, using 5.6 GB of RAM.

Without Docker, install Ollama, run `ollama pull` with the model's name, and set `OLLAMA_URL` if it runs elsewhere. `ASSISTANT_RAM_GB` limits nothing then.

### Reddit

Ripple can also read what players write on Reddit: in the subreddit of each champion in the question, such as r/KhaZixMains, then in the ones in `REDDIT_SUBREDDITS`. Once a day it asks Reddit which of them exist, and it skips private ones and those under 500 members. This uses Reddit's official API and is off until you set it up, because Reddit has to approve each use first:

1. Read Reddit's [Responsible Builder Policy](https://support.reddithelp.com/hc/en-us/articles/42728983564564-Responsible-Builder-Policy). Its request form only offers "researcher" and "commercial developer" (checked 2026-12-27), so a hobby project writes to [r/Devvit](https://www.reddit.com/message/compose/?to=/r/Devvit) instead, which the policy names for uses its own platform doesn't cover. Send one request only. Say what it does: a private, non-commercial tool that searches public League of Legends subreddits (the general ones and those of single champions) when somebody asks a question, shows an AI model on your own server at most three posts with two replies each, links to them, keeps them 15 minutes and trains nothing. Mention the AI answers plainly: the policy forbids ones that replace visiting Reddit unless Reddit agrees.
2. Once approved, make a "script" app at https://www.reddit.com/prefs/apps.
3. Put its ID and secret and your Reddit name in `.env` as `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET` and `REDDIT_USER`, then run `docker compose up -d`.
4. `docker compose exec api python -m synergy.reddit` says whether it works.

Reddit gets champion names and topic words, never what a player typed. Posts are kept in memory for 15 minutes. If Reddit says no or is slow, Ripple answers without it.

### Mobalytics

With a key, Ripple also gets the most popular runes, items and skill order of the champion you ask about, from the service behind Mobalytics' [widgets for other sites](https://github.com/mobalyticshq/mobalytics-widgets). Ask for a key of your own on their Discord and put it in `.env` as `MOBALYTICS_KEY`. Then run `docker compose up -d` and check it with `docker compose exec api python -m synergy.mobalytics`. Each champion and role is asked for once a day at most, and the answer links to Mobalytics. The rest of their site isn't read: their [terms](https://mobalytics.gg/terms/) forbid automated tools. They allowed private, personal use, so empty the key before opening the site to everyone.

## Host it at home

Tailscale Funnel gives the server a free public `https://` address. You need Docker and Tailscale on the server, no domain. You open no ports on your router, and the address doesn't show your home's.

1. **Your address** is `https://` and what `tailscale status --json | grep -m1 DNSName` shows, without the dot at the end. It looks like `https://SERVER.something.ts.net`.
2. **Discord:** make an application at https://discord.com/developers/applications. Under OAuth2, add the redirect `https://YOUR-ADDRESS/api/auth/discord/callback`.
3. **`.env` on the server:** set `ENVIRONMENT=production`, `BASE_URL` (your address), `SECRET_KEY`, the Discord values, `ADMIN_DISCORD_IDS` (your own ID) and `POSTGRES_PASSWORD`.
4. In the `platform` folder: `docker compose up -d --build`. If you bring ranked games along, load them now, see [Draft numbers](#draft-numbers). The database is updated before the API starts.
5. `sudo tailscale funnel --bg 8090`. The first time it may show a link where you allow Funnel. It keeps working after a restart. The address can take 10 minutes to work everywhere.

`tailscale funnel status` shows whether it is on. `sudo tailscale funnel reset` takes the site off the internet, and switches off anything else you share with `tailscale serve` or `funnel`.

**With your own domain on Cloudflare instead:** in the Zero Trust dashboard, create a tunnel, choose Docker, and copy only the token. Add a public hostname for your address that points to `http://web:8080`. In `.env`, set `TUNNEL_TOKEN` and `COMPOSE_PROFILES=cloudflare`. Skip steps 1 and 5. You can then also put Cloudflare Access in front.

To start with a group ready, copy `STARTING_GROUP` and `STARTING_RIOT_IDS` into the server's `.env` too. It is made once, on an empty database, and belongs to the first person in `ADMIN_DISCORD_IDS`. Each friend joins with an invite link and saves their Riot ID, which then links to their Discord account.

Only people in `ADMIN_DISCORD_IDS` or with an invite link can get in. Anybody can find the address and see the sign-in page.

**Backups.** The `backup` service saves the database to `./backups` every day, in a file named by the day of the month, so you have about a month of them. They hold personal data, so keep them private, and copy some to another machine. To put one back, which replaces what is there now:

```
docker compose stop api worker
docker compose exec -T db pg_restore -U synergy -d synergy --clean --if-exists < backups/day-27.dump
docker compose start api worker
```

Try this once before you rely on it. It hasn't been tested yet.

**Is it up?** `/api/health` answers `{"status": "ok", "worker": true}`. `worker` is false when the background worker has given no sign of life for two minutes. An uptime monitor can check both.

## Rules for new code

- `api/src/synergy/analysis/` comes from `flex-review` (MIT, notice in the folder). `review.py` and `trends.py` there are ours. After changing what is stored for a game, raise `VERSION` in `review.py`; the worker then works every game out again.
- Every route under `/groups/{group_id}` uses `group_member()`. A test fails if one doesn't.
- Secrets live in `.env` only.
- New pages must work at 320px wide, by keyboard, and in light and dark.
