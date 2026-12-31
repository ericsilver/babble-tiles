"""Build the site's data files from an installed copy of Towers of Babble.

    python tools/build_data.py --game "D:/SteamLibrary/steamapps/common/Towers of Babble" --extract <dir>

<dir> holds levels.tsv, cursed.tsv and quests.tsv written by tools/extract/extract.ps1 (which runs
the game's own level, curse and quest code offline). The game folder is only read.

Writes docs/data/:
  words.txt    one line per playable word: "<word> <kind> <tokens...>"
  levels.txt   one line per level, in the order of the level words in words.txt
  meta.json    code tables, level-mod templates, tier table, counts, game build

Numbers in words.txt are the numbers the game shows. The game's loader (UnitDatabase.Load) turns
the raw file values into shown values like this, and the same is done here:
  tower damage        = raw + base_damage * (towerDamageBaselineScale - 1)        (5 -> 15)
  tower range         = raw + base_range * (towerRangeBaselineScale - 1)          (4 -> 5.32)
  harvester range     = base + (raw - base) * harvesterRangeBonusScale, if raw > base
"""
import argparse
import collections
import datetime
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# One letter per stat. Lower case = plain stats, upper case = specials (always "granted").
BASE_CODES = {  # towers
    "damage": "d", "range": "r", "attackInterval": "i", "health": "h", "armor": "a",
}
HARV_CODES = {"health": "h", "armor": "a", "harvestAmount": "m", "harvestInterval": "i", "harvestRange": "r"}
SPECIALS = collections.OrderedDict([
    ("crit", "C"), ("splash", "S"), ("pierce", "P"), ("slow", "W"), ("knockback", "K"), ("stun", "U"),
    ("poison", "O"), ("chain", "N"), ("multishot", "M"), ("armor_shred", "D"), ("heal_aura", "H"),
    ("dmg_buff_aura", "B"), ("firerate_buff_aura", "F"), ("armor_buff_aura", "A"), ("slow_aura", "L"),
    ("burn_aura", "R"), ("harvest_aura", "V"), ("multi_harvest", "X"), ("curse", "Z"),
])
# Stats a modifier can add to or multiply.
DELTA_CODES = {"damage": "d", "range": "r", "attack_speed": "s", "toughness": "h", "armor": "a",
               "harvest_amount": "m", "harvest_speed": "v"}
RES = {"wood": "w", "ore": "o", "crystal": "c"}
KIND = {"TOWER": "T", "HARVESTER": "H", "MODIFIER_QUALITY": "Q", "MODIFIER_ACTION": "A"}
SCRABBLE = dict(zip("abcdefghijklmnopqrstuvwxyz",
                    [1, 3, 3, 2, 1, 4, 2, 4, 1, 8, 5, 1, 3, 1, 1, 3, 10, 1, 1, 1, 1, 4, 4, 8, 4, 10]))
# Quests. Kind names are the game's (Quests.Kind). "key" is the site's word filter for quests that
# depend on the word made; "tip" is the game's tooltip (Quests.Tooltip) with {n} for the target.
# Targets, titles and pools are not listed here: they are read from quests.tsv.
QUESTS = collections.OrderedDict([
    ("BuildingsDestroyed", ("", "Have {n} of your buildings be destroyed by the enemy (doesn't count deleted buildings).")),
    ("UseLetterRare", ("letter", "Use {n} '{L}' tiles in completed words.")),
    ("UseLetterHigh", ("letter", "Use {n} '{L}' tiles in completed words.")),
    ("UseLetterMid", ("letter", "Use {n} '{L}' tiles in completed words.")),
    ("UseLetterCommon", ("letter", "Use {n} '{L}' tiles in completed words.")),
    ("Words7Plus", ("w7p", "Make {n} words of 7 or more letters.")),
    ("Words8Plus", ("w8p", "Make {n} words of 8 or more letters.")),
    ("WordsExactly3", ("len3", "Make {n} words of exactly 3 letters.")),
    ("WordsExactly4", ("len4", "Make {n} words of exactly 4 letters.")),
    ("WordsExactly5", ("len5", "Make {n} words of exactly 5 letters.")),
    ("WordsExactly6", ("len6", "Make {n} words of exactly 6 letters.")),
    ("WordsExactly7", ("len7", "Make {n} words of exactly 7 letters.")),
    ("MineNodes", ("", "Mine {n} resource nodes to 0.")),
    ("HoldWood", ("", "Have {n} wood at one time.")),
    ("HoldOre", ("", "Have {n} ore at one time.")),
    ("HoldCrystal", ("", "Have {n} crystal at one time.")),
    ("Word8Plus", ("w8p", "Make a word with 8 or more letters.")),
    ("TripleLetterWords", ("triple", "Make 2 words that each contain the same letter 3 or more times.")),
    ("QuadLetterWord", ("quad", "Make a word that contains the same letter 4 or more times.")),
    ("TwoPairWords", ("pairs", "Make 2 words that each contain two different letters twice.")),
    ("Word15Score", ("pts", "Make a word worth {P} or more points across all its tiles.")),
    ("YOnlyVowel", ("yonly", "Make a word with no A/E/I/O/U that uses a Y.")),
    ("OneConsonant6", ("vowelheavy", "Make a word of 6+ letters with at most two consonants.")),
    ("BeginEndSame", ("bookend", "Make 3 words that begin and end with the same letter.")),
    ("Palindromes", ("palin", "Make 2 palindromes (words that read the same backwards).")),
    ("SpecificWord", ("goal", "Make the word named in the quest.")),
    ("AllBuildings2Mods", ("", "Control 4 buildings that each hold 2 modifiers.")),
    ("ControlThreeSame", ("", "Control 3 copies of the exact same tower or harvester.")),
    ("DefinitionWord", ("mystery", "Make the 4- or 5-letter word whose definition the quest shows.")),
    ("RackClears", ("", "Use every letter on your rack {n} times (Rack Clear).")),
    ("MetaWord8Plus", ("", "Spell a meta word of 8 or more letters with your buildings.")),
    ("Word12Plus", ("w12p", "Make a word of 12 or more letters.")),
    ("ThreeClassBuildings", ("class", "Control a building that has at least 3 secret classes.")),
    ("CursedWordsMade", ("cursed", "Make {n} cursed words.")),
])
QUEST_LETTERS = {"UseLetterRare": "QXJZ", "UseLetterHigh": "FHVWYK", "UseLetterMid": "DGBCMP", "UseLetterCommon": "AEIOULNSTR"}
TIERS_INTERNAL = ["VeryEasy", "Easy", "Normal", "Hard", "VeryHard", "Nightmare", "Abyssal", "Void"]
TIERS = ["Normal", "Intermediate", "Advanced", "Hard", "Very Hard", "Nightmare", "Abyssal", "Void"]
MIN_LEN, MAX_LEN = 3, 15


def num(v):
    """Shortest text for a number: 12.90 -> 12.9, 5.0 -> 5."""
    s = ("%.4f" % float(v)).rstrip("0").rstrip(".")
    return "0" if s in ("", "-0") else s


def find_game(arg):
    if arg:
        return arg
    for lib in (r"C:\Program Files (x86)\Steam", r"D:\SteamLibrary", r"E:\SteamLibrary"):
        p = os.path.join(lib, "steamapps", "common", "Towers of Babble")
        if os.path.isdir(p):
            return p
    sys.exit("Game folder not found; pass --game")


def game_build(game):
    """Steam build id from the app manifest next to the install, or ''."""
    manifest = os.path.join(os.path.dirname(os.path.dirname(game)), "appmanifest_4984400.acf")
    try:
        m = re.search(r'"buildid"\s+"(\d+)"', open(manifest, encoding="utf8").read())
        return m.group(1) if m else ""
    except OSError:
        return ""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--game")
    ap.add_argument("--extract", required=True, help="folder with levels.tsv and cursed.tsv")
    ap.add_argument("--out", default=os.path.join(ROOT, "docs", "data"))
    a = ap.parse_args()
    game = find_game(a.game)
    sa = os.path.join(game, "TowersOfBabble_Data", "StreamingAssets")
    os.makedirs(a.out, exist_ok=True)

    catalog = json.load(open(os.path.join(sa, "units.json"), encoding="utf8"))
    balance = json.load(open(os.path.join(sa, "balance.json"), encoding="utf8"))
    blacklist = {l.strip().lower() for l in open(os.path.join(sa, "blacklist.txt"), encoding="utf8") if l.strip()}
    defaults = {d["kind"]: d for d in catalog["defaults"]}
    T0, H0 = defaults["TOWER"], defaults["HARVESTER"]
    dmg_add = T0["damage"] * (balance["towerDamageBaselineScale"] - 1)
    rng_add = T0["range"] * (balance["towerRangeBaselineScale"] - 1)
    hr_scale = balance["harvesterRangeBonusScale"]
    base = {  # shown base stats; a stat equal to its base is left out of words.txt
        "T": {"d": T0["damage"] + dmg_add, "r": T0["range"] + rng_add, "i": T0["attackInterval"], "h": T0["health"], "a": T0["armor"]},
        "H": {"h": H0["health"], "a": H0["armor"], "m": H0["harvestAmount"], "i": H0["harvestInterval"], "r": H0["harvestRange"]},
    }

    # ---- cursed words: every word in cursed_words.txt is a tower with base stats and a Curse special
    cursed, curse_effects = {}, []
    for line in open(os.path.join(a.extract, "cursed.tsv"), encoding="utf8"):
        p = line.rstrip("\n").split("\t")
        if p[0] == "#effect":
            if p[1] != "Unrolled":
                curse_effects.append(p[2].replace("CURSED: ", ""))
        elif not p[0].startswith("#") and len(p) >= 2:
            cursed[p[0]] = float(p[1])

    # ---- words
    rows, dropped = {}, collections.Counter()
    for u in catalog["units"]:
        w = u["word"].strip().lower()
        if w in blacklist:
            dropped["blacklist"] += 1
            continue
        if not (MIN_LEN <= len(w) <= MAX_LEN) or not re.fullmatch("[a-z]+", w):
            dropped["length"] += 1
            continue
        if w in cursed:
            continue  # replaced below
        k = KIND[u["kind"]]
        toks = []
        if k == "T":
            vals = {"d": u["damage"] + dmg_add, "r": u["range"] + rng_add, "i": u["attackInterval"],
                    "h": u["health"], "a": u.get("armor", 0.0)}
            toks += [c + num(vals[c]) for c in "drhai" if abs(vals[c] - base["T"][c]) > 1e-6]
        elif k == "H":
            hr = u["harvestRange"]
            if hr > H0["harvestRange"]:
                hr = H0["harvestRange"] + (hr - H0["harvestRange"]) * hr_scale
            vals = {"h": u["health"], "a": u.get("armor", 0.0), "m": u["harvestAmount"], "i": u["harvestInterval"], "r": hr}
            toks += [c + num(vals[c]) for c in "mirha" if abs(vals[c] - base["H"][c]) > 1e-6]
            toks.append("t" + "".join(RES[r] for r in sorted(u["harvestResources"], key="wood ore crystal".split().index)))
        else:
            for d in u.get("deltas", []):
                if d["op"] == "grant":
                    toks.append(SPECIALS[d["stat"]] + num(d["value"]))
                else:
                    toks.append(DELTA_CODES[d["stat"]] + {"add": "+", "mult": "*"}[d["op"]] + num(d["value"]))
        for s in u.get("specials", []):
            toks.append(SPECIALS[s["name"]] + num(s["value"]))
        rows[w] = (k, toks, k in "TH")
    in_units_levels = {w for w, r in rows.items() if r[2]}
    for w, v in cursed.items():
        if w in blacklist or not (MIN_LEN <= len(w) <= MAX_LEN):
            continue
        rows[w] = ("T", ["Z" + num(v)], False)  # level flag fixed below

    # ---- levels
    levels = {}
    tmpl_ix, templates, tmpl_load = {}, [], []
    factions, terrains = [], []
    tier_of = {}

    def idx(lst, v):
        if v not in lst:
            lst.append(v)
        return lst.index(v)

    for line in open(os.path.join(a.extract, "levels.tsv"), encoding="utf8"):
        p = line.rstrip("\n").split("\t")
        w, kv = p[0], dict(x.split("=", 1) for x in p[4:])
        descs = kv["Descriptions"].split("|") if "Descriptions" in kv else []
        inlevel = set(kv["InLevelDescriptions"].split("|")) if "InLevelDescriptions" in kv else set()
        toks = []
        for d in descs:
            params = []

            def grab(m):
                params.append(m.group(1) if m.lastindex else m.group(0))
                return "'?'" if m.group(0).startswith("'") else "#"
            t = re.sub(r"'(\w)'|\d+(?:\.\d+)?", grab, d)
            if t not in tmpl_ix:
                tmpl_ix[t] = len(templates)
                templates.append(t)
                tmpl_load.append(d not in inlevel)
            toks.append(str(tmpl_ix[t]) + (":" + ",".join(params) if params else ""))
        levels[w] = "%d%d%s" % (idx(factions, p[2]), idx(terrains, p[3]), ";".join(toks))
        tier_of[w] = TIERS_INTERNAL.index(kv["Difficulty"])
        score = sum(SCRABBLE[c] for c in w) + 1.5 * len(w)
        assert abs(score - float(p[1])) < 1e-6, (w, score, p[1])

    for w in list(rows):
        k, toks, _ = rows[w]
        rows[w] = (k, toks, w in levels)
    missing = [w for w in levels if w not in rows]
    assert not missing, missing[:5]
    extra = [w for w in in_units_levels if w not in levels]
    assert not extra, extra[:5]

    words = sorted(rows)
    with open(os.path.join(a.out, "words.txt"), "w", encoding="utf8", newline="\n") as f:
        for w in words:
            k, toks, is_level = rows[w]
            # lower-case kind letter = a tower or harvester that is not a level (cursed-only words)
            f.write(" ".join([w, k if (is_level or k in "QA") else k.lower()] + toks) + "\n")
    with open(os.path.join(a.out, "levels.txt"), "w", encoding="utf8", newline="\n") as f:
        for w in words:
            if rows[w][2]:
                f.write(levels[w] + "\n")

    # tier thresholds straight from the extractor's tables
    tables = {}
    for line in open(os.path.join(a.extract, "tables.txt"), encoding="utf8"):
        p = line.rstrip("\n").split("\t", 1)
        if len(p) == 2:
            tables[p[0]] = p[1]
    tiers = []
    for i, t in enumerate(TIERS_INTERNAL):
        spec = dict(x.split("=") for x in tables["tier.%s.Spec" % t].strip("{}").split("; "))
        tiers.append({
            "name": TIERS[i], "min": float(tables["tier.%s.TierMinScore" % t]), "waves": int(spec["waves"]),
            "modCost": int(spec["modCount"]), "intensity": float(spec["intensity"]), "endBoss": spec["endBoss"] == "1",
            "scoreMult": float(tables["tier.%s.ScoreMult" % t]), "rank": i,
            "levels": sum(1 for v in tier_of.values() if v == i),
        })
        assert tables["rank.%s.TierName" % t] == TIERS[i]

    # ---- quests: kinds, pools, targets and titles from the game's own code (QuestDump)
    quests, q_consts, q_elig, goal_words = [], {}, [], []
    for line in open(os.path.join(a.extract, "quests.tsv"), encoding="utf8"):
        p = line.rstrip("\n").split("\t")
        if p[0] == "#consts":
            q_consts = dict(x.split("=") for x in p[1:])
        elif p[0] == "#goalWords":
            goal_words = p[1].split()
        elif p[0] == "#elig":
            q_elig.append((p[1], p[2]))
        elif not p[0].startswith("#"):
            kid, name, pool, minor_target, by_tier, title = int(p[0]), p[1], p[2], p[3], p[4], p[5]
            key, tip = QUESTS[name]
            major = "major" in pool
            q = {"id": kid, "name": name, "pool": "major" if major else "minor", "key": key, "title": title, "tip": tip}
            if major:
                q["byTier"] = [int(x) for x in by_tier.split(",")]
                q["target"] = q["byTier"][-1]
            elif minor_target.isdigit():
                q["target"] = int(minor_target)
            else:
                q["target"] = 1   # the two goal-word quests, which need Unity to pick a word
            if name in QUEST_LETTERS:
                q["letters"] = QUEST_LETTERS[name]
                q["title"] = re.sub(r"^USE (\d+) \w+s$", r"USE \1 {L}s", title)   # the dump names one sample letter
            quests.append(q)
    assert [q["name"] for q in quests] == list(QUESTS), "quest kinds changed in the game"
    base_elig = dict(q_elig)["default"]
    for q in quests:
        q["offered"] = base_elig[q["id"]] != "0"
        q["tip"] = q["tip"].replace("{n}", str(q["target"])).replace("{P}", q_consts["HighScoreWordPoints"])
    by_name = {q["name"]: q for q in quests}
    by_name["SpecificWord"]["title"] = "MAKE '<WORD>'"
    by_name["DefinitionWord"]["title"] = "MYSTERY WORD"
    assert by_name["Word15Score"]["title"] == "A %s+ POINT WORD" % q_consts["HighScoreWordPoints"]
    # which single level rules stop a quest from being offered: [rule, kinds removed]
    elig = []
    for rule, row in q_elig:
        if rule != "default":
            removed = [i for i, c in enumerate(row) if c == "0" and base_elig[i] == "1"]
            if removed:
                elig.append([rule, removed])
    # mystery-word candidates: Quests.PickGoalWord(DefinitionWords, needDefinition, 4..5 letters)
    defs = {d["w"].lower() for d in json.load(open(os.path.join(sa, "definitions.json"), encoding="utf8"))["defs"] if d.get("d")}
    lo, hi = int(q_consts["MysteryMinLen"]), int(q_consts["MysteryMaxLen"])
    mystery = []
    for line in open(os.path.join(sa, "definition_quest_words.txt"), encoding="utf8"):
        w = line.strip().lower()
        if w and not w.startswith("#") and lo <= len(w) <= hi and w in rows and w in defs and w not in mystery:
            mystery.append(w)
    goal_words = [w for w in goal_words if w in rows]
    quest_meta = {
        "unlockRank": 4,   # PlayerRank.MinorQuestsUnlocked / MajorQuestsUnlocked: rank >= 4
        "pointsWord": int(q_consts["HighScoreWordPoints"]),
        "list": quests, "elig": elig, "goalWords": goal_words, "mysteryWords": " ".join(sorted(mystery)),
        "minorRewardWeights": {"Damage": 35, "Health": 30, "Range": 20, "Armor": 15},
    }
    # Quests.MinorRewardValue: 5 damage (plus 1 for every three quests claimed), or the same budget spent on
    # another stat at the stat costs in balance.json; health rounds to a whole number, range and armor to 0.25.
    cost = {c["stat"]: c["value"] for c in balance["cost"]}
    quest_meta["minorReward"] = {
        "damage": 5, "health": round(5 * cost["damage"] / cost["toughness"]),
        "range": max(0.25, round(5 * cost["damage"] / cost["range"] * 4) / 4),
        "armor": max(0.25, round(5 * cost["damage"] / cost["armor"] * 4) / 4),
    }

    kinds = collections.Counter(r[0] for r in rows.values())
    meta = {
        "built": datetime.date.today().isoformat(),
        "gameBuild": game_build(game),
        "counts": {"words": len(words), "towers": kinds["T"], "harvesters": kinds["H"], "quality": kinds["Q"],
                   "action": kinds["A"], "levels": len(levels), "cursed": sum(1 for w in cursed if w in rows),
                   "droppedBlacklist": dropped["blacklist"], "droppedLength": dropped["length"]},
        "base": base,
        "specials": {v: k for k, v in SPECIALS.items()},
        "deltas": {v: k for k, v in DELTA_CODES.items()},
        "tiers": tiers,
        "factions": factions, "terrains": terrains,
        "templates": templates, "loadoutOnly": [i for i, x in enumerate(tmpl_load) if x],
        "curseEffects": curse_effects,
        "quests": quest_meta,
        "rankNames": tables["rankstatic.Names"].strip("[]").split(","),
        "letterWeights": dict(zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ",
                                  [9, 2, 2, 4, 12, 2, 3, 2, 9, 1, 1, 4, 2, 6, 8, 2, 1, 6, 4, 6, 4, 2, 2, 1, 2, 1])),
    }
    json.dump(meta, open(os.path.join(a.out, "meta.json"), "w", encoding="utf8"), separators=(",", ":"))

    for name in ("words.txt", "levels.txt", "meta.json"):
        print("%-11s %9d bytes" % (name, os.path.getsize(os.path.join(a.out, name))))
    print(meta["counts"], "templates:", len(templates))
    print("quests:", len(quests), "goal words:", len(goal_words), "mystery words:", len(mystery))


if __name__ == "__main__":
    main()
