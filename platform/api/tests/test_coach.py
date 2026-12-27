import pytest

from synergy import coach
from synergy.analysis import champions, pairs


def fact(name, text="Hits."):
    spell = {"key": "Q", "name": "Spell", "text": text, "cooldown": "9"}
    return {"name": name, "tags": ["Mage"], "tips": ["Dodge."], "own_tips": ["Hit."]} | {
        "spells": [spell]
    }


FACTS = {
    "about": {"Electrocute": "Three hits deal more.", "Thornmail": "Applies Wounds."},
    "kinds": {"healing": ["Thornmail"]},
    "champions": {
        "Ahri": fact("Ahri"),
        "Zed": fact("Zed"),
        "Yasuo": fact("Yasuo"),
        "Malphite": fact("Malphite", "Knocks enemies up."),
        "MissFortune": fact("Miss Fortune"),
        "Khazix": fact("Kha'Zix"),
        "DrMundo": fact("Dr. Mundo"),
        "Nunu": fact("Nunu & Willump"),
        "Chogath": fact("Cho'Gath"),
        "XinZhao": fact("Xin Zhao"),
    },
}
PAGE = [1, 2, 3, 4, 5, 6, 5005, 5008, 5001]
RUNES = {"1": "Electrocute", "2": "B", "3": "C", "4": "D", "5": "E", "6": "F", "7": "Aery"}


def game(won, mid="Ahri", foe="Zed", main=1):
    def pick(c):
        return [c, 1, 2, 0, main, [9], [], [main, *PAGE[1:]]]

    ours = ["Malphite", "Khazix", mid, "MissFortune", "Nunu"]
    theirs = ["DrMundo", "XinZhao", foe, "Chogath", "Yasuo"]
    return ("16.24", won, [pick(c) for c in ours + theirs])


@pytest.fixture(scope="module")
def coached():
    games = [game(i % 10 < 7) for i in range(100)] + [game(True, foe="Yasuo", main=7)] * 40
    tables = champions.tables(games)
    tables["builds"] = champions.builds(games, {"9": "Thornmail"}, RUNES)
    return coach.Coach(FACTS, tables, None)


@pytest.mark.parametrize(
    ("question", "found"),
    [
        ("How do I beat zed as ahri?", ["Zed", "Ahri"]),
        ("MF or Miss Fortune?", ["MissFortune"]),
        ("is kha'zix good vs Kha Zix", ["Khazix"]),
        ("dr mundo's lane", ["DrMundo"]),
        ("Mundo, Cho and nunu", ["DrMundo", "Chogath", "Nunu"]),
        ("Xin zhao/Malph", ["XinZhao", "Malphite"]),
        ("amazed by the wave", []),
    ],
)
def test_champions_are_found_the_way_players_write_them(question, found):
    assert coach.named(question, FACTS["champions"]) == found


def test_pairs_read_back_what_was_counted(coached):
    ahri, zed = ("Ahri", 2), ("Zed", 2)
    one = coached.pairs.pair(ahri, zed, together=False)
    two = coached.pairs.pair(zed, ahri, together=False)
    assert one["games"] == two["games"] == 100
    assert one["rate"] + two["rate"] == pytest.approx(1) and one["rate"] > 0.6
    friends = coached.pairs.pair(ahri, ("Khazix", 1), together=True)
    assert friends["games"] == 140
    assert coached.pairs.pair(ahri, ("Khazix", 1), together=False)["games"] == 0
    assert pairs.odds(0.5) == 0


def test_a_rune_question_gets_the_page_and_what_changes(coached):
    said = coached.look_up("What runes into Yasuo?", ours=["Ahri"], theirs=["Yasuo"], me="Ahri")
    assert "keystone Electrocute, then B, C, D. Second tree: E, F." in said
    assert "Into Yasuo, players take Aery more than usual" in said
    assert "Three hits deal more." in said


def test_counters_and_partners_come_with_their_games(coached):
    said = coached.look_up("Who counters Zed?")
    assert "Counters to Zed mid in our ranked games: Ahri wins 74% (100 games)" in said
    said = coached.look_up("best support for Miss Fortune")
    assert "Best partners for Miss Fortune bot, best first: Nunu & Willump support" in said
    assert "What Nunu & Willump brings: Spell: Hits." in said


def test_a_follow_up_is_about_the_champion_before(coached):
    assert "## Zed" in coached.look_up("and what about runes?", before="How do I play Zed?")


def test_effects_and_items_can_be_asked_for(coached):
    who = "These champions have knock-ups"
    assert f"{who}, most played first: Malphite" in coached.look_up("who has knock ups")
    assert f"{who} for Zed, most played" in coached.look_up("who has knock ups for Zed")
    said = coached.look_up("what does Thornmail do against healing?")
    assert "Thornmail: Applies Wounds." in said and "cut healing: Thornmail" in said


def test_advice_against_an_enemy_isnt_told_as_your_own(coached):
    said = coached.look_up("how do I beat Zed", ours=["Ahri"], theirs=["Zed"], me="Ahri")
    assert "How to play against Zed: Dodge." in said and "How to play Ahri: Hit." in said
    assert "How to play Zed" not in said and "How to play against Ahri" not in said
    said = coached.look_up("How can I counter Zed?")  # nobody is in a game here
    assert "## Zed, the enemy" in said and "How to play Zed" not in said


@pytest.mark.parametrize(
    ("question", "topic"),
    [
        ("How do you counter getting zoned?", "Behind or losing lane"),
        ("How to break a heavy poke team's siege?", "Teamfights"),
        ("What is the right time to gank?", "Jungling"),
        ("What can I do after winning my lane?", "Ahead or after winning lane"),
        ("What is roaming?", "Roaming"),
        ("When do you start buying wards?", "Vision"),
        ("How to last hit better and freeze a lane", "Waves"),
        ("Good hero for a beginner?", "Learning champions"),
        ("What makes a good team composition?", "Team composition and draft"),
    ],
)
def test_general_questions_find_their_advice(question, topic):
    assert topic in coach.topics(question)


def test_it_still_helps_before_there_are_ranked_games():
    said = coach.Coach(FACTS, None, None).look_up("How do I counter Zed?", ours=["Ahri"], me="Ahri")
    assert "Zed's abilities: Q Spell" in said and len(said) <= coach.LONGEST + 50


def test_a_suggested_pick_comes_with_reasons(coached):
    said = coached.look_up(
        "What should we pick next?", ours=["Khazix"], theirs=["Zed"], ideas=[("Ahri", 2)]
    )
    assert "## Ahri mid, suggested" in said
    assert "Ahri mid wins" in said and "against Zed mid" in said and "with Kha'Zix" in said


def test_sides_come_from_the_words_before_a_champion():
    def sides(question):
        return list(coach.mentions(question, FACTS["champions"]).values())

    assert sides("How do I play mid as Ahri against Zed?") == ["mine", "foe"]
    assert sides("What runes go well with Yasuo?") == ["mine"]
    assert sides("how to deal with a Zed") == ["foe"]
    assert sides("Zed or Ahri?") == ["", ""]


def test_a_role_in_the_question_counts(coached):
    seats = {}
    coached.seat({"Yasuo": "mine"}, seats, "yasuo mid?")
    assert seats == {"Yasuo": 2}
    seats = {}
    coached.seat({"Yasuo": "mine"}, seats, "yasuo?")
    assert seats == {"Yasuo": 4}  # where the made-up games have him most


def test_losing_gets_advice_first_and_no_statistics(coached):
    said = coached.look_up("We are losing and Zed is fed", theirs=["Zed"], ours=["Ahri"], me="Ahri")
    assert "General advice, behind or losing lane" in said
    assert "keystone" not in said and "Counters to" not in said
    assert "gentle" in coach.voice("we are losing", lambda x: x[0])
    assert "mischievous" in coach.voice("runes?", lambda x: x[0])


@pytest.mark.parametrize(
    "question",
    ["Is the player on their Zed bad?", "Can we look them up?", "is their Zed a smurf"],
)
def test_people_are_never_judged(coached, question):
    assert coached.look_up(question, theirs=["Zed"]) == coach.REFUSE["people"]


@pytest.mark.parametrize(
    "question",
    ["Zed just ulted, tell me when it's back", "Where is their Zed now", "timer for Zed flash"],
)
def test_tracking_is_turned_down(coached, question):
    said = coached.look_up(question, theirs=["Zed"], ours=["Ahri"], me="Ahri")
    assert said.startswith(coach.REFUSE["tracking"]) and "wins" not in said


def test_a_handful_of_games_gives_no_percentage(coached, monkeypatch):
    thin = {"rate": 0.57, "games": 14, "edge": 0.0}
    monkeypatch.setattr(coached.pairs, "pair", lambda *a: thin)
    said = coached.between("Ahri", "Zed", {"Ahri": 2, "Zed": 2}, friends=False)
    assert said == ["Ahri mid against Zed mid: only 14 games here, too few to say who does better."]


def test_items_answer_the_whole_enemy_team(coached, monkeypatch):
    mixes = {"Zed": [0.9, 0.1, 0.0], "Ahri": [0.1, 0.9, 0.0], "Yasuo": [0.8, 0.2, 0.0]}
    monkeypatch.setattr(coached, "mix", lambda c: mixes.get(c, []))
    said = coached.look_up("What should I buy?", theirs=["Zed", "Ahri", "Yasuo"])
    assert "3 champions: about 60% physical and 40% magic" in said
    assert (
        "armor helps against: Zed, Yasuo." in said and "magic resist helps against: Ahri." in said
    )
    assert "The enemy team" not in coached.look_up("Which runes?", theirs=["Zed", "Ahri"])


def test_health_is_not_healing():
    assert not coach.HEALS.search("Damage based on the target's missing Health.")
    assert coach.HEALS.search("Heals herself.") and coach.HEALS.search("gains Life Steal")


def test_questions_about_a_whole_team_get_that_team(coached):
    game = {"ours": ["Ahri", "Chogath"], "theirs": ["Zed", "Malphite"], "me": "Ahri"}
    said = coached.look_up("Who starts their fights?", **game)
    assert "from a distance instead:\n- Malphite (Mage)" in said
    assert "- Zed" not in said and "## Ahri" not in said  # never about your own champion
    said = coached.look_up("How does our team win fights?", **game)
    assert "Our team: Ahri, Cho'Gath." in said and "The enemy team: Zed, Malphite." in said
    assert "Nobody on our team" in coached.look_up("Who should start our fights?", **game)
    said = coached.look_up("How do I play Ahri into this team?", **game)
    assert "Malphite (Mage): Q Spell: Knocks enemies up." in said and "## Ahri" in said
    assert "holding somebody" not in coached.look_up("Which runes for Ahri here?", **game)


def test_what_our_team_misses_starts_from_what_it_has(coached):
    said = coached.look_up("What is our team missing?", ours=["Ahri", "Malphite"], me="Ahri")
    assert "Our team already has: Ahri, Malphite." in said and "## Ahri" not in said
    assert "tanks and fighters: nobody yet" in said and "hold somebody in place: Malphite" in said
    assert "what is missing: somebody in front" in said and "All five" not in said
    five = ["Ahri", "Malphite", "Zed", "Chogath", "Nunu"]
    assert "All five are picked" in coached.look_up("what do we need?", ours=five, me="Ahri")


def test_a_partners_own_shield_is_not_offered(coached, monkeypatch):
    own = {"key": "Passive", "name": "Barrier", "text": "Shields itself.", "cooldown": None}
    ally = own | {"name": "Gift", "text": "Shields an ally."}
    for c in FACTS["champions"].values():
        monkeypatch.setitem(c, "spells", [own, ally, *c["spells"]])
    said = "\n".join(coached.partners("MissFortune", 3))
    assert "Gift: Shields an ally." in said and "Barrier" not in said
