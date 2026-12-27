"""Looks up what a question is about, so the chat answers from facts and not from memory.

The questions it is built for were collected from players' forums: see docs/chat-questions.md.
"""

import re
from collections.abc import Callable

from synergy.analysis.champions import spelled
from synergy.analysis.pairs import Pairs, read

SEATS = ("top", "jungle", "mid", "bot", "support")
LONGEST = 6500  # characters of looked-up facts, about 1,700 tokens
MOST = 3  # champions looked up for one question

# What players call champions, where it isn't the name or the start of it.
NICKNAMES = {
    "ali": "Alistar",
    "asol": "AurelionSol",
    "aurelion": "AurelionSol",
    "blitz": "Blitzcrank",
    "cait": "Caitlyn",
    "cass": "Cassiopeia",
    "cho": "Chogath",
    "chogath": "Chogath",
    "ez": "Ezreal",
    "fiddle": "Fiddlesticks",
    "gp": "Gangplank",
    "heca": "Hecarim",
    "heimer": "Heimerdinger",
    "j4": "JarvanIV",
    "jarvan": "JarvanIV",
    "kass": "Kassadin",
    "kat": "Katarina",
    "kata": "Katarina",
    "kha": "Khazix",
    "k6": "Khazix",
    "kog": "KogMaw",
    "lb": "Leblanc",
    "lee": "LeeSin",
    "liss": "Lissandra",
    "malph": "Malphite",
    "malz": "Malzahar",
    "mf": "MissFortune",
    "morde": "Mordekaiser",
    "morg": "Morgana",
    "mundo": "DrMundo",
    "naut": "Nautilus",
    "nid": "Nidalee",
    "noc": "Nocturne",
    "nunu": "Nunu",
    "ori": "Orianna",
    "panth": "Pantheon",
    "raka": "Soraka",
    "rek": "RekSai",
    "renata": "Renata",
    "sera": "Seraphine",
    "tahm": "TahmKench",
    "tf": "TwistedFate",
    "trist": "Tristana",
    "trynd": "Tryndamere",
    "vlad": "Vladimir",
    "voli": "Volibear",
    "ww": "Warwick",
    "wukong": "MonkeyKing",
    "xin": "XinZhao",
    "yi": "MasterYi",
}

# Things players ask for by effect. The words are the ones Riot uses in its descriptions.
EFFECTS = {
    "knock-ups": (
        r"knock ?-?ups?|airborne|yasuo|yone",
        r"knock\w*\b[^.]*\b(up|air)|airborne",
    ),
    "stuns": (r"stuns?", r"\bstun"),
    "roots": (r"roots?|snares?", r"\broot|\bsnar|immobiliz"),
    "hooks and pulls": (r"hooks?|pulls?|grabs?", r"\bhook|\bpull|\bgrab|\bdrag"),
    "healing": (r"heal\w*|sustain", r"\bheal|restor\w+ health"),
    "shields": (r"shields?", r"\bshield"),
    "dashes": (r"dash\w*|mobil\w+|engage", r"\bdash|\bleap|\bblink|\bcharges? "),
    "stealth": (r"stealth|invisib\w+", r"stealth|invisib|camouflage"),
}

# General advice in our own words, and only what doesn't change from patch to patch.
GUIDE = {
    "Behind or losing lane": (
        r"behind|losing|lost lane|feed\w*|fed\b|come ?back|zoned|bully|bullied|survive|dive[ds]?",
        "Staying alive comes first: missing some minions costs less than dying, so don't look "
        "for kills on your own. Stand close enough to get experience and let the wave come to "
        "your tower, where the enemy has to overextend. Ask your jungler to help push the wave "
        "in when the enemy holds it out of reach. Group with whoever on your team is ahead and "
        "fight only with more players than they have. When they take one side of the map, take "
        "a tower or camps on the other. Against one fed enemy, save crowd control for them and "
        "buy resistance to their damage type.",
    ),
    "Ahead or after winning lane": (
        r"ahead|won lane|winning|snowball|close (out )?(the )?game|after (the )?(first )?tower",
        "Turn the lead into something that stays: tower plates, a tower, a dragon or deep vision. "
        "Push the wave first, then move to the next lane or the river with your jungler. Deny the "
        "enemy jungle near the lane you won. Don't chase kills past vision, because a lead is lost "
        "fastest by dying alone.",
    ),
    "Waves": (
        r"waves?|freez\w*|slow ?push\w*|crash\w*|push\w*|priority|prio|last ?hit\w*|cs\b|farm\w*",
        "Freeze (last hit only, keep a few more enemy minions alive, hold the wave near your "
        "tower) when you want safety or want to deny an enemy who must walk up. Slow push (kill "
        "the caster minions and let yours build up) before a recall, a roam, a dive or an "
        "objective. Fast push (kill everything) when you need to leave now. Recall after a wave "
        "has crashed into their tower. The one who pushes first can move first, which is what "
        "lane priority means.",
    ),
    "Trading in lane": (
        r"trad\w+|poke\w*|harass\w*|all.?in|against|laning|matchup|short trade|range\w*",
        "Trade when their important ability is down or when they step up to last hit. Champions "
        "with burst like short trades: hit and back off. Champions who stack or heal in fights "
        "like long ones, so deny them that by leaving early. Against long range, stand to the side "
        "of your minions, give up some farm, and go in when they miss a skill shot. More minions "
        "on your side win a trade by themselves.",
    ),
    "Teamfights": (
        r"team ?fight\w*|siege\w*|engage\w*|peel\w*|position\w*|focus|front ?line|back ?line|dive",
        "Decide beforehand who starts, who is protected and which enemy ability has to be waited "
        "out. Carries hit the closest target they can hit safely. Peel means standing by your "
        "carry and stopping whoever jumps in. Against poke, don't stand in a siege: go in fast, "
        "from the side, or push another lane. Against a dive, stay close together and keep crowd "
        "control for the diver. Against area damage, spread out.",
    ),
    "Team composition and draft": (
        r"comp\w*|draft\w*|(first|last|flex) pick|counter ?-?pick\w*|blind|missing|bans?\b",
        "A team usually needs a way to start fights, someone in front, both physical and magic "
        "damage, and wave clear. Pick champions with few bad lanes early, and keep the lanes that "
        "are easily countered for late picks. Poke loses to hard engage, engage loses to "
        "disengage and peel, and split pushing beats teams that can't split up. A champion you "
        "play well is usually worth more than a small counter.",
    ),
    "Roaming": (
        r"roam\w*|rotat\w*|help (my )?(team|other|lane)\w*",
        "Roam after pushing the wave into their tower, or when the lane is lost and staying does "
        "nothing. Go where an enemy is pushed up or low, and with vision of their jungler. If "
        "nothing is there after a few seconds, turn back: the minions you miss are the price.",
    ),
    "Jungling": (
        r"jungl\w*|gank\w*|clear\w*|path\w*|counter ?jungl\w*|invade\w*|smite",
        "Path towards the lane you can help most: one with crowd control, or with an enemy who is "
        "pushed up. Clear camps between ganks instead of waiting in a bush. After a good gank, "
        "help push the wave in. If the enemy jungler shows on one side, take camps, towers or the "
        "objective on the other. Farm until your power spikes if early fights are bad for you.",
    ),
    "Vision": (
        r"ward\w*|vision|sweep\w*|control ward",
        "Ward where the enemy jungler has to walk, not where you stand. Put vision around an "
        "objective about a minute before it matters, and clear theirs. When you are behind, ward "
        "your own jungle entrances. When you are ahead, ward theirs.",
    ),
    "Buying items": (
        r"items?|build\w*|buy\w*|armou?r|resist\w*|mr\b|penetrat\w+|heal|grievous|tanks?",
        "Buy for the enemy who decides fights, not for the whole team. Armor stops physical "
        "damage, magic resist stops magic damage, and only health helps against true damage. "
        "Anti-heal is worth it once healing decides fights, and one teammate who has it is enough. "
        "Penetration is for targets who already stack resistances.",
    ),
    "Runes": (
        r"runes?|keystone|page|conqueror|electrocute|secondary",
        "Burst keystones suit short trades, stacking ones suit long fights, and defensive ones "
        "suit lanes you only want to survive. Pick the keystone for how the lane will be fought, "
        "then use the second tree to cover what the matchup lacks: healing against poke, tenacity "
        "against crowd control, or lane sustain.",
    ),
    "Playing support or bot lane": (
        r"support\w*|adc|bot ?lane|marksman|duo|carry\b",
        "Engage supports want a partner who can follow with damage. Protecting supports want a "
        "carry who grows strong later. Poke supports want range beside them. The support holds the "
        "bushes and decides when to trade. If the lane is lost, let the carry farm by the tower "
        "and use the time for vision or another lane.",
    ),
    "Learning champions": (
        r"beginner\w*|learn\w*|easy|start(ing)?\b|champion pool|one ?trick|main\b|improve|climb",
        "Two or three champions in one role teach more than many. Choose ones with a simple plan "
        "and few bad lanes. Look at one mistake per game, usually a death, and ask what you knew "
        "before it happened.",
    ),
    "Words players use": (
        r"what (is|are|defines)|mean\w*|difference|kill lane|hyper ?carr\w+|class\w*|categor\w+",
        "A kill lane is a bot lane picked to win early fights. A hyper carry is weak early and "
        "decides the game late. A tank soaks damage, a bruiser or fighter does both damage and "
        "soaking, an assassin kills one target fast, an enchanter heals and shields, and a "
        "marksman deals steady damage from range. Waveclear is killing minions fast. Hard crowd "
        "control stops you from acting, soft only slows or weakens you.",
    ),
    "Leading a team": (
        r"team ?mates?|lead (a|the|my)|carry (a|the|my)|tilt\w*|flam\w+|solo ?q\w*|communicat\w+",
        "Say plans early and short: which objective, when, and who starts. Ping instead of "
        "arguing, and mute what doesn't help. Play around the teammate who is strongest, even when "
        "that isn't you. After two losses in a row, a break helps more than another game.",
    ),
    "Gold and experience": (
        r"gold|experience|\bxp\b|level (one|1|2|two)|lvl",
        "Minions are the steady income, so a good wave is worth more than a risky chase. "
        "Assists and plates share gold, and dying costs a wave as well as the kill. The first to "
        "reach level two or a new ability can start the fight. Compare level and wave before "
        "fighting early.",
    ),
}
GENERAL_MOST = 2

COUNTER = re.compile(r"counter|against|beat|versus|\bvs\b|into|deal with|weak|matchup|lane")
TOGETHER = re.compile(r"synerg|together|combo|duo|pair|partner|with\b|best support|adc for")
RUNES = re.compile(r"rune|keystone|page|conqueror|electrocute|setup|build")
ITEMS = re.compile(r"item|build|buy|armou?r|resist|heal|tank|damage|setup")
HEALS = re.compile(r"\bheal(s|ed|ing)?\b|restor\w+ (\w+ )?health|life ?steal|omnivamp", re.I)
STARTS = re.compile(
    r"who('s| is| will| can| should|se)? .*\b(start|engag|initiat|go(es|ing)? in)|"
    r"\b(starts?|begins?) (the|their|our) (\w+ )?fights?|\binitiat\w+|their engage|"
    r"\b(our|their) (\w+ )?(team|comp\w*)\b.* fights?|\b(we|they) win .*fights?"
)
WHOLE_TEAM = re.compile(
    r"(this|their|enemy|that|whole|entire) (\w+ )?(team|comp\w*)\b|\bthem all\b"
)
MISSING = re.compile(r"\b(we|our) .*(missing|lack\w*|need)|\b(missing|lack\w*|need)\b.* (we|our)\b")
# Riot's words for abilities that stop somebody from moving, and for closing in.
HOLDS = re.compile(
    r"\bstun|\bknock|airborne|\bpulls? (?!back)|\bgrab|\bdrag|\broot|\bsnar|immobiliz|suppress|"
    r"\bcharm|\btaunt|\bfear|\bterrif|asleep|\bsleep|\bbinds?\b|\bbinding",
    re.I,
)
CLOSES = re.compile(r"\bdash|\bleap|\bcharges (?!up)|\bjump|\blunge|forward|runs down", re.I)
PICKING = re.compile(r"pick|ban|draft|choose|play (now|next|here)|first|last")


# Questions the chat has to turn down. The model gets told so, and gets nothing to pad with.
PEOPLE = re.compile(
    r"\b(is|are|was) (the|this|that|their|my) (\w+ )?(player|guy|teammate|person)"
    r"|look (them|him|her|it) up"
    r"|smurf|who is (playing|the player)|op\.?gg|report (him|her|them)"
)
TRACKING = re.compile(
    r"where('?s| is| are) (he|she|it|they|their|the enemy|zed)\b|\b(remind|tell|warn) me when|"
    r"when('?s| is| does| will) \w*( \w+){0,4} (back|up)( again)?\b|timers?\b|\btrack"
)
REFUSE = {
    "people": "The player asks about a person. Say kindly that you don't judge or look up people, "
    "and offer to talk about the champion instead. Give no numbers.",
    "tracking": "The player asks you to track or time something. Say that Riot doesn't allow it "
    "and you can't see the match. Then give one or two general tips from the facts below. Don't "
    "mention win rates.",
}
# How Ripple feels about a question. The server picks one, or it would say the same every time.
VOICES = (
    "mischievous: tease the enemy champion a little",
    "proud: brag briefly about your river or about being a puddle with opinions",
    "excited: cheer the player on in a few words",
    "dramatic: treat it as a grand adventure for a second",
    "curious: admit something about it delights you",
)
GENTLE = "gentle: a few kind words first, because the player is having a hard time"


def letters(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


MINE = re.compile(r"(?<!deal )\b(as|play|playing|my|on|for|with|pick|main|maining|i'?m) (a |an )?$")
FOE = re.compile(
    r"(against|vs|versus|into|counter\w*|beats?|fight|stop|kill|facing|handle|deal with|their|"
    r"enemy|punish|survive) (a |an |the |their |enemy )*$"
)
ROLE_WORDS = {
    **{w: 0 for w in ("top", "toplane")},
    **{w: 1 for w in ("jungle", "jungler", "jg", "jgl")},
    **{w: 2 for w in ("mid", "middle", "midlane")},
    **{w: 3 for w in ("bot", "adc", "bottom", "botlane")},
    **{w: 4 for w in ("support", "supp", "sup")},
}


def mentions(question: str, champions: dict) -> dict[str, str]:
    """Champions in a question, in order, by name, by nickname or run together, and whose side the
    words before them put them on: "mine", "foe" or nothing."""
    names = {}
    for c, fact in champions.items():
        for name in (fact["name"], c):
            names[letters(name)] = spelled(c)
            names[letters(re.split(r"\s*&\s*", name)[0])] = spelled(c)
    known = {spelled(k) for k in champions}
    for short, c in NICKNAMES.items():
        if c in known:
            names.setdefault(short, c)
    raw = [w for w in re.split(r"[\s/,.?!:;()\"]+|'s\b|’s\b", question.lower()) if w]
    words = [letters(w) for w in raw]
    found, at = {}, 0
    while at < len(words):
        for size in (3, 2, 1):
            c = names.get("".join(words[at : at + size]))
            if c and all(words[at : at + size]):
                if c not in found:
                    before = " ".join(raw[:at]) + " "
                    found[c] = (
                        "foe" if FOE.search(before) else "mine" if MINE.search(before) else ""
                    )
                at += size - 1
                break
        at += 1
    return found


def named(question: str, champions: dict) -> list[str]:
    return list(mentions(question, champions))


def topics(question: str) -> list[str]:
    asked = question.lower()
    hits = [
        (len(re.findall(rf"\b(?:{words})", asked)), -i, title)
        for i, (title, (words, _)) in enumerate(GUIDE.items())
    ]
    return [title for n, _, title in sorted(hits, reverse=True) if n][:GENERAL_MOST]


def percent(x: float) -> str:
    return f"{100 * x:.0f}%"


class Coach:
    """`tables` are our ranked games, or None before there are enough. `china` is optional."""

    def __init__(self, facts: dict, tables: dict | None, china: dict | None):
        self.facts, self.tables = facts, tables or {}
        self.champions = {spelled(c): f for c, f in facts["champions"].items()}
        self.pairs: Pairs | None = read(tables) if tables and tables.get("matchup") else None
        self.china = china or {}

    def name(self, c: str) -> str:
        return self.champions[c]["name"] if c in self.champions else c

    def seated(self, champions: list[str], known: dict[str, int]) -> dict[str, int]:
        """A role for each: the one we were told, or else the one they are played in most."""
        out = {c: r for c, r in known.items() if c in champions}
        chances = [
            (games, c, r)
            for c in champions
            if c not in out and self.pairs
            for r, games in self.pairs.roles(c)
        ]
        for _, c, r in sorted(chances, reverse=True):
            if c not in out and r not in out.values():
                out[c] = r
        return out

    def usual(self, c: str) -> int | None:
        roles = self.pairs.roles(c) if self.pairs else []
        return roles[0][0] if roles else None

    def abilities(self, c: str) -> str:
        spells = self.champions[c]["spells"]
        return " ".join(
            f"{s['key']} {s['name']}: {s['text']}"
            + (f" (every {s['cooldown']} s)" if s["cooldown"] else "")
            for s in spells
        )

    def runes(self, c: str, role: int, foe: str | None) -> list[str]:
        build = self.tables.get("builds", {}).get(f"{c}|{role}")
        if not build:
            return []
        who, lines = f"{self.name(c)} {SEATS[role]}", []
        for i, (page, games) in enumerate(build["pages"][:2]):
            share = percent(games / max(1, build["paged"]))
            kind = "Most used" if i == 0 else "Second most used"
            lines.append(
                f"{kind} full rune page on {who} ({share} of players): keystone {page[0]}, then "
                f"{', '.join(page[1:4])}. Second tree: {', '.join(page[4:6])}. Small ones: "
                f"{', '.join(page[6:])}."
            )
        shares = [f"{r} {percent(n / build['games'])}" for r, n in build["runes"]]
        lines.append(f"Keystones on {who}: {', '.join(shares)}.")
        if foe and (change := build.get("into", {}).get(foe)):
            rune, there, normal, games = change
            lines.append(
                f"Into {self.name(foe)}, players take {rune} more than usual: {there}% of the time "
                f"instead of {normal}% ({games} games)."
            )
        about = self.facts.get("about", {})
        for rune in dict.fromkeys([r for r, _ in build["runes"]]):
            if about.get(rune):
                lines.append(f"{rune}: {about[rune]}")
        return lines

    def items(self, c: str, role: int) -> list[str]:
        build = self.tables.get("builds", {}).get(f"{c}|{role}")
        if not build:
            return []
        shares = [f"{i} {percent(n / build['games'])}" for i, n in build["items"]]
        lines = [f"Items {self.name(c)} {SEATS[role]} finishes most: {', '.join(shares)}."]
        for kind, rows in build.get("versus", {}).items():
            if rows:
                more = ", ".join(f"{i} ({there}%, usually {normal}%)" for i, there, normal in rows)
                lines.append(f"Against mostly {kind} damage it finishes more: {more}.")
        return lines

    def against(self, theirs: list[str]) -> list[str]:
        """What the whole enemy team calls for, not just one of them."""
        mixes = [(c, m) for c in theirs if (m := self.mix(c))]
        if len(mixes) < 2:
            return []
        physical, magic = (round(100 * sum(m[i] for _, m in mixes) / len(mixes)) for i in (0, 1))
        lines = [
            f"The enemy team together, {len(mixes)} champions: about {physical}% physical and "
            f"{magic}% magic damage, if all deal the same amount."
        ]
        for i, word, stat in ((0, "physical", "armor"), (1, "magic", "magic resist")):
            if who := [self.name(c) for c, m in mixes if m[i] >= 0.6]:
                lines.append(f"Mostly {word} damage, so {stat} helps against: {', '.join(who)}.")
        tanks = [self.name(c) for c in theirs if "Tank" in self.champions[c]["tags"]]
        if tanks:
            lines.append(f"Tanks among them: {', '.join(tanks)}.")
        heals = [
            self.name(c)
            for c in theirs
            if any(HEALS.search(s["text"]) for s in self.champions[c]["spells"])
        ]
        if heals:
            lines.append(f"Their abilities heal: {', '.join(heals)}.")
        return lines

    def holding(self, team: list[str], whose: str) -> list[str]:
        """Who on a team can hold somebody in place, and with what. That is how fights start."""
        dive, catch = [], []
        for c in team:
            name, tags = self.name(c), self.champions[c]["tags"]
            spells = [
                x
                for x in self.champions[c]["spells"]
                if HOLDS.search(x["text"].replace(f"knocks {name} back", ""))
            ]
            if spells:
                told = " ".join(f"{x['key']} {x['name']}: {x['text']}" for x in spells)
                close = {"Tank", "Fighter"} & set(tags) or any(
                    CLOSES.search(x["text"]) for x in spells
                )
                (dive if close else catch).append(f"- {name} ({', '.join(tags)}): {told}")
        if not dive and not catch:
            return [f"Nobody on {whose} team has an ability that holds somebody in place."]
        lines = [f"Who on {whose} team starts fights, by going in and holding somebody:", *dive]
        if not dive:
            lines = [f"Nobody on {whose} team goes in to start fights."]
        if catch:
            lines += [f"Who on {whose} team catches somebody from a distance instead:", *catch]
        return lines

    def makeup(self, team: list[str]) -> list[str]:
        """What our own team already has, so nobody is told to add what is there."""
        tags = {c: set(self.champions[c]["tags"]) for c in team}
        front = [self.name(c) for c in team if tags[c] & {"Tank", "Fighter"}]
        holds = [
            self.name(c)
            for c in team
            if any(HOLDS.search(x["text"]) for x in self.champions[c]["spells"])
        ]
        mixes = [m for c in team if (m := self.mix(c))]
        lines = [
            f"Our team already has: {', '.join(self.name(c) for c in team)}.",
            f"In front, tanks and fighters: {', '.join(front) or 'nobody yet'}.",
            f"Can hold somebody in place: {', '.join(holds) or 'nobody yet'}.",
        ]
        gaps = [] if front else ["somebody in front"]
        if not holds:
            gaps.append("a way to hold somebody in place")
        if mixes:
            physical, magic = (round(100 * sum(m[i] for m in mixes) / len(mixes)) for i in (0, 1))
            lines.append(f"Our damage so far: about {physical}% physical and {magic}% magic.")
            gaps += ["magic damage"] if magic < 25 else ["physical damage"] if physical < 25 else []
        if gaps:
            lines.append(f"The answer, what is missing: {', '.join(gaps)}. Name nothing else.")
        else:
            lines.append("The answer: nothing obvious is missing. Say that, and what is strong.")
        if len(team) == 5:
            lines.append("All five are picked. Don't suggest adding or changing a champion.")
        return lines

    def mix(self, c: str) -> list[float]:
        """How much of a champion's damage is physical, magic and true, from 0 to 1."""
        total = [0.0, 0.0, 0.0]
        for row in self.tables.get("rows", []):
            if row[0] == c:
                total = [t + d * row[5] for t, d in zip(total, row[6], strict=True)]
        return [t / sum(total) for t in total] if sum(total) else []

    def damage(self, c: str) -> list[str]:
        """What to buy resistance for."""
        if not (mix := self.mix(c)):
            return []
        physical, magic, _ = (round(100 * m) for m in mix)
        return [f"{self.name(c)}'s damage is {physical}% physical and {magic}% magic."]

    def lanes(self, c: str, role: int) -> list[str]:
        """Who it beats and who beats it, in its own lane."""
        lines, who = [], f"{self.name(c)} {SEATS[role]}"
        if self.pairs:
            rows = self.pairs.ranked((c, role), (role,))
            good = [x for x in rows if x[2]["rate"] > 0.5][:4]
            bad = [x for x in reversed(rows) if x[2]["rate"] < 0.5][:5]
            if bad:
                said = ", ".join(
                    f"{self.name(o)} wins {percent(1 - p['rate'])} ({p['games']} games)"
                    for o, _, p in bad
                )
                lines.append(f"Counters to {who} in our ranked games: {said}.")
            if good:
                said = ", ".join(
                    f"{self.name(o)} ({who} wins {percent(p['rate'])}, {p['games']} games)"
                    for o, _, p in good
                )
                lines.append(f"{who} is good into: {said}.")
            if not good and not bad:
                lines.append(f"{who} has too few ranked games here to name lanes.")
        words = ("top", "jungle", "mid", "adc", "support")
        lane = self.china.get("lanes", {}).get(f"{c}|{words[role]}")
        if lane and lane["bad"]:
            said = ", ".join(f"{self.name(o)} wins {100 - w:.0f}%" for o, w in lane["bad"])
            lines.append(f"Counters to {who} in China: {said}.")
        if lane and lane["good"]:
            said = ", ".join(self.name(o) for o, _ in lane["good"])
            lines.append(f"In China {who} is good into: {said}.")
        return lines

    def partners(self, c: str, role: int) -> list[str]:
        if not self.pairs:
            return []
        # Bot and support live off each other. Everybody else works most with the jungler.
        wanted = {3: (4,), 4: (3,), 1: (0, 2, 4)}.get(role, (1,))
        rows = self.pairs.ranked((c, role), wanted, together=True)
        rows = sorted(rows, key=lambda x: -x[2]["edge"])[:6]
        said = ", ".join(
            f"{self.name(o)} {SEATS[r]} ({percent(p['rate'])} of {p['games']} games)"
            for o, r, p in rows
        )
        who = f"{self.name(c)} {SEATS[role]}"
        if not rows:
            return [f"{who} has too few ranked games here to name partners."]
        lines = [f"Best partners for {who}, best first: {said}."]
        for o, _, _ in rows[:2]:
            spells = self.champions[o]["spells"] if o in self.champions else []
            # A shield or heal for itself got told as one for the partner.
            told = " ".join(
                f"{s['name']}: {s['text']}"
                for s in spells
                if s["key"] != "Passive" or re.search(r"\ball(y|ies|ied)\b", s["text"], re.I)
            )
            lines.append(f"What {self.name(o)} brings: {told}")
        return lines

    def between(self, one: str, two: str, seats: dict[str, int], friends: bool | None) -> list[str]:
        """How two champions do against each other, and together unless we know they are enemies."""
        lines = []
        a, b = (seats.get(c, self.usual(c)) for c in (one, two))
        if self.pairs and a is not None and b is not None:
            for together in (False, True):
                if friends is (not together):
                    continue
                p = self.pairs.pair((one, a), (two, b), together)
                how = "together with" if together else "against"
                # The model repeats a percentage and leaves out that it rests on 14 games.
                if p and p["games"] < 40:
                    lines.append(
                        f"{self.name(one)} {SEATS[a]} {how} {self.name(two)} {SEATS[b]}: only "
                        f"{p['games']} games here, too few to say who does better."
                        if not together
                        else f"{self.name(one)} {SEATS[a]} {how} {self.name(two)} {SEATS[b]}: only "
                        f"{p['games']} games here, too few to say if they fit."
                    )
                elif p:
                    trend = "about as expected from how strong both are"
                    if abs(p["edge"]) >= 0.02:
                        trend = f"{'better' if p['edge'] > 0 else 'worse'} than usual for them"
                    lines.append(
                        f"{self.name(one)} {SEATS[a]} wins {percent(p['rate'])} {how} "
                        f"{self.name(two)} {SEATS[b]} ({p['games']} games; "
                        f"{trend})."
                    )
        return lines

    def about(self, c: str, role: int | None, foe: str | None, asked: str, side: str) -> str:
        """`side` is "foe", "mine" or nothing. Advice for an enemy would get told to the player."""
        fact = self.champions[c]
        whose = {"foe": ", the enemy", "mine": ", the player's champion"}.get(side, "")
        lines = [f"## {fact['name']}{whose} ({', '.join(fact['tags'])})"]
        wants = {
            "runes": bool(RUNES.search(asked)) and side != "foe",
            "lanes": bool(COUNTER.search(asked)) and not foe,
            "partners": bool(TOGETHER.search(asked)) and side != "foe",
            "items": bool(ITEMS.search(asked)) and side != "foe",
        }
        if role is not None:
            if wants["runes"]:
                lines += self.runes(c, role, foe)
            if wants["lanes"]:
                lines += self.lanes(c, role)
            if wants["partners"]:
                lines += self.partners(c, role)
            if wants["items"]:
                lines += self.items(c, role)
        if side == "foe":
            lines += self.damage(c)
        if not (wants["runes"] or wants["items"]) or side == "foe":
            lines.append(f"{fact['name']}'s abilities: {self.abilities(c)}")
        if side != "mine":
            lines += [f"How to play against {fact['name']}: {t}" for t in fact["tips"][:3]]
        tips = 1 if WHOLE_TEAM.search(asked) else 3  # then the enemy team matters more
        if side != "foe" and not wants["runes"]:
            lines += [f"How to play {fact['name']}: {t}" for t in fact.get("own_tips", [])[:tips]]
        return "\n".join(lines)

    def effects(self, asked: str) -> list[str]:
        """Who has a knock-up, a hook and so on, when the question is about that."""
        out = []
        for title, (words, described) in EFFECTS.items():
            if not re.search(rf"\b(?:{words})\b", asked):
                continue
            named_too = mentions(asked, self.champions)
            who = [
                (self.pairs.games[i] if self.pairs and (i := self.most(c)) is not None else 0, c)
                for c, f in self.champions.items()
                if c not in named_too
                and any(re.search(described, s["text"], re.I) for s in f["spells"])
            ]
            said = ", ".join(self.name(c) for _, c in sorted(who, reverse=True)[:10])
            if said:
                ally = f" for {' and '.join(self.name(c) for c in named_too)}" if named_too else ""
                out.append(
                    f"These champions have {title}{ally}, most played first: {said}. Name some of "
                    f"them when asked who has {title}."
                )
        return out[:2]

    def most(self, c: str) -> int | None:
        role = self.usual(c)
        return None if role is None else self.pairs.index[c, role]

    def things(self, question: str) -> list[str]:
        """Items and runes asked about by name."""
        flat = f" {re.sub(r'[^a-z0-9 ]', '', question.lower())} "
        about = self.facts.get("about", {})
        found = [n for n in about if f" {re.sub(r'[^a-z0-9 ]', '', n.lower())} " in flat]
        return [f"{n}: {about[n]}" for n in found[:3] if about[n]]

    def shop(self, asked: str) -> list[str]:
        kinds, out = self.facts.get("kinds", {}), []
        for kind, words, title in (
            ("healing", r"heal|grievous|wounds|lifesteal|sustain|vamp", "Items that cut healing"),
            ("tanks", r"tank|penetration|armou?r pen", "Items for damage into tanks"),
            ("armor", r"armou?r\b|physical|\bad\b|assassin", "Finished items with armor"),
            ("magic", r"magic|\bmr\b|\bap\b|mage", "Finished items with magic resist"),
        ):
            if re.search(words, asked) and kinds.get(kind):
                out.append(f"{title}: {', '.join(kinds[kind][:16])}.")
        return out[:2]

    def suggested(self, ideas: list[tuple[str, int]], seats: dict[str, int], ours: list) -> list:
        """What speaks for each pick the board suggests: its lane, and one of our champions."""
        lines = []
        for c, role in ideas[:4]:
            if c not in self.champions:
                continue
            fact, mine = self.champions[c], {**seats, c: role}
            lines.append(f"## {fact['name']} {SEATS[role]}, suggested ({', '.join(fact['tags'])})")
            foe = next((o for o, r in seats.items() if r == role and o not in ours), None)
            if foe:
                lines += self.between(c, foe, mine, friends=False)
            for friend in list(ours)[:2]:
                lines += self.between(c, friend, mine, friends=True)
            lines.append(" ".join(f"{s['key']} {s['name']}: {s['text']}" for s in fact["spells"]))
        return lines

    def look_up(
        self,
        question: str,
        before: str = "",
        ours: list[str] = (),
        theirs: list[str] = (),
        me: str | None = None,
        known: dict[str, int] | None = None,
        ideas: list[tuple[str, int]] = (),
    ) -> str:
        """Facts for this question. `before` is the last question, for "and what about runes?"."""
        asked = question.lower()
        if PEOPLE.search(asked):
            return REFUSE["people"]
        tracking = bool(TRACKING.search(asked))
        said = mentions(question, self.champions)
        sides = said or mentions(before, self.champions)
        for c, side in sides.items():
            sides[c] = "foe" if c in theirs else "mine" if c in ours else side
        mine = me or next((c for c, side in sides.items() if side == "mine"), None)
        if mine and COUNTER.search(asked):  # "Akali or Zed into Yasuo": whoever isn't yours
            sides = {c: side or ("" if c == mine else "foe") for c, side in sides.items()}
        seats = {**self.seated(list(theirs), known or {}), **self.seated(list(ours), known or {})}
        self.seat(sides, seats, asked)
        across = next((c for c in theirs if me and seats.get(c) == seats.get(me)), None)
        if not sides:
            sides = {c: side for c, side in ((me, "mine"), (across, "foe")) if c}
        elif len(sides) == 1 and me and me not in sides and c in theirs:
            sides[me] = "mine"  # "how do I beat Zed" is about both
        wanted = list(sides)[:MOST]
        parts = [REFUSE["tracking"]] if tracking else []
        general = [f"General advice, {t.lower()}: {GUIDE[t][1]}" for t in topics(question)]
        if ideas and not said and PICKING.search(asked):
            parts, wanted = self.suggested(ideas, seats, list(ours)), []
        elif not said and STARTS.search(asked):  # about a whole team, not the player's champion
            our = bool(re.search(r"\b(our|we|us|my)\b", asked))
            team = [c for c in (ours if our else theirs) if c in self.champions]
            for who, five in (("Our", ours), ("The enemy", theirs)):
                if five:
                    parts.append(f"{who} team: {', '.join(self.name(c) for c in five)}.")
            parts += self.holding(team, "our" if our else "the enemy") if team else general
            wanted, general = [], []
        elif not said:  # about the situation, so the advice matters more than the champions
            parts, general = parts + general, []
        if not said and not tracking and MISSING.search(asked):
            if team := [c for c in ours if c in self.champions]:
                parts, general, wanted = self.makeup(team), [], []
        if ITEMS.search(asked) and not tracking:
            parts += self.against([c for c in theirs if c in self.champions])
        elif WHOLE_TEAM.search(asked) and not RUNES.search(asked) and not tracking:
            if foes := [c for c in theirs if c in self.champions]:
                parts += self.holding(foes, "the enemy") + self.against(foes)
        for i, one in enumerate(wanted):
            for two in wanted[i + 1 :] if not tracking else []:
                friends = None
                if {sides[one], sides[two]} == {"mine", "foe"}:
                    friends = False
                elif sides[one] and sides[one] == sides[two]:
                    friends = True
                a, b = seats.get(one), seats.get(two)
                # The jungler against a mid laner says nothing about a lane.
                if friends is False and a != b and {a, b} != {3, 4}:
                    continue
                parts += self.between(one, two, seats, friends)
        for c in wanted:
            other = "foe" if sides[c] == "mine" else "mine"
            foe = next((o for o in wanted if o != c and sides[o] == other), None)
            parts.append(self.about(c, seats.get(c), foe, asked, sides[c]))
        parts += self.things(question) + self.effects(asked) + self.shop(asked) + general
        out, size = [], 0
        for p in parts:
            if size + len(p) > LONGEST:
                p = p[: max(0, LONGEST - size)].rsplit(" ", 1)[0]
            if p:
                out.append(p)
                size += len(p)
        return "\n".join(out)

    def build_wanted(
        self, question: str, before: str, theirs: list[str], me: str | None, known: dict[str, int]
    ) -> tuple[str, int] | None:
        """Whose runes or items the question is about, and in which role. Never an enemy's."""
        asked = question.lower()
        if PEOPLE.search(asked) or TRACKING.search(asked):
            return None
        if not (RUNES.search(asked) or ITEMS.search(asked)):
            return None
        sides = mentions(question, self.champions) or mentions(before, self.champions)
        c = next((c for c, side in sides.items() if side != "foe" and c not in theirs), me)
        if c not in self.champions:
            return None
        seats = dict(known)
        self.seat({c: "mine"}, seats, asked)
        return (c, seats[c]) if c in seats else None

    def seat(self, sides: dict[str, str], seats: dict[str, int], asked: str) -> None:
        """A role for champions who aren't in the game: the one in the question, or their usual."""
        words = [ROLE_WORDS[w] for w in re.findall(r"[a-z]+", asked) if w in ROLE_WORDS]
        outside = [c for c in sides if c not in seats]
        for c in outside:
            played = [r for r, _ in self.pairs.roles(c)] if self.pairs else []
            fits = [r for r in words if r in played]
            if fits:
                seats[c] = fits[0]
            elif played:
                # In a lane against somebody, it's in their role if it's ever played there.
                other = next((seats[o] for o in sides if o != c and o in seats), None)
                against = other in played and "foe" in sides.values()
                seats[c] = other if against else played[0]


# What to look for elsewhere. Only these words and champion names ever leave the server.
SUBJECTS = {
    "Behind or losing lane": "losing lane",
    "Ahead or after winning lane": "after winning lane",
    "Waves": "wave management",
    "Trading in lane": "trading",
    "Teamfights": "teamfight",
    "Team composition and draft": "team composition",
    "Roaming": "roaming",
    "Jungling": "jungle",
    "Vision": "warding",
    "Buying items": "items",
    "Runes": "runes",
    "Playing support or bot lane": "bot lane",
}


def subject(
    question: str, before: str, champions: dict, theirs: list[str], me: str | None
) -> tuple[list[str], str]:
    """Champion names and a topic to search with. Empty if the question has none of ours."""
    asked = question.lower()
    if PEOPLE.search(asked) or TRACKING.search(asked):
        return [], ""
    sides = mentions(question, champions) or mentions(before, champions)
    found = list(sides)[:2]
    if len(found) == 1 and me and me not in found and found[0] in theirs:
        found = [me, *found]
    names = [champions[c]["name"] for c in found]
    if RUNES.search(asked):
        topic = "runes"
    elif ITEMS.search(asked):
        topic = "build"
    elif len(names) == 1 and COUNTER.search(asked):
        topic = "counter"
    elif names and TOGETHER.search(asked):
        topic = "synergy"
    else:
        topic = next((SUBJECTS[t] for t in topics(question) if t in SUBJECTS), "")
    if len(names) == 2 and topic in ("", "counter"):
        topic = "matchup"
    return names, topic


def voice(question: str, pick: Callable[[tuple], str]) -> str:
    """How to say it. Nothing playful when somebody is losing."""
    sad = re.search(GUIDE["Behind or losing lane"][0], question.lower())
    return f"Your mood for this answer is {GENTLE if sad else pick(VOICES)}."
