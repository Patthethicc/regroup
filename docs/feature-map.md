# Feature map

Every feature found in the two repos and in the owner's brief. **P** is the phase in [task_plan.md](../task_plan.md).

- **Reuse**: MIT code from `flex-review`, notice kept
- **Rebuild**: `pre-game-guide` features rebuilt for this app, reusing its code where useful once the permission is saved in writing
- **New**: in neither repo, or only partly

**Backlog built on 2026-12-27:** A2, A17 (share of the team's CS beside ranked players), B11 (most banned, our usual), B13, B18 (plans the group writes itself), B19, B20, B21 (bought items beside common ones), B24, B25, B30, B32, C18, C20 (percentiles, no radar chart). **Still open:** B15 and B16 only show what is common on a champion, not builds by opponent, which needs far more games.

## A. Kept from flex-review

| # | Feature | Source | Approach | P |
|---|---|---|---|---|
| A1 | Download games and timelines, resumable | `pull_stack.py`, `timeline.py` | Reuse, writes to the database | 2 |
| A2 | Find regular teammates from history | `find_roster.py` | Reuse | 2 |
| A3 | Champion mastery snapshots | `pull_stack.py` | Reuse | 2 |
| A4 | Win chance per minute | `measure.py` | Reuse | 3 |
| A5 | Turning points in plain English, moment to watch | `moments.py` | Reuse | 3 |
| A6 | Verdict against typical pro winner and loser | `moments.py` | Reuse | 3 |
| A7 | Consecutive-death warning | `moments.py` | Reuse | 3 |
| A8 | Player review, two takeaways at most, CS slump | `players.py` | Reuse | 3 |
| A9 | Isolated deaths | `measure.py` | Reuse | 3 |
| A10 | Objective setups, 15–75 s before | `measure.py`, `patterns.py` | Reuse | 3 |
| A11 | Lane swap timing | `measure.py` | Reuse | 3 |
| A12 | 13 team habits ranked by cost | `stack_report.py` | Reuse | 3 |
| A13 | Loss types | `patterns.py` | Reuse | 3 |
| A14 | Session recaps | `patterns.py` | Reuse | 3 |
| A15 | Thrown leads and the first mistake | `throws.py` | Reuse | 3 |
| A16 | Death map by area, role and phase | `deaths.py` | Reuse | 3 |
| A17 | Farm sharing | `farm.py` | Reuse | 3 |
| A18 | Pro lookalikes and pros to watch | `twins.py` | Built 2026-12-27 on Leaguepedia data (no early-game numbers there) | 3 |
| A19 | Game replay | `replay.py` | Reuse the data, new scrubber | 3 |
| A20 | Practice goals: frozen baseline, 20 games, Welch test | `practice.py` | Reuse | 3 |
| A21 | Win streak | `streak.py` | Reuse | 3 |
| A22 | Game PDF and poster | `game_report.py`, `poster.py` | Reuse, Chromium instead of Edge | 3 |
| A23 | Team summary PDF | `team_summary.py` | Reuse, same change | 3 |
| A24 | Team web page | `team_page.py` | Replaced by the app | 3 |
| A25 | Draft room: picks, bans, screenshot reader | `draft_room.py`, `team_page.html` | Reuse the maths, merged with section B | 4 |
| A26 | Mastery in the draft win chance | `draft.py`, `draft_room.py` | Reuse, retest on own data | 4 |
| A27 | Pro benchmarks, map, setup, habits, styles, wards | `research/pro_*.py` | Reuse as scheduled jobs, if terms allow | 3 |
| A28 | Ranked and draft samplers | `collect_ranked.py`, `collect_draft.py` | Reuse as background jobs | 4 |
| A29 | Belief tests: matchups, pick order, items, tilt | `research/` | Reuse as offline research tools | 4 |
| A30 | Decision coach that prices plays | `coach.py`, `prices.py` | Reuse, hidden until its human check passes | 6 |
| A31 | Bush map from local game files | `bushes.py` | Reuse as an offline tool | 3 |
| A32 | Model fit checks | `check_*.py` | Reuse in the model release step | 4 |
| A33 | Coach quiz: people judge pairs of plays blind | `coach_quiz.py` | Made 2026-12-27 with our win-chance formula (`api/tools/coach_quiz.py`); the network it was meant for isn't in the repo | 6 |
| A34 | Mastery points gained per win and loss | `mastery_gain.py` | Reuse, corrects the mastery test | 4 |

## B. Kept from pre-game-guide

| # | Feature | Source | Approach | P |
|---|---|---|---|---|
| B1 | Draft board in Ranked Flex order, bans and picks | `DraftRoom.tsx`, `room.ts` | Rebuild | 4 |
| B2 | Who plays which role, side choice, undo | `Setup.tsx`, `SideAsk.tsx` | Rebuild | 4 |
| B3 | Next pick: who and what, with alternatives | `advisor.ts` | Rebuild | 4 |
| B4 | Pick lists: own pool, any champion, meta | `PickLists.tsx` | Rebuild | 4 |
| B5 | Win chance with 90% range and reasons | `advisor.ts` | Rebuild | 4 |
| B6 | Running win chance after each pick, rune and item | `track.ts`, `TrackStrip.tsx` | Rebuild | 4 |
| B7 | Shrunk strength, matchup and pair tables | `model.ts` | Rebuild on own data | 4 |
| B8 | Hidden enemy role estimates | `model.ts` | Rebuild | 4 |
| B9 | Monte Carlo playout of the rest of the draft | `plan.ts` | Rebuild | 4 |
| B10 | Cost of being counter-picked | `counter.ts` | Rebuild | 4 |
| B11 | Bans: against us, meta, by player pool, most banned, our usual | `advisor.ts`, `BanBoard.tsx` | Rebuild | 4 |
| B12 | Six draft checks with suggested fixes | `checks.ts` | Reuse the parts from flex-review, rebuild the rest | 4 |
| B13 | Best and worst lanes per champion | `Counters.tsx` | Rebuild | 4 |
| B14 | Off-meta picks marked as having no data | `advisor.ts` | Rebuild | 4 |
| B15 | Rune pages by opponent | `builds.ts`, `RunePanel.tsx` | Rebuild on own data | 4 |
| B16 | Item tree by enemy, role and buying order | `builds.ts`, `ItemTree.tsx` | Rebuild on own data | 4 |
| B17 | Pro item builds | `build-pro-items.py` | Built 2026-12-27 from Leaguepedia, with runes and who plays it; GRID stays out | 4 |
| B18 | Written plans per champion and role | `engine.ts`, `plans/` | Rebuild the engine, write new texts | 4 |
| B19 | Champion look-up | `LookUp.tsx` | Rebuild | 4 |
| B20 | Printable item sheet | `Sheet.tsx` | Rebuild | 4 |
| B21 | Planned vs bought items | `Review.tsx` | Rebuild, filled from match data | 4 |
| B22 | Saved drafts | `DraftsMenu.tsx`, `store.ts` | Rebuild, saved per team | 4 |
| B23 | Screenshot reader for bans and picks | `vision/bans.ts` | Rebuild from flex-review's MIT method; stays in the browser | 4 |
| B24 | New-patch check and stale-advice marks | `patch-check.ts`, `patch.ts` | Rebuild on the server | 2 |
| B25 | Own record per champion and opponent | `build-games.mjs`, `build-foes.ts` | Rebuild | 4 |
| B26 | Past games, reports, habits, sessions, replay | `src/live/`, `ui/` | Covered by A4–A21 | 3 |
| B27 | Fetch newest games on demand | `live.ts` | Rebuild as an import job | 2 |
| B28 | Model refresh that must beat the old model | `tools/model/refresh.py` | Rebuild | 4 |
| B29 | Pro strength and high-rank strength inputs | `build-pro-edge.py`, `build-highrank.py` | Rebuild, off unless they help | 4 |
| B30 | Methods and settings page | `Info.tsx`, `model.json` | Rebuild | 4 |
| B31 | Dark theme, one-file offline copy | `dark.css`, build | Rebuild the theme; offline file becomes an exported report | 7 |
| B32 | Reminder in the draft of what a player most often needs to work on, by champion or role | `reviews.ts`, `RoleNote.tsx` | Rebuild | 4 |

## C. New

| # | Feature | Note | P |
|---|---|---|---|
| C1 | Accounts, several teams, switching, roles, invites | | 2 |
| C2 | Roster of 5+ with starters, subs and friends | | 2 |
| C3 | Drag-and-drop lineup with recalculation | | 5 |
| C4 | Duo and trio matrix | Shown apart from the win chance until tested | 5 |
| C5 | Pool overlap and role-swap suggestions | | 5 |
| C6 | Solo Queue vs team baselines | | 5 |
| C7 | Saved comp blueprints | | 5 |
| C8 | Bo3/Bo5 and fearless mode | Deferred by the owner | none |
| C9 | Opponent scouting sheet | Clash and arranged matches only, never hidden players | 6 |
| C10 | Clash team lookup | `clash-v1` | 6 |
| C11 | Scrims and custom games | Dropped: the owner's teams don't scrim | none |
| C12 | Minimap scrubber with pathing | Movement between minutes is estimated | 3 |
| C13 | Ward heatmap | Partial: only wards near a saved position | 3 |
| C14 | Coach notes on sessions | | 3 |
| C15 | Gold difference at 8 and 15, proximity, forward % | | 3 |
| C16 | Share links without login | Expiring and revocable | 6 |
| C17 | Discord recaps | | 6 |
| C18 | Ranked benchmarks beside pro ones | Needed if pro data can't be used publicly | 4 |
| C19 | CommunityDragon champion tags | After a terms check | 4 |
| C20 | Percentile and radar views, no "MVP" badges | | 3 |
| C21 | Deployment, backups, monitoring | | 2, 7 |
| C22 | Match assistant chatbot against the enemy champions | Champion facts only; needs Riot's OK | 6 |

Built so far, 2026-12-27: A20 to A23, A28 (ranked sampler only), B1, B9, B11 (without most banned and our usual), B12, B22, B23, C3 to C7, C9, C10, C13, C14, C16, C17, C22 (chat through Ollama, not yet tried with a real model).

## Player pages (added 2026-12-27)

Built: a page for each player with numbers against ranked, pros and Solo Queue, form over time, champions, every game and what to work on. Code: `routes/players.py`, `web/src/Player.tsx`.

## Second check against the code (2026-12-27)

Found missing and built: pro wards by role (`pro_wards.json`), "Do we tilt?", the player's usual on the pro lines, runes and items against the lane opponent and the enemies' damage (B15, B16), a pro comparison with a written summary on each player page.

Different from the originals:

- **B15, B16:** whole rune pages are saved only for games read from now on. Buying order isn't shown: it needs each game's timeline, which would halve collecting speed.
- **B6:** the running win chance follows picks only, not runes and items. pre-game-guide's figures for those are its own fits and weren't tested here.
- **Pro wards** are lists of places. The bush shapes for flex-review's map (`bushes.json`) aren't in its repo.

Not built: "Does extra farm help?" (needs 20,000 ranked timelines), which role pros pick at each turn (that data isn't in the repo), death chains against chance (flex-review's longer tilt test). A29 to A34 stay research tools, not pages. B29 pro strength was tested and made the win chance worse, so it is off.

## Live draft, China and collecting (added 2026-12-27)

- **Live draft** (after `pre-game-guide`'s `DraftRoom.tsx`): bans, side and picks in one place, in the real order. Suggestions and who should pick first are worked out again after every champion. Code: `web/src/Draft.tsx`, `board.ts`.
- **Chinese super server:** win, pick and ban rates, and China-wide counters into the lane opponent. Shown only. Code: `api/src/synergy/china.py`.
- **Is it collecting?** A line on the draft page with games in the last hour, and each region behind it. Code: `routes/collecting.py`, `web/src/Collecting.tsx`.
- **Ripple, the chat** (C22, extended): works in the draft room, in game and without any champions entered. It looks up runes, items, lanes, partners, abilities and general advice for each question. Code: `api/src/synergy/coach.py`, `analysis/pairs.py`, `assistant.py`, `web/src/Ripple.tsx`.
