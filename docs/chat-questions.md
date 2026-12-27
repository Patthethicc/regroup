# What players ask, and what Ripple answers from

Collected on 2026-12-27 from the 600 highest-voted League of Legends questions on [Arqade](https://gaming.stackexchange.com/questions/tagged/league-of-legends) (Stack Exchange, CC BY-SA), read through its public API, with a few thread titles from GameFAQs, MOBAFire and Riot's old forums that a web search showed. About 190 of the titles were about playing. The questions below are in our own words.

Reddit isn't in here: it refuses automated readers, and so do its mirrors.

| What they ask | Examples | Ripple's facts |
|---|---|---|
| Countering a champion (most often) | How do I counter Tryndamere, Ahri, support Zyra? Why does Talon counter mid champions? | Best and worst lanes from our ranked games and China, abilities, Riot's tips |
| A lane as one champion against another | Akali into Morgana, Veigar into Morgana, a ranged champion into Shyvana | The pair's record with its number of games, both champions' abilities |
| Runes | Which runes for Ahri? How do I choose runes? | The two most used pages, keystones, what changes for the lane opponent |
| Items | What beats tanks, healing, true damage? When is penetration better than damage? | Items finished most, changes against magic or physical teams, anti-heal and resistance lists |
| Partners | Which support fits my ADC? Who works with Yasuo or Anivia? | Partners who do better than expected, champions by effect (knock-ups, hooks, shields) |
| Picks, bans and team composition | What makes a good five? What do I pick into this? | The board, its suggestions, each suggestion's lane and abilities |
| Losing or winning | I get zoned. My lane is lost. What do I do after winning lane? | General advice |
| Teamfights | How do we break a siege? What does a support do in fights? | General advice, abilities |
| Waves, roaming, vision, jungle | When do I push, freeze, roam, ward or gank? | General advice |
| Bad teammates | What do I do with a bad ADC? | General advice. It never rates people |

Questions about accounts, the client, prices and old game modes are left out.

`python -m synergy.assistant_check` asks a real model 24 of these. `tests/test_coach.py` checks the lookups without a model.
