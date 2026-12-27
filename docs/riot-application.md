# Riot production key application

Checked against Riot's developer policies on 2026-12-27.

## Product name

Regroup

## Short description

Regroup helps groups of friends who play Ranked Flex together learn from their games. They review past matches as a team, agree on one or two things to practise, and prepare champion picks for the next one.

## Product description

Regroup is a free website for groups of League of Legends players who play Ranked Flex together. It works on phones and computers. Most stat sites look at one player. Regroup looks at what a group does together and helps it improve as a team.

**How people use it**

1. A player signs in with Discord, creates a group and shares an invite link.
2. Each member adds their own Riot ID (gameName#tagLine).
3. Regroup imports the Ranked Flex games in which at least four members played on the same team.
4. The group reads reviews and trends, writes notes, sets practice goals and prepares its next draft.

**Features**

- **Match review:** a timeline of the turning points, a map of deaths and objectives, each member's numbers next to professional players in the same role, and one or two suggestions to practise.
- **Team trends:** habits that go with wins and losses, vision, objectives, and progress on practice goals over many games.
- **Player pages:** members see their own form, champions and gaps to professional play. There is no rating, rank or MMR estimate.
- **Draft practice:** a board where the group tries out picks and bans. It always shows several options with reasons, how many games each number comes from, and how uncertain it is. The players decide.
- **Champion reference for a second screen:** abilities, cooldowns and Riot's own tips for the champions in the match, on a separate web page. An optional chat explains the same published champion facts. There is no overlay, and it does not read the game client, memory or live events such as enemy cooldowns or positions.
- **Preparation for opponents:** a short private report on the recent ranked and Clash games of a Clash team, or of up to five opponents the group has agreed to play. Members must confirm this first, because looking up strangers from champion select isn't allowed. Reports are deleted after 14 days.

**Riot API use**

| API | Why |
| --- | --- |
| Account-V1 | Turn a Riot ID into an account |
| Match-V5, with timelines | Import the group's Ranked Flex games, members' recent Solo Queue numbers, and ranked games for champion statistics |
| League-V4 | Find ranked games between Gold and Emerald for those statistics |
| Spectator-V5 | When a member presses a button, fill in the champions of the match they are in |
| Clash-V1 | Find a member's Clash opponents for a preparation report |
| LoL-Status-V4 | Check that the key works |
| Data Dragon | Champion, item and rune names, facts and pictures |

**Fair play and privacy**

- Players outside the group are never named in match reviews, and Regroup never tries to identify players the game hides.
- Champion statistics are kept without any player identity.
- It does not cover Arena and shows no augment or Arena item win rates. It does not show custom games.
- A group's data is visible only to its members. A member can share a single review by link, with names hidden unless they choose otherwise.
- Members can download their data and delete their account.
- The API key stays on the server. Requests are cached and queued to stay within the rate limits.
- Free, with no ads and no payments.
- Professional match data comes from Leaguepedia (CC BY-SA 3.0), with credit.

Regroup isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

## Question to add to the application

> The champion page can be opened on a phone during a match. The optional chat only explains published champion facts and offers several options. It never sees the live match state. Is this acceptable, or should the chat be switched off while a match is running?

## Before sending

- The site must be online at its final address and show the same name as this application. Riot says it is unlikely to approve a website that isn't complete.
- Give the reviewer a way in: an invite link or a demo group. Everything is behind Discord sign-in, and Riot must be able to see how the site is used.
- Link the `/privacy` and `/how` pages.
- Ask for a **personal** key for the private release first. It covers the developer and a small private community.
- Until the production key is granted, don't open the site to the public, not even as a beta.
