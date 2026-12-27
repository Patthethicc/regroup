# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack
React, TypeScript and Vite for the site; Python and FastAPI behind it. Agreed in task_plan.md.

## Users
League of Legends players in one or more fixed groups on the SEA servers, with starters, subs and friends. They use it on a phone or a second screen between games, and on a computer for longer reviews. Team owners and coaches manage rosters and notes.

## Product Purpose
Review past Ranked Flex games as a team, and prepare champion picks for the next one.

## Operating Context
Used between games. The match assistant is the only part meant for use during a match, on a second screen with no overlay. Hosted on the owner's home server through Tailscale Funnel.

## Capabilities and Constraints
- Must work on phones as well as computers.
- Private release first; public only after Riot grants a production key.
- No player ratings or ranks. No "MVP" badges.
- Every figure shows its sample size, and says when there aren't enough games.
- English only (assumed). Sign-in through Discord (assumed).
- Name: Regroup, chosen 2026-12-27.
- Look: a familiar dark stats app with official game art (champion art and portraits, map, items, runes). Sample: `docs/design/chosen-look.html`. Approved 2026-12-27; rules in `DESIGN.md`.

## Product Principles
1. Say how sure a number is.
2. Offer choices with reasons, never orders.
3. At most two things to work on at a time.
4. A group's data is private unless the group shares it.

## Words

- **Group:** any number of people, each signed in with Discord. Data is kept apart by group.
- **Team:** up to five people from one group, one for each position. A person can be in several teams.
- **Riot ID:** each person adds their own, and needs one to be put in a team.

## Accessibility & Inclusion
Target WCAG 2.2 AA (working assumption).
