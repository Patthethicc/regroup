# Design

A familiar dark stats app, lit by the game's own art. Owner approved it on 2026-12-27. Sample of later screens: `docs/design/chosen-look.html`.

- **Theme:** dark is the default for everyone, whatever their device setting. Light is one press away and remembered on that device (`web/src/theme.ts`).
- **Colour:** neutral charcoal and off-white, as tokens at the top of `web/src/style.css`. Blue means your team and nothing else, apart from focus rings and ticks. Coral means opponents. Main buttons are off-white. Never rely on colour alone: your team's portraits are round, opponents' square.
- **Type:** Barlow Condensed 700 for page titles and big numbers, because it covers Vietnamese. The device's own font for everything else.
- **The map is the interface:** when something has a place in the game, show it there. A team stands in its lanes; a review shows where people were.
- **Art:** only where it means something: a champion somebody played, or the sign-in page. Art comes from Riot's Data Dragon; update it each patch. Never invent art or stats to fill space.
- **Page tops:** the group page and each player open on wide art of a champion they really played (the top scorer of the newest game, or a player's most played), fading into the page under a large name. Names keep their own capitals.
- **Wins and losses:** a win is the page turned inside out, a loss is plain. The word is always there too. In a strip or chart, filled is a win and hollow a loss.
- **Players:** each stands on tall art of their most played champion.
- **No boxes by default:** group with space and thin lines. The player wall and the game tiles are the only grids of blocks. No other card grids, no initials in circles, no decorative icons, glows or gradients. Corners are 3px.
- **Phones:** one part of a page at a time, chosen with buttons, sized to fit a 360 by 740 screen without scrolling. Long lists get Previous and Next buttons. From 56rem wide, show every part at once.
- **Touch targets:** at least 44px.
- **Menu:** Games, Players, Trends, Champions, Lineups, Draft, In game, Scouting. Always at the top on desktop. On phones, Games and Players are bottom buttons and the rest are buttons on the group page.
- **Always shown:** the Riot notice, on sign-in and under People on phones, on every page on desktop.

## Update, 2026-12-27: pre-game-guide's newest look

This replaces earlier rules where they differ.

- **Colour:** near-black (`#07080b`) with ice blue in the dark, ice white with navy and strong blue in the light. Blue is our team, and also what is chosen or the main button. Coral or red is opponents and bad numbers.
- **Shape:** square corners. Panels sit on `--panel`. One large slanted facet behind the page is the only ornament.
- **Type:** headings, big numbers and desktop buttons in Barlow Condensed capitals. Names keep their own capitals.
- **Buttons over scrolling, on every size:** a phone shows one part, picked at the bottom. Desktop shows a few parts side by side, picked under the title (`Views` in `bits.tsx`, with matching sets in `style.css`).
- **Next to pros:** `ProLines`. The middle line is the average pro, a filled square is the player, an empty one their usual. Words say the same for screen readers.
- **Draft room on desktop:** our five left, theirs right, over champion art; win chance bar and bans on top.
- **Ripple:** the River Sprite (`web/src/art/ripple.webp`, Riot's art) speaks in a bubble. It floats, squashes while thinking, hops when it answers or is poked, and pales when something failed. One playful remark per answer at most. Nothing moves with reduced motion.
- **Live draft:** one place for bans, side and picks. It shows whose turn it is and the ten picks in order. On their turn you type what they took; on yours, one answer, who should pick first, and a short list. Pressing a champion picks it, Why explains it.
