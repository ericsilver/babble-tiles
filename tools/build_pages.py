"""Write the static text pages (rules.html, about.html, sponsors.html) from the extracted data.

    python tools/build_pages.py

Reads docs/data/meta.json, docs/data/words.txt, build/extract/tables.txt, build/extract/levels.tsv and
build/extract/cursed.tsv. Every table on the rules page is computed here, so the page follows the
game build the data was read from.
"""
import collections
import html
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.path.join(ROOT, "docs")
# Where the site is served and whether search engines may list it: tools/site.json, written by tools/set_domain.py.
SITE_CFG = json.load(open(os.path.join(ROOT, "tools", "site.json"), encoding="utf8"))
DOMAIN = SITE_CFG["base"].rstrip("/")
NOINDEX = "" if SITE_CFG.get("index") else '<meta name="robots" content="noindex">\n'
REPO = SITE_CFG.get("repo", "").rstrip("/")
FINDER = "https://sittch.github.io/TowersOfBabbleWordFinder/"                 # Mootzfeldt's finder, hosted
FINDER_SRC = "https://github.com/Mootzfeldt/TowersOfBabbleWordFinder"
STEAM_THREAD = "https://steamcommunity.com/app/4984400/discussions/0/564801048991120255/"
# The signs in the top bar. index.html carries the same block by hand; keep the two alike.
SIGN = f"""<nav class="signs" aria-label="About this site">
    <a class="vegas v-cheat" href="cheat.html" title="What the game's developer thinks of word finders"><span class="vegas-text">Cheat mode!</span></a>
    <a class="vegas v-spon" href="sponsors.html" title="Sponsored words: what the flags are and how to sponsor one"><span class="vegas-text">Sponsored!</span></a>
    <a class="vegas v-imp" href="feedback.html" title="Tell us what is wrong or missing"><span class="vegas-text">Improvable!</span></a>
    <a class="vegas v-imi" href="{REPO}" title="The source code on GitHub" rel="noopener"><span class="vegas-text">Imitable!</span></a>
  </nav>"""
# The game link (a companion program that reads the running game) is not published with the site, so the
# public pages do not describe it. Set to True if its source is ever released alongside.
LINK_PUBLIC = False
e = html.escape

meta = json.load(open(os.path.join(SITE, "data", "meta.json"), encoding="utf8"))
tables = {}
for line in open(os.path.join(ROOT, "build", "extract", "tables.txt"), encoding="utf8"):
    p = line.rstrip("\n").split("\t", 1)
    if len(p) == 2:
        tables[p[0]] = p[1]
TI = ["VeryEasy", "Easy", "Normal", "Hard", "VeryHard", "Nightmare", "Abyssal", "Void"]
TIER = [t["name"] for t in meta["tiers"]]
PTS = dict(zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ", [1, 3, 3, 2, 1, 4, 2, 4, 1, 8, 5, 1, 3, 1, 1, 3, 10, 1, 1, 1, 1, 4, 4, 8, 4, 10]))
DISPLAY_WAVES = [5, 7, 8, 10, 12, 13, 14, 16]
N = "{:,}".format


def page(title, desc, path, body, cls="page"):
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)}</title>
<meta name="description" content="{e(desc)}">
{NOINDEX}<link rel="canonical" href="{DOMAIN}/{path}">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(desc)}">
<meta property="og:image" content="{DOMAIN}/og.png">
<meta name="theme-color" content="#0d1220">
<link rel="stylesheet" href="style.css?v=18">
<script src="config.js"></script>
</head>
<body class="{cls}">
<header class="top">
  <a class="brand" href="./" aria-label="Babbletiles home"><img src="logo.svg" alt="Babbletiles" width="316" height="34">
  <span class="brand-sub">Unofficial word finder for <b>Towers of Babble</b></span></a>
  {SIGN}
  <nav class="links" aria-label="Pages" style="margin-left:auto"><a href="./">Word finder</a><a href="./#m=l">Loadout planner</a><a href="./#m=p">Metaword finder</a><a href="rules.html">Rules</a><a href="about.html">About</a></nav>
</header>
<main class="doc">
{body}
</main>
<div class="fine"><span>Unofficial fan tool. Not affiliated with or endorsed by Everybody House Games. Towers of Babble belongs to its owners.</span>
<span>Follows the approach of <a href="{FINDER}">Mootzfeldt's Word Finder</a>. Data from game build {e(meta.get("gameBuild") or "?")}, read {e(meta["built"])}.</span></div>
<script>(function(){{var c=window.BR_CONFIG||{{}};if(!c.adsenseClient)return;var s=document.createElement("script");s.async=true;s.crossOrigin="anonymous";s.src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client="+encodeURIComponent(c.adsenseClient);document.head.appendChild(s);}})();</script>
</body>
</html>
"""


def table(head, rows, num=()):
    h = "<div class=\"scroll\"><table><thead><tr>" + "".join(f'<th{" class=n" if i in num else ""}>{e(x)}</th>' for i, x in enumerate(head)) + "</tr></thead><tbody>"
    for r in rows:
        h += "<tr>" + "".join(f'<td{" class=n" if i in num else ""}>{x}</td>' for i, x in enumerate(r)) + "</tr>"
    return h + "</tbody></table></div>"


# ---------------------------------------------------------------------------------------------
# Level mods: where each appears, how often, and what it costs
# ---------------------------------------------------------------------------------------------
def mod_specs():
    out = {}
    for name in ("AllMods", "LoadoutMods"):
        for m in re.finditer(r"\{id=(\w+); cost=(\d+); minTier=(\w+); mutex=(\d+); weight=([\d.]+); conflicts=([^}]*)\}", tables["static." + name]):
            out.setdefault(m.group(1), {"cost": int(m.group(2)), "min": TI.index(m.group(3)), "list": name})
    return out


def level_stats():
    tmpl, by_tier, texts = collections.Counter(), collections.defaultdict(collections.Counter), collections.defaultdict(collections.Counter)
    per_tier = collections.Counter()
    for line in open(os.path.join(ROOT, "build", "extract", "levels.tsv"), encoding="utf8"):
        p = line.rstrip("\n").split("\t")
        kv = dict(x.split("=", 1) for x in p[4:])
        t = TI.index(kv["Difficulty"])
        per_tier[t] += 1
        for d in (kv["Descriptions"].split("|") if "Descriptions" in kv else []):
            k = re.sub(r"\d+(\.\d+)?", "#", re.sub(r"'\w'", "'?'", d))
            tmpl[k] += 1
            by_tier[k][t] += 1
            texts[k][d] += 1
    return tmpl, by_tier, texts, per_tier


def mod_label(k, seen):
    """The mod as the game words it. A mod with a few variants lists them; one with many shows its range."""
    if len(seen) == 1:
        return e(next(iter(seen))), ""
    if "'?'" in k:
        letters = sorted({re.search(r"'(\w)'", d).group(1) for d in seen})
        nums = sorted({re.search(r"\d+", d).group(0) for d in seen if re.search(r"\d", d)}, key=int)
        label = k.replace("the letter '?'", "one set letter").replace("'?'", "one set letter")
        if nums:
            label = label.replace("#", f"{nums[0]} to {nums[-1]}" if len(nums) > 1 else nums[0])
        return e(label), "Letter: " + " ".join(letters) + "."
    if len(seen) <= 3:
        return " <br>".join(e(d) for d in sorted(seen, key=lambda d: [float(x) for x in re.findall(r"\d+(?:\.\d+)?", d)])), ""
    vals = sorted(float(re.search(r"\d+(\.\d+)?", d).group(0)) for d in seen)
    return e(k.replace("#", "N", 1).replace("#", "N")), f"N runs from {vals[0]:g} to {vals[-1]:g}."


GROUPS = [
    ("Rules on the words you spell", r"^(Only words|Words |Every word you make must)"),
    ("Rules that depend on what you have built", r"^(Towers must all|Each new)"),
    ("Rules on the tiles you draw", r"^(You never receive|Your rack never|Each wave only|#% of drawn|A letter used|Every word you make rerolls|Rack rerolls|Rack reroll prices|Your starting rack|Rack upgrades|Letter upgrades)"),
    ("Rules on starting buildings", r"^(Your starting buildings|You can only bring|Starting towers)"),
    ("Rules on towers and buildings", r"^(Your towers|Your buildings|Towers |Buildings |Only # of your towers|You cannot have|Your building limit|You can hold|Relic drafts|At the end of each wave|After waves|Each wave, last|Protect)"),
    ("Enemy and wave mods", r"."),
]
NOTES = {
    "Words must use the same letter twice": "Any letter used twice, next to each other or not.",
    "Words cannot repeat a letter": "No letter may appear twice anywhere in the word.",
    "Words must start with a vowel": "A, E, I, O, U or Y.",
    "Words must end with a vowel": "A, E, I, O, U or Y.",
    "Words must start with a consonant": "Anything except A, E, I, O, U. Y is allowed.",
    "Words must end with a consonant": "Anything except A, E, I, O, U. Y is allowed.",
    "Words need a letter worth #+ points": "Letter points as on the tiles (table above).",
    "Words need two letters worth #+ points": "Two tiles that each meet the value, which can be the same letter.",
    "Your starting buildings must have the same letter twice in a row": "Two identical letters side by side, as in FF or OO.",
    "Your starting buildings must start with a vowel": "A, E, I, O or U. Y does not count here.",
    "Your starting buildings can't have more than one of the same letter": "Checked per word.",
    "Towers must all start with different letters": "Helpless civilians are not counted.",
    "Your towers have # base damage": "Only the base of 15 changes; a word's bonus damage is kept.",
    "Your towers have # base range": "Only the base of 5.32 changes; a word's bonus range is kept.",
    "Your buildings have # base HP": "Only the base changes; a word's bonus HP is kept.",
    "Enemies are immune to poison & burn": "Poison and burn-aura words do nothing here.",
    "Enemies are immune to stun, knockback, slow & dizzy": "Stun, knockback, slow and slow-aura words do nothing here.",
    "Starting towers can only hold one mod": "On every Abyssal and Void level.",
}


def mods_section():
    tmpl, by_tier, texts, per_tier = level_stats()
    h = ""
    used = set()

    def share(k, t):
        x = 100 * by_tier[k][t] / per_tier[t]
        return f"{TIER[t]} {'under 1' if x < 0.5 else round(x)}%"
    for title, rx in GROUPS:
        rows = []
        for k, c in tmpl.most_common():
            if k in used or not re.search(rx, k):
                continue
            used.add(k)
            label, extra = mod_label(k, texts[k])
            note = " ".join(x for x in (NOTES.get(k, ""), extra) if x)
            rows.append((label, TIER[min(by_tier[k])], N(c), e("; ".join(share(k, t) for t in sorted(by_tier[k]) if by_tier[k][t])), e(note)))
        h += f"<h3>{e(title)}</h3>" + table(["Level mod", "From", "Levels", "Share of levels by tier", "Notes"], rows, num=(2,))
    return h


# ---------------------------------------------------------------------------------------------
# Word statistics
# ---------------------------------------------------------------------------------------------
def word_stats():
    kinds, by_len = collections.Counter(), collections.Counter()
    spec = collections.Counter()
    best = {}
    names = dict(meta["specials"])
    for line in open(os.path.join(SITE, "data", "words.txt"), encoding="utf8"):
        p = line.split()
        w, k = p[0], p[1].upper()
        kinds[k] += 1
        by_len[len(w)] += 1
        for tk in p[2:]:
            c = tk[0]
            if c.isupper() and k in "TH":
                spec[names[c]] += 1
                v = float(tk[1:])
                if names[c] not in best or v > best[names[c]][0]:
                    best[names[c]] = (v, w)
    return kinds, by_len, spec, best


SPECIAL_TEXT = collections.OrderedDict([
    ("crit", ("Crit", "Chance to crit = 10% + 40% × Crit ÷ 1000, capped at 50%. Crit multiplier = 1 + (0.1 + 7 × Crit ÷ 1000) ÷ chance. Every tower has the base 10% chance of a double hit.")),
    ("splash", ("Splash", "Each hit also damages enemies within 0.85 × √Splash units for 15% + 1.25% × Splash of the hit, capped at 40% (reached at 20 Splash).")),
    ("pierce", ("Pierce", "The shot continues in a straight line for 7 units and hits up to that many more enemies. A fraction is a chance of one more.")),
    ("chain", ("Chain", "The shot bounces to the nearest enemy within 3.5 units, that many times, losing 10% per bounce.")),
    ("multishot", ("Multishot", "Each attack fires that many extra shots at other enemies in range. A fraction is a chance of one more.")),
    ("slow", ("Slow", "Hits slow the enemy for 2 seconds: Slow% up to 40, then rising to the cap of 80% at 300 Slow. Slows do not stack; the strongest applies.")),
    ("stun", ("Stun", "Percent chance per hit to stun for 0.6 seconds, up to 100% at 100 Stun. Elites, minibosses and bosses build resistance.")),
    ("knockback", ("Knockback", "Pushes the enemy 0.06 units per point. Minibosses and bosses are immune.")),
    ("poison", ("Poison", "Each hit adds that much damage per second for 3 seconds. Separate hits overlap.")),
    ("armor_shred", ("Shred", "Removes that much enemy armor for 4 seconds, and the tower deals 2% more damage per point to minibosses and bosses.")),
    ("curse", ("Curse", "Enemies hit take 1% more damage per point from every source for 5 seconds. Only cursed words have it.")),
    ("heal_aura", ("Heal Aura", "Heals buildings within 0.35 × value units by 5 × value ÷ 12 HP per second, and ten times that between waves. Heals itself too.")),
    ("dmg_buff_aura", ("Damage Aura", "Other buildings within 0.35 × value units deal 2% more damage per point (one aura caps at +200%).")),
    ("firerate_buff_aura", ("Attack Speed Aura", "Other buildings within 0.35 × value units gain about 2.9% attack speed per point (one aura caps at +200%).")),
    ("armor_buff_aura", ("Armor Aura", "Other buildings within 0.35 × value units gain value ÷ 6 armor.")),
    ("slow_aura", ("Slow Aura", "Enemies within 0.35 × value units are slowed, up to 66% at 50. It does not stack with Slow; the stronger applies.")),
    ("burn_aura", ("Burn Aura", "Enemies within 4.55 + 0.13 × value units (growing more slowly past 15) take 0.63 × value damage per second.")),
    ("harvest_aura", ("Harvest Aura", "Other harvesters within 3.5 + 0.1 × value units harvest about 1.7% more, and faster, per point (caps at +200%).")),
    ("multi_harvest", ("Multi Harvest", "Each harvest also takes from that many more nodes in range, the full amount from each.")),
])

CLASSES = [
    ("Shady Doctor", "Tower", "Poison 30, Heal Aura 3", "Enemies it poisons heal towers in its aura for 0.25% of poison damage dealt (max 40 HP/s)."),
    ("Purgatory", "Tower or harvester", "Burn Aura 3, Heal Aura 3", "Enemies inside its burn or heal aura cannot heal."),
    ("Thorns", "Tower or harvester", "Armor 10, HP 500", "Each hit it takes deals 10 damage back."),
    ("Artillery", "Tower", "Range 14, Splash 5", "Up to 100% more damage the farther away the target is."),
    ("Chain Lightning", "Tower", "Crit 175, Chain 3", "Chained hits deal full damage."),
    ("Shatter", "Tower", "Stun 25, Knockback 5", "250% extra damage to slowed enemies."),
    ("Dizzy", "Tower", "Multishot 4, Slow 125", "Enemies hit wander and stop attacking for 0.75 s."),
    ("Aurabot", "Tower or harvester", "Damage Aura 4, Attack Speed Aura 4", "Its auras reach 66% farther."),
    ("Sniper", "Tower", "Shred 10, Pierce 4", "100% extra damage to elites, minibosses and bosses."),
    ("Specialist", "Tower", "Chain 2, Multishot 2, Splash 2", "Up to 100% faster attacks, by number of living enemies."),
    ("Immortal", "Tower or harvester", "Heal Aura 3, Armor 8, HP 300", "66% less damage from minibosses and bosses."),
    ("Clapback", "Tower", "Knockback 5, HP 400", "At 50% HP, once a wave, knocks back nearby non-boss enemies."),
    ("Ramping Toxicity", "Tower", "Attack Speed 4, Poison 30", "Each attack adds 0.5 poison until the wave ends."),
    ("Freezerburn", "Tower", "Burn Aura 3, Slow Aura 3", "Burn aura deals 200% more to slowed enemies."),
    ("Main Tank", "Tower or harvester", "Burn Aura 3, HP 450", "Takes 80% of the damage dealt to buildings inside its burn aura."),
    ("Shredder", "Tower", "Shred 25", "Its shred can push enemy armor below zero."),
    ("Support", "Tower or harvester", "Heal Aura 5, Armor Aura 5", "Stops attacking or harvesting; heal and armor auras up to 150% stronger."),
    ("Heavy Armor", "Tower or harvester", "Armor 10, Armor Aura 5", "Up to 150% more max HP, by total armor."),
    ("Speculator", "Harvester", "Crit 135, Harvest Amount 7", "Harvests can crit for bonus resources."),
    ("Weightlifter", "Harvester", "Armor 10, harvest interval 1 s or less", "Each harvest gives +2 armor for the rest of the wave."),
]


def class_counts():
    """How many towers and harvesters meet 1, 2, 3... secret classes with their own stats (docs/engine.js decides)."""
    import subprocess
    js = ("const fs=require('fs'),E=require('./docs/engine.js');"
          "const db=E.parseWords(fs.readFileSync('docs/data/words.txt','utf8'),JSON.parse(fs.readFileSync('docs/data/meta.json','utf8')));"
          "const c={};for(let i=0;i<db.n;i++)if(db.kind[i]<2){const n=E.record(db,i).classes.length;c[n]=(c[n]||0)+1;}console.log(JSON.stringify(c));")
    out = subprocess.run(["node", "-e", js], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    return collections.defaultdict(int, {int(k): v for k, v in json.loads(out).items()})


CLASS_COUNTS = class_counts()
ELIG_TEXT = {
    "LetterExhaustion=1": "A letter used # times in words is never drawn again",
    "NoOnePointConsonants=1": "You never receive L, N, S, T or R tiles",
    "UniqueRackLetters=1": "Your rack never holds two of the same letter",
    "ForbidDoubleLetter=1": "Words cannot repeat a letter",
    "WordsStartVowel=1": "Words must start with a vowel",
    "WordsEndVowel=1": "Words must end with a vowel",
    "OneModPerTower=1": "Towers can hold only 1 modifier",
    "ModdedTowerLimit=3": "Only # of your towers can hold modifiers",
    "MinWordLen=4": "Only words 4+ letters allowed",
    "MinWordLen=5": "Only words 5+ letters allowed",
    "MinWordLen=6": "Only words 6+ letters allowed (and 7+)",
    "MinScrabbleSum=8": "Words must total #+ letter points",
    "ValuableLettersRequired=1": "Words need one or two letters worth #+ points",
    "RequiredLetter=A": "Every word must include a set letter, when that letter is A, E, I, O or U",
    "RequiredLetter=B": "Every word must include a set letter, when that letter is a consonant other than Y",
    "WordsStartVowel+WordsEndConsonant": "Words must start with a vowel and end with a consonant (both on one level)",
    "WordsStartConsonant+WordsEndVowel": "Words must start with a consonant and end with a vowel (both on one level)",
    "WordsStartConsonant+WordsEndConsonant": "Words must start and end with a consonant (both on one level)",
}


def quests_section():
    q = meta["quests"]
    qs = q["list"]
    by_id = {x["id"]: x for x in qs}
    title = lambda x: e(x["title"].replace("{L}", "X").replace("<WORD>", "(a word)"))
    letters = {x["letters"]: x for x in qs if x.get("letters")}

    def what(x):
        t = x["tip"].replace("'{L}'", "of one letter's")
        if x.get("letters"):
            t = "Use that many tiles of one letter in completed words. The letter is drawn from " + " ".join(x["letters"]) + "."
        return e(t)

    major = [x for x in qs if x["pool"] == "major" and x["offered"]]
    minor = [x for x in qs if x["pool"] == "minor" and x["offered"]]
    unused = [x for x in qs if not x["offered"]]
    finder = lambda x: "yes" if x["key"] and x["key"] != "class" else ("partly" if x["key"] == "class" else "")
    major_rows = [(title(x), what(x), *x["byTier"][:5], finder(x)) for x in major]
    minor_rows = [(title(x), what(x), x["target"], finder(x)) for x in minor]
    r = q["minorReward"]
    w = q["minorRewardWeights"]
    elig_rows = []
    for rule, removed in q["elig"]:
        if rule in ELIG_TEXT:
            elig_rows.append((e(ELIG_TEXT[rule]), e(", ".join(by_id[i]["title"].replace("{L}", "X").replace("<WORD>", "(a word)") for i in removed if by_id[i]["offered"]))))
    out = f"""
<p>Quests appear from rank {q["unlockRank"]} ({e(meta["rankNames"][q["unlockRank"]])}). A level starts with one major quest and two minor quests. Claiming a finished minor quest brings in the next one, in an order fixed by the level; the major quest is not replaced. Every word you complete counts, whichever kind of building it makes.</p>
<p><b>Rewards.</b> A major quest gives a choice: draft a global upgrade, or give one building a third modifier slot. A minor quest gives one of four bonuses for the rest of the level: +{r["damage"]} damage to all towers, +{r["health"]} health to all buildings, +{r["range"]:g} range to all buildings or +{r["armor"]:g} armor to all buildings, drawn with weights {w["Damage"]}, {w["Health"]}, {w["Range"]} and {w["Armor"]}. The bonus grows with every three quests claimed on the level, a claimed major quest included: damage by 1 and health by one fifth of its first size each time, range and armor by the same share rounded to a quarter point (range 1.75, 2, 2.25; armor 3.25, 4, 4.75). A communal talent can raise minor-quest rewards further.</p>
<h3>Major quests</h3>
<p>The count shrinks on easier levels, in proportion to the number of waves.</p>
{table(["Quest, as titled on Very Hard and above", "What it asks", TIER[0], TIER[1], TIER[2], TIER[3], TIER[4] + " and above", "Filter in the finder"], major_rows, num=(2, 3, 4, 5, 6))}
<h3>Minor quests</h3>
{table(["Quest", "What it asks", "Count", "Filter in the finder"], minor_rows, num=(2,))}
<p>How the word quests are counted, from the game's code:</p>
<ul>
<li>A repeated letter counts wherever it sits in the word. A triple-letter word has one letter three or more times; a double-pair word has two different letters, each two or more times.</li>
<li>A vowel-heavy word has 6 or more letters and at most two consonants; Y is not counted as a consonant. A word with Y as the only vowel has no A, E, I, O or U.</li>
<li>The {q["pointsWord"]}+ point word is measured in letter points, the numbers on the tiles.</li>
<li>A use-a-letter quest counts every copy of the letter, so a word with two of it moves the quest by two.</li>
<li>The goal word of a "make this word" quest is one of {len(q["goalWords"])} eight-letter words: {e(", ".join(w.upper() for w in sorted(q["goalWords"])))}. The mystery word is a 4- or 5-letter word shown only by its definition; {N(len(q["mysteryWords"].split()))} words can be chosen. Both are picked from words the level's rules allow.</li>
<li>No word meets three secret classes with its own stats ({N(CLASS_COUNTS[1])} meet one and {CLASS_COUNTS[2]} meet two), so the triple-class quest needs modifiers.</li>
{"".join(f"<li>The game also defines {title(x)} (a letter from {' '.join(x.get('letters', ''))}), which the current build never offers.</li>" for x in unused)}
</ul>
<h3>Level rules that remove quests</h3>
<p>A quest that a level's rules would make impossible or pointless is not offered there.</p>
{table(["Level mod", "Quests not offered"], elig_rows)}
"""
    return out


# ---------------------------------------------------------------------------------------------
# Hints, word mastery, letter upgrades, relics and seeds: tables from data/sim.json
# ---------------------------------------------------------------------------------------------
def semantic_section():
    """The Semantic Bonus rule, with the counts of the data the site carries (tools/build_semantic.py). Empty without that data."""
    mods, pairs = os.path.join(SITE, "data", "sem-mods.bin"), os.path.join(SITE, "data", "sem-pairs.txt")
    if not (os.path.exists(mods) and os.path.exists(pairs)):
        return "<p>When a modifier is close in meaning to its building, the building gets a semantic bonus to damage (or harvest amount).</p>"
    import struct
    with open(mods, "rb") as f:
        head = f.read(20)
    n_mods = struct.unpack_from("<I", head, 4)[0]
    n_pairs = sum(len(line.split()) - 1 for line in open(pairs, encoding="utf8") if line.strip())
    all_mods = meta["counts"]["quality"] + meta["counts"]["action"]
    return f"""<h3 id="semantic">Semantic bonuses</h3>
<p>A modifier whose word fits its building's word gives that building a semantic bonus on top of what the modifier adds: up to +50% damage on a tower, or +50% harvest amount on a harvester, for each modifier. The game's own example is SAVORY on SOUP. A modifier gives the bonus to the first building it is placed on each round. The Poetic relic makes the bonus four times as large, and one level mod halves the damage of every tower that has none.</p>
<p>How the game decides that a modifier fits:</p>
<ul>
<li>Every word has a vector of 64 numbers. For a building, the game ranks {N(n_mods)} common modifiers, of the {N(all_mods)} in the list, by how close each one's vector is to the building's. Adjectives and verbs are ranked apart.</li>
<li>The 150 closest of each kind give a bonus: +50% for places 1 to 50, then falling in a line to +30% at place 150.</li>
<li>A second set of vectors is ranked the same way, and its 50 closest of each kind give +50%.</li>
<li>{N(n_pairs)} named pairs give +50% whatever the vectors say. A modifier outside the {N(n_mods)} fits only by a named pair.</li>
</ul>
<p>A building has about 360 modifiers that fit it, half of them at the full +50%. In the <a href="./">Rack Finder</a>, name a building in the Modifiers column to list the ones your tiles spell. A building's details list all of them.</p>"""


def sim_data():
    path = os.path.join(SITE, "data", "sim.json")
    return json.load(open(path, encoding="utf8")) if os.path.exists(path) else None


def hints_section(sim):
    costs = sim["hintCosts"]
    return f"""
<p>The HINT button names one word the rack can spell. It never names a cursed word or a word the level refuses.</p>
<ol>
<li>Choose a kind: tower, harvester or modifier. Only kinds the rack can spell are offered.</li>
<li>Choose a trait. Up to eight are shown, picked at random from the traits found among that kind's words. A harvester's resources (wood, ore, crystal) are always among them.</li>
<li>One word with that trait is revealed. Longer words are more likely: the chance is in proportion to the square of the word's length.</li>
</ol>
{table(["Hint of the level"] + [str(i + 1) for i in range(len(costs))], [["Crystal"] + [str(x) for x in costs]], num=tuple(range(1, len(costs) + 1)))}
<p>A level allows {len(costs)} hints. A communal talent can lower the prices. A hint closed before its word is revealed is refunded in full and does not count as used, so the kinds and traits can be read at no cost. One exception: choosing a kind whose words have no traits reveals a word at once, and the hint is spent. When the rack spells no word the level accepts, HINT charges nothing.</p>
<p>The Hint button in the <a href="./">Rack Finder</a> follows the same steps with no price and no limit, and lists every trait.</p>
"""


def mastery_section(sim):
    targets = sim["masteryScoreTargets"][:len(meta["tiers"])]      # the game also holds one for Divine, which no word's own level has
    return f"""
<p>Word mastery opens at rank 5. Every tower and harvester you can collect has three goals, each on a level fixed for that word. Doing all three with the word in your loadout masters it.</p>
{table(["Goal", "What to do"], [
    ("Solo clear", "Clear the first level with the word as the only word in your loadout."),
    ("Score", "Reach the score target on the second level with the word in your loadout."),
    ("Major quest", "Clear the third level and complete its major quest with the word in your loadout."),
])}
<p>The score target depends on the tier of the word's own level:</p>
{table(["Tier"] + [e(t["name"]) for t in meta["tiers"]], [["Score"] + [str(x) for x in targets]], num=tuple(range(1, 9)))}
<p>A mastered tower or harvester is built with every lead over a plain building grown by 40%: health and armor for both, damage, range and attack interval for a tower, harvest amount, range and interval for a harvester. Each of its specials is multiplied by 1.4. A stat at or below the plain value does not change. A tower with 27.8 damage is built with 15 + (27.8 − 15) × 1.4 = 32.92. The bonus applies whether the word comes from the loadout or from the rack. Modifiers are not levels and cannot be mastered.</p>
<p>In the <a href="./#m=l">Loadout Planner</a>, a word's details list its three goal levels and its mastered stats. Load My Save marks the words you have unlocked and mastered.</p>
"""


def upgrades_section(sim):
    costs = sim["crystalDraftCosts"][:8]
    c = sim["consts"]
    rows = [(e(b["title"]), e(b["amount"].replace("#", "n")), "aura" if b["aura"] else ("harvester" if b["harvest"] else "")) for b in sim["buffs"]]
    return f"""
<p>UPGRADE LETTERS spends crystal on a draft of up to three cards. Each card names a letter and one stat. Taking a card gives the letter that upgrade for the rest of the level: every tile of the letter in a word adds the amount to the building made from it, once per tile. A letter holds one upgrade, and its tiles are tinted on the rack.</p>
{table(["Draft"] + [str(i + 1) for i in range(len(costs))], [["Crystal"] + [str(x) for x in costs]], num=tuple(range(1, len(costs) + 1)))}
<p>The price keeps growing by 35% a draft after that, and the Crystalline relic halves it. Each card can be rerolled once, except under the level mod that forbids it. Upgrades come in three tiers: silver, gold at {c["GameController.GoldMult"]:g} times the silver amount and diamond at {c["GameController.DiamondMult"]:g} times. Later drafts can offer a card that raises an upgraded letter to its next tier.</p>
{table(["Upgrade", "Adds", "Applies to"], rows)}
"""


def relics_section(sim):
    fam = sim["relicFamilies"]
    costs = sim["relicBuyCosts"]
    rows = [(e(r["name"].title()), e(fam[r["family"]]), e(r["desc"][:1].upper() + r["desc"][1:])) for r in sorted(sim["relics"], key=lambda r: (r["family"], r["name"]))]
    return f"""
<p>BUY RELIC spends ore on a draft of three relics, or one under the level mod "Relic drafts offer only 1 choice". The first {len(costs)} relics cost {", ".join(str(x) for x in costs[:-1])} and {costs[-1]} ore, and each one after that costs {costs[-1]}. The Orator relic lowers the price to 40%. A relic received as a gift (the wave-5 talent) raises the next price as a bought one does; the bonus relic that comes with Indecisive does not. A level allows {sim["consts"]["GameController.RelicLimit"]} relics. The game has {len(rows)}:</p>
{table(["Relic", "Family", "Effect"], rows)}
"""


def seeds_section(sim):
    c = sim["consts"]
    return f"""
<p>Part of a level is the same for everyone, part is settled when an attempt starts, and part is drawn as you play.</p>
{table(["Decided by", "What"], [
    ("The level's name", "Difficulty tier, faction, terrain, level mods, the waves and their enemies, the major quest, the order of the minor quests and the word of a Mystery Word or named-word quest. One exception: a major quest to hold wood, ore or crystal is given only when the map holds that much of the resource, and the map is not fixed by the name."),
    ("The level's name, on Void levels only", "The starting letters and the order relics are offered in. The game labels this \"" + e(c["Relics.DeterministicLabel"]) + "\"."),
    ("The attempt's seed", "The letter-upgrade cards on every tier, and on the tiers below Void also the starting letters and the relic offers. The seed is kept until wave 3 starts, so restarting a level before then deals the same letters and offers."),
    ("Play", "The tiles from REROLL, +RACK and the refill at the end of each wave. They come from one stream, in the order they are used. SHUFFLE takes from the same stream, so it changes what the next reroll or refill gives."),
])}
<p>A drawn tile is a vowel with a chance of 40%, moved toward balance by the tiles already held: 0.4 + 0.35 × (0.4 − share of vowels held), and never below 30%. That is 54% with no vowel in hand and 30% with nothing but vowels. The letter is then picked by the weights in <a href="#rack">The rack and its tiles</a>. Level mods can replace a drawn tile, ban letters or forbid duplicates.</p>
<p>The <a href="./">Rack Finder</a> uses these rules under a level's mods. For any level it lists the level's quests, with the answer to its Mystery Word. For a Void level it lists the starting letters and the relic order. On the other tiers it can work out the attempt's seed from your starting letters (a search of about two billion seeds that takes a minute or two in the background). Two seeds deal any given hand, so it shows the first relic offer and the first upgrade cards of each, and the first offer you see tells which is yours.{' With the optional helper for Windows described on the <a href="about.html#link">About page</a>, it also shows what the next reroll, +RACK, relic offer and upgrade cards will be at any point in the level.' if LINK_PUBLIC else ""}</p>
"""


def rules_page():
    sim = sim_data()
    c = meta["counts"]
    kinds, by_len, spec, best = word_stats()
    ranks = meta["rankNames"]
    unlock = {int(m.group(1)): m.group(2) for m in (re.match(r"rank\.(\d)\.PerkText\t(.*)", k + "\t" + v) for k, v in tables.items()) if m}
    req = ["Win 3 different Normal levels", "Win 4 different Intermediate levels", "Win 5 different Advanced levels", "Win 5 different Hard levels",
           "Win 5 different Very Hard levels", "Win 5 different Nightmare levels", "100,000 kills on Abyssal or Void levels", "Spell 1,000 words new to your dictionary", "Final rank"]
    slots = [1, 1, 2, 3, 3, 3, 4, 5, 5]
    tier_rows = [(e(t["name"]), f'{t["min"]:g}' + ("" if i == 7 else f' to {meta["tiers"][i + 1]["min"] - 0.5:g}'), i, DISPLAY_WAVES[i], t["modCost"], f'{t["intensity"]:g}', "yes" if t["endBoss"] else "no", N(t["levels"]))
                 for i, t in enumerate(meta["tiers"])]
    rank_rows = [(i, e(ranks[i]), e(TIER[min(i, 7)]), slots[i], e(unlock.get(i, "") if unlock.get(i) not in (None, "null", "???") else ("a talent row" if i == 8 else "")), e(req[i])) for i in range(9)]
    letters = "".join(f'<span class="tile"><b>{ch}</b><small>{PTS[ch]}</small></span>' for ch in "ABCDEFGHIJKLMNOPQRSTUVWXYZ")
    weights = meta["letterWeights"]
    cursed = []
    for line in open(os.path.join(ROOT, "build", "extract", "cursed.tsv"), encoding="utf8"):
        p = line.rstrip("\n").split("\t")
        if not p[0].startswith("#") and len(p) > 1:
            cursed.append((p[0], float(p[1])))
    level_words = set()
    for line in open(os.path.join(ROOT, "build", "extract", "levels.tsv"), encoding="utf8"):
        if line and not line.startswith("#"):
            level_words.add(line.split("\t", 1)[0].lower())
    cursed_levels = sum(1 for w, _ in cursed if w in level_words)
    mild = [(w, v) for w, v in cursed if w in ("sus", "goon", "goons", "gooner", "rizz", "rizzler", "brainrot", "delulu", "copium", "gigachad", "chungus", "mald", "ligma", "gyatt", "bussin", "skibidi")]
    spec_rows = [(e(lbl), N(spec.get(k, 0)) if k != "curse" else N(c["cursed"]), (f"{best[k][1].upper()} ({best[k][0]:g})" if k in best else ""), e(txt)) for k, (lbl, txt) in SPECIAL_TEXT.items()]

    body = f"""
<h1>Towers of Babble rules reference</h1>
<p class="lede">How words become buildings, how a level's difficulty and restrictions follow from its name, and the formulas behind each stat. The tables are computed from game build {e(meta.get("gameBuild") or "?")}, read on {e(meta["built"])}.</p>
<ul class="toc">
<li><a href="#words">Words and buildings</a></li><li><a href="#letters">Letter points and word strength</a></li>
<li><a href="#towers">Tower stats</a></li><li><a href="#harvesters">Harvester stats</a></li>
<li><a href="#modifiers">Modifiers</a></li><li><a href="#specials">Specials</a></li>
<li><a href="#classes">Secret classes</a></li><li><a href="#levels">Levels and difficulty tiers</a></li>
<li><a href="#mods">Level mods</a></li><li><a href="#ranks">Ranks and loadout slots</a></li>
<li><a href="#quests">Quests</a></li><li><a href="#hints">Hints</a></li>
<li><a href="#mastery">Word mastery</a></li><li><a href="#upgrades">Letter upgrades</a></li>
<li><a href="#relics">Relics</a></li><li><a href="#seeds">What is fixed and what is drawn</a></li>
<li><a href="#metawords">Metawords</a></li><li><a href="#rack">The rack and its tiles</a></li>
<li><a href="#cursed">Cursed words</a></li>
<li><a href="#sources">Sources and method</a></li>
</ul>

<h2 id="words">Words and buildings</h2>
<p>Each accepted word is one of four kinds, fixed by the game's word list. The list holds {N(c["words"])} playable words of 3 to 15 letters.</p>
{table(["Kind", "Mostly", "What it does", "Words", "Example"], [
    ("Tower", "nouns", "Placed on the map; attacks enemies", N(c["towers"]), "FORT has 188 HP and 5.9 armor"),
    ("Harvester", "nouns", "Placed on the map; gathers wood, ore or crystal", N(c["harvesters"]), "AXE harvests 3.5 wood at a time"),
    ("Quality modifier", "adjectives", "Attached to a building", N(c["quality"]), "QUICK multiplies attack speed by 2.05"),
    ("Action modifier", "verbs", "Attached to a building", N(c["action"]), "HEAL grants a heal aura of 5.88"),
], num=(3,))}
<ul>
<li>Words need at least 3 letters on every level, and at most 15. The word list also holds {c["droppedLength"]} two-letter entries that no level accepts.</li>
<li>A word has one kind. A modifier word cannot be placed as a building, and it is not a level.</li>
<li>A building holds two modifiers. Some level mods and cursed words lower that to one.</li>
<li>{c["droppedBlacklist"]} words are blacklisted by the game and are left out here.</li>
</ul>

<h2 id="letters">Letter points and word strength</h2>
<div class="letters">{letters}</div>
<p>A word's power budget is <code>1.05 × letter points × length</code>. The word's meaning decides where the budget goes: FIRE spends it on damage and a burn aura, FORT on health and armor. A long word of cheap letters and a short word of expensive letters can have the same budget. The finder calls this number strength and sorts by it by default.</p>

<h2 id="towers">Tower stats</h2>
{table(["Stat", "Plain tower", "How it works"], [
    ("HP", "100", "Towers heal 30% of max HP between waves."),
    ("Armor", "1", "Damage taken is multiplied by 1 − armor ÷ (armor + 6.67)."),
    ("Damage", "15", "Per hit, before crits and enemy armor. Each point of enemy armor removes 1 damage."),
    ("Attack speed", "2 (1 per second)", "Attacks per second = (attack speed ÷ 2)<sup>0.78</sup>, capped at 10 per second (about 38.3 attack speed)."),
    ("Range", "5.32", "Reach beyond 5.32 has diminishing returns: 5.32 × (range ÷ 5.32)<sup>0.49</sup>. A range of 14 reaches 8.5."),
])}
<p>The game's data file stores a plain tower as 5 damage and 4 range, and the game adds 10 damage and 1.32 range to every tower when it loads the file. The finder shows the numbers as the game shows them.</p>
<p>The finder's DPS estimate is <code>damage × attacks per second × (1.1 + 0.007 × Crit)</code>: one target, no enemy armor, no splash or chain.</p>

<h2 id="harvesters">Harvester stats</h2>
{table(["Stat", "Plain harvester", "How it works"], [
    ("HP", "120", "Harvesters deal 1 damage back to attackers."),
    ("Armor", "0", ""),
    ("Harvest amount", "2", "Rounded to a whole number at each harvest: 4.4 counts as 4, 4.8 as 5."),
    ("Harvest interval", "3.2 seconds", "Lower is faster, down to 0.3. Each harvest also has a cooldown of 0.85 + 1.65 × √(interval ÷ 3.2) seconds. Ore takes 1.25 times and crystal 1.56 times as long to carry as wood."),
    ("Range", "3", "Bonus range in the data file is multiplied by 1.4 when the game loads it."),
    ("Resources", "one of wood, ore, crystal", "Some harvesters gather two or all three."),
])}
<p>A resource node is worked by one harvester at a time, and harvesting stops between waves.</p>

<h2 id="modifiers">Modifiers</h2>
<p>A modifier does one or two of three things:</p>
<ul>
<li><b>Adds</b> a flat amount to damage, attack speed, range, HP, armor, harvest amount or harvest speed.</li>
<li><b>Multiplies</b> one of those stats.</li>
<li><b>Grants</b> a special, such as Slow 47 or a heal aura.</li>
</ul>
<p>Adds are applied before multipliers: <code>(base + adds) × multipliers</code>. Harvest speed works on the interval: an added value <i>v</i> divides the interval by 1 + 1.8<i>v</i>, and a multiplier <i>m</i> divides it by 1 + 1.5 × (<i>m</i> − 1).</p>
{semantic_section()}

<h2 id="specials">Specials</h2>
{table(["Special", "Buildings with it", "Highest", "Effect"], spec_rows, num=(1,))}

<h2 id="classes">Secret classes</h2>
<p>A building gains a class when its final stats, with modifiers, letter upgrades, auras and relics counted, reach every threshold. The finder marks the classes a word meets with its own stats alone. The CLASSIST relic lowers every threshold to two thirds.</p>
{table(["Class", "For", "Needs", "Effect"], [tuple(e(x) for x in r) for r in CLASSES])}

<h2 id="levels">Levels and difficulty tiers</h2>
<p>Every tower and harvester word is also a level: {N(c["levels"])} of them. Clearing a level adds its word to your collection, and collected words can start a later level in your loadout. A level's score is <code>letter points + 1.5 × length</code>, and the score alone sets the tier.</p>
{table(["Tier", "Level score", "Rank needed", "Waves", "Mod cost allowed", "Intensity", "End boss", "Levels"], tier_rows, num=(2, 3, 4, 5, 7))}
<p>The level's faction (Chess, Poker, Symbols or Math), its terrain and its mods are all generated from the word, so they are the same for every player.</p>

<h2 id="mods">Level mods</h2>
<p>Normal, Intermediate and Advanced levels have no mods. About half of Hard levels have enemies attacking from two sides. From Very Hard up, a level also draws mods whose total cost stays within the tier's allowance. The counts below cover all {N(c["levels"])} levels.</p>
{mods_section()}

<h2 id="ranks">Ranks and loadout slots</h2>
{table(["Rank", "Name", "Highest tier", "Loadout slots", "Unlocks", "To rank up"], rank_rows, num=(0, 3))}
<p>On Abyssal and Void levels a starting tower holds one modifier, and a level may limit the loadout to two or three buildings or restrict which words can start.</p>

<h2 id="quests">Quests</h2>
{quests_section()}

{"" if not sim else f"""<h2 id="hints">Hints</h2>
{hints_section(sim)}
<h2 id="mastery">Word mastery</h2>
{mastery_section(sim)}
<h2 id="upgrades">Letter upgrades</h2>
{upgrades_section(sim)}
<h2 id="relics">Relics</h2>
{relics_section(sim)}
<h2 id="seeds">What is fixed and what is drawn</h2>
{seeds_section(sim)}
"""}
<h2 id="metawords">Metawords</h2>
<p>A building counts as the first letter of its word. Three or more buildings side by side in one row or one column spell a metaword when those letters, read left to right or top to bottom, make a word in the game's list. The whole line has to be the word: a line that reads BATHS counts as BATHS, and the BATH inside it does not count. An empty space breaks the line.</p>
<p>Every building in the line gains a share of the metaword's bonuses: one half, or 62.5% with the ELOQUENT talent (+25% meta-word effect). For a tower or harvester word the share is taken of what its stats add over a plain building of its kind, and of its specials. For a modifier word it is taken of what the modifier adds. A stat the word does not raise gives nothing. HAHAS is a tower with 4.8 more range than a plain one and 72.25 slow, so every building in a row that spells HAHAS gains +2.4 range and +36.13 slow, or +3 range and +45.16 slow with the talent.</p>
<p>A building can stand in a row and a column at once and gain from both. The CRUCIVERBALIST relic triples the gains of a building that stands in two or more metawords, and the MIRRORED relic also reads rows right to left and columns bottom to top.</p>
<p>The <a href="./#m=p">Metaword Finder</a> takes the letters already in a line, with a gap for each empty space, and lists the words the line can still become, each with what it gives the buildings in the line.</p>
<h2 id="rack">The rack and its tiles</h2>
<p>A level starts with 10 rack slots. Wood buys 2 more slots at a time (50, 100, 200, 400, 540, 729 wood), up to 45. Tiles are drawn by weight, with the chance of a vowel adjusted to keep roughly 40% vowels in hand.</p>
{table(["Weight", "Letters"], [(wt, " ".join(sorted(k for k, v in weights.items() if v == wt))) for wt in sorted(set(weights.values()), reverse=True)], num=(0,))}
<p>Rerolling the rack costs ore: the first reroll is free, then 1, 2, 4, 8 and so on. The price drops one step after each wave.</p>

<h2 id="cursed">Cursed words</h2>
<p>{c["cursed"]} slang and profane words are cursed. Whatever the word's grammar, it is built as a tower with plain stats plus a Curse, and it takes one of these penalties, rolled at random when it is built:</p>
<ul>{"".join(f"<li>{e(x)}</li>" for x in meta["curseEffects"])}</ul>
<p>Curse = <code>45.5 × (budget ÷ budget of SUS)<sup>0.66</sup></code>, rounded to the nearest 5. Examples: {", ".join(f"{w.upper()} {v:g}" for w, v in sorted(mild, key=lambda x: x[1]))}. </p>
<p>A building joins your collection when you clear the level of its name, and only a collected building can be brought in a loadout. {cursed_levels} of the cursed words are also ordinary nouns in the word list, so they name a level and can be collected; in a loadout such a word is still a cursed tower and rolls its penalty at the start of the level. The other {c["cursed"] - cursed_levels} name no level: they cannot be collected and are made from the rack only.</p>

<h2 id="sources">Sources and method</h2>
<p class="src">Word stats, level tiers, level mods and cursed-word values on this site are read from an installed copy of the game: the word list in <code>units.json</code> and the game's own level and rule code, run offline. The word and starting-building rules in the finder are tested against the game's functions on {N(284574)} word and level pairs, and the quest filters against the game's quest function on every word in the list. Formulas for attack speed, range, crits, auras and harvesting follow the community guide <a href="https://steamcommunity.com/sharedfiles/filedetails/?id=3846138119">Stats and technical info</a> by BadPiggy1024 (build 256), with constants checked against the game where they are exposed. The game is by Everybody House Games: <a href="https://store.steampowered.com/app/4984400/Towers_of_Babble/">Steam store page</a>.</p>
<p class="src">Hint, mastery, letter-upgrade, relic and draw rules are ported from the game's code and checked against that code run offline; the starting letters were also checked against a running game. The metaword gains are checked against that code run offline, and one word against a running game; how rows are found on the map is read from the code and not checked in play. The semantic-bonus lists are worked out from the game's word vectors by the rule in its code, and checked against that code run offline on 408 buildings: every share agrees except for words tied on a list. The 13 pairs a running game had recorded all come out as pairs. Not covered: high-score bonuses, communal quests and enemy stats. The open-source <a href="https://github.com/Mootzfeldt/TowersOfBabbleWordFinder">Towers of Babble Word Finder</a> by Mootzfeldt covers several of those.</p>
"""
    return page("Towers of Babble rules: stats, level tiers, level mods and quests | Babbletiles",
                "Rules reference for Towers of Babble: how words become towers, harvesters and modifiers, stat formulas, the eight difficulty tiers, every level mod with how often it appears, and every quest.",
                "rules.html", body)


LINK_SECTION = """<h2 id="link">The game link (optional, Windows)</h2>
<p>A small helper program for Windows, in the project's <code>tools/link</code> folder, reads the running game and hands the page what the screen does not show. With it running, the page opened on the same computer shows a Game tab with:</p>
<ul>
<li>the exact tiles on the rack and the level in play, with no window sharing;</li>
<li>your quests with their progress, the answer to a Mystery Word quest, and the minor quests that come next;</li>
<li>the letters you have upgraded and what each upgrade adds;</li>
<li>what the next reroll, +RACK, refill, relic offer and letter-upgrade cards will be, and the seed of the attempt.</li>
</ul>
<p>The helper only reads the game's memory. It does not change the game, its files or its save, and it sends no input to it. It answers only to this computer (address 127.0.0.1), and the page asks for it only when the page itself is opened from this computer. The public site never looks for it.</p>

""" if LINK_PUBLIC else ""


def about_page():
    c = meta["counts"]
    body = f"""
<h1>About Babbletiles</h1>
<p class="lede">Babbletiles is an unofficial, fan-made helper for <a href="https://store.steampowered.com/app/4984400/Towers_of_Babble/">Towers of Babble</a>, the word-game tower defense by Everybody House Games. It is not affiliated with, endorsed by or supported by the developer.</p>

<h2>What the site does</h2>
<ul>
<li><b>Rack Finder.</b> Type the tiles on your rack and see every word you can spell, split into towers, harvesters and modifiers, with the stats the game shows. Type a level name to apply that level's word rules, or set restrictions by hand. The Quests tab lists your quests in the order you want them and sorts the words to match.</li>
<li><b>Share your rack.</b> In place of typing, the page can read your rack and the level name from the game's window while you play (desktop browsers that can share a window), or from a screenshot you paste, drop or open. It checks the window twice a second.</li>
<li><b>Use every tile.</b> The fewest words that empty the rack, or the most tiles that can be used when not all can.</li>
<li><b>Hint.</b> One suggestion at a time, by kind and trait, as the game's HINT button gives, with no price.</li>
<li><b>What a level fixes.</b> Under a level's mods: its quests with the Mystery Word answer, a Void level's starting letters and relic order, and on other tiers the attempt's seed, found from your starting letters, with the relic offer and upgrade cards it leads to.</li>
<li><b>Loadout Planner.</b> Browse every tower and harvester you can collect, filter by the difficulty tier of the level that unlocks it and by stat, check a planned loadout against a level's starting-building rules, and see each word's mastery goals and mastered stats.</li>
<li><b>Metaword Finder.</b> A row of buildings spells a word from their first letters. Type the letters already in the row, with a gap for each empty space, and see every word the row can still become, the letters still to build, and which of those your rack can start.</li>
<li><b><a href="rules.html">Rules reference.</a></b> Stat formulas, difficulty tiers, ranks, every level mod, quest, relic and letter upgrade, hints, word mastery, and what a level fixes in advance.</li>
</ul>

<h2>Where the data comes from</h2>
<p>The {N(c["words"])} words and {N(c["levels"])} levels are read from game build {e(meta.get("gameBuild") or "?")} on {e(meta["built"])}. Numbers are shown as the game shows them. After a game update the site can lag until the data is rebuilt; the build number at the foot of each page says which version is live.</p>
{LINK_SECTION}<h2>The developer's view of solvers</h2>
<p>The game's developer regards word finders as cheating and has said the team will not enforce against them. What they wrote, what this site does beyond a word list, and what that means for the shared scoreboards are on the <a href="cheat.html">Cheat mode</a> page.</p>

<h2>Limits</h2>
<ul>
<li>Word stats are shown as the word list gives them. Relics, metaword bonuses, high-score bonuses and communal quests are not added in, and letter upgrades are added only as a note on the words that use an upgraded letter. A semantic bonus is shown beside a modifier that fits a building you name; it is not added into the building's stats. Quests that do not depend on the word made (holding resources, rack clears and the like) are listed on the rules page and have no filter.</li>
<li>The game's list of modifiers that fit a building ends at a fixed place. Words tied for that last place carry a question mark, because the game may count them or not; about one building in six has such a tie.</li>
<li>The screen reader was tested on the game's five store screenshots and on a running game in a 2560 by 1080 window, shared through Chrome. Twenty letters were checked against real tiles; the shapes for C, F, J, N, S and Z come from a look-alike typeface. Tiles it is unsure of are outlined in red, and the letters can always be corrected by typing. Tiles tinted by letter upgrades have not been seen in testing and may be misread.</li>
<li>The level forecasts (quests, a Void level's starting letters and relic order, the attempt's seed and what it offers) were checked against the game's own code run offline; the quests and the seed were also checked against one running game. The seed search needs the rack exactly as the level dealt it.</li>
<li>The level name is filled in only when it matches a level in the word list letter for letter. On heavily compressed screenshots it is left blank.</li>
<li>The DPS and harvest-rate figures are estimates for comparing words. They ignore enemy armor, auras and splash.</li>
<li>Definitions open on Wiktionary and can differ from the game's.</li>
</ul>

<h2 id="privacy">Privacy</h2>
<p>The finder runs in your browser. The letters, level names and loadouts you enter are not sent to a server; a shared link carries them in the part of the address after the # sign, which browsers do not transmit.</p>
<p>Screenshots and shared windows are read by code running in the page. No picture or video frame is uploaded, stored or sent anywhere. Sharing starts only when you press "Share your rack" and choose a window in the browser's own dialog, and it ends when you press "Stop sharing", close the tab or use the browser's stop-sharing control. A save file opened with Load My Save is read the same way and is not uploaded.</p>
<p>Opened from a web server on your own computer (an address starting with localhost or 127.0.0.1), the page also asks that computer for a companion program at 127.0.0.1:8766. The public site never makes that request.</p>
<p>Sponsoring a word happens on Venmo, not on this site. The name written in the payment note is shown beside the word's flag; nothing else from the payment is published. <a href="sponsors.html">How sponsoring works</a>.</p>
<p>The site has no accounts and sets no cookies of its own. The web host receives the usual request data for any web page: IP address, browser type and the page requested.</p>
<p>Favorites are kept in your browser's own storage on the device where you starred them. They are not sent to a server, and clearing the browser's site data removes them.</p>
<p id="fav-count" hidden>The count of players who have starred a word is kept by a counting service outside this site. The first time your browser stars a word, it tells that service which word it was, and the service receives the usual request data with it. Opening a word's details asks the service for that word's count.</p>
<p id="ads">If advertising is switched on, ads are served by Google AdSense. Google and its partners use cookies and similar identifiers to serve and measure ads, including ads based on earlier visits to this and other sites. Visitors in the European Economic Area, the United Kingdom and Switzerland are asked for consent first through Google's consent message. Ad personalization can be turned off at <a href="https://adssettings.google.com/">Google's Ads Settings</a>, and <a href="https://policies.google.com/technologies/partner-sites">Google explains how it uses data from sites that use its services</a>.</p>

<h2 id="credits">Credits</h2>
<p>This site follows the approach of <a href="{FINDER}">Mootzfeldt's Towers of Babble Word Finder</a> (<a href="{FINDER_SRC}">source</a>, MIT license): read the game's own files, and run the game's own level code offline, so that the words, stats and level rules shown are the game's and not a guess. That finder came first. It also folds relics and semantic bonuses into a word's stats, which this site does not.</p>
<p>The stat formulas follow the Steam guide <a href="https://steamcommunity.com/sharedfiles/filedetails/?id=3846138119">Stats and technical info</a> by BadPiggy1024. Towers of Babble, its word list and its game data belong to Everybody House Games.</p>
<p>The site was written with Claude, Anthropic's AI model, directed by its maker. The <a href="{REPO}">source code</a> is public.</p>

<h2 id="word-freak">Word Freak, by Stefan Fatsis</h2>
<p>This site's maker admires Stefan Fatsis. His book <i>Word Freak</i> follows the tournament Scrabble players who learn the whole word list by heart, and he became a tournament player himself while reporting it. It is the best account there is of what a word list does to the people who study it. <a data-amazon href="https://www.amazon.com/dp/0142002267">Word Freak on Amazon</a>.</p>
<p class="src" id="amazon-note" hidden>As an Amazon Associate I earn from qualifying purchases.</p>

<h2 id="contact-h">Contact</h2>
<p>Corrections and requests are welcome: see <a href="feedback.html">Improvable</a>.</p>
<p id="contact" hidden>Corrections and requests: <a id="contact-link"></a></p>
<script>(function(){{var c=(window.BR_CONFIG||{{}}).contact;if(!c)return;var a=document.getElementById("contact-link");a.textContent=c.replace(/^mailto:/,"");a.href=c;document.getElementById("contact").hidden=false;}})();</script>
<script>(function(){{var f=(window.BR_CONFIG||{{}}).favCounter;if(f&&f.url&&f.namespace)document.getElementById("fav-count").hidden=false;}})();</script>
{AMAZON_JS}
"""
    return page("About Babbletiles, an unofficial Towers of Babble word finder", "What Babbletiles does, where its data comes from, its limits and its privacy terms.", "about.html", body)


def sponsors_page():
    """The sponsors page. The list and the payment form are filled in by sponsors.js from docs/data/sponsors.json,
    so a new sponsor needs no rebuild. The prices in the text are read from that file when the page is built."""
    d = json.load(open(os.path.join(SITE, "data", "sponsors.json"), encoding="utf8"))
    money = lambda x: "$%d" % x if float(x) == int(x) else "$%.2f" % x  # noqa: E731
    unit = money(d.get("price", 1))
    packs = sorted(d.get("packs") or [], key=lambda p: p["price"])
    pack_words = " and ".join("{:,} words are {}".format(p["words"], money(p["price"])) for p in packs)
    pack_line = "; ".join("a pack of {:,} words is {}".format(p["words"], money(p["price"])) for p in packs)
    body = f"""
<h1>Sponsored words</h1>
<p class="lede">Babbletiles is free and has no accounts. A sponsored word carries a small flag on its card and names its sponsor in the word's details. One word is {unit}{", " + pack_words if packs else ""}, paid toward the cost of running the site.</p>

<h2 id="sponsor">Sponsor words</h2>
<div class="spon-buy" id="sp-buy"><p>Loading.</p></div>

<h2 id="how">How it works</h2>
<ul>
<li>Pick any words in the game's word list. The Venmo link fills in the amount and a note such as <code>babble: QUIXOTIC</code>. The note is how a payment is matched to its words, so leave it as written.</li>
<li>A name after a dash is shown with the flags, as in <code>babble: QUIXOTIC - Sam from Ohio</code>. A name is up to 24 letters, digits and spaces, and links are not shown. With no name the flags show alone.</li>
<li>Single words are {unit} each. For several in one payment, list them before the dash and pay {unit} for each, as in <code>babble: QUIXOTIC ZEPHYR - Sam</code>.</li>
{f'<li>{pack_line[0].upper() + pack_line[1:]}. The note of a pack can hold words and patterns. A star stands for any letters: <code>SEA*</code> is every word that starts with SEA, <code>*ING</code> every word that ends in ING, <code>*OO*</code> every word with OO in it, and a star alone is any word. The words written out are taken first. Each pattern then adds words that have no sponsor yet, the ones most racks can spell first, until the pack is full.</li>' if packs else ''}
{'<li>A pack covers the words its note names. Words paid for and left unnamed are not carried over, so the form ends a pack note with a star unless that box is cleared.</li>' if packs else ''}
<li>The flags go up within a day and stay for as long as the site is online. A second sponsor of the same word is listed beside the first.</li>
<li>A flag is decoration. It does not change a word's stats, the filters or the order words are listed in.</li>
<li>A name that is abusive, advertises something or poses as someone else is left off; the flags still go up.</li>
<li>A payment whose note cannot be matched to words is held for review.</li>
<li>Venmo works only in the United States.</li>
<li>A sponsorship is a payment toward the cost of the site. It is not a charitable donation and buys no stake in the site or the game.</li>
<li>Towers of Babble and its word list belong to Everybody House Games, which has no part in sponsorships and receives none of the money.</li>
</ul>

<h2 id="list">Sponsored so far</h2>
<div id="sp-list"><p>Loading.</p></div>
<noscript><p>The list of sponsored words needs JavaScript.</p></noscript>
<script src="sponsors.js?v=2"></script>
"""
    return page("Sponsored words on Babbletiles", "Sponsor words in the Towers of Babble word finder: one for a dollar, 25 for $10 or 1,000 for $100. See the words that already have a sponsor.", "sponsors.html", body)


# Links marked data-amazon carry the Associates tag once config.js has one, and the required sentence shows with them.
AMAZON_JS = """<script>(function(){var t=(window.BR_CONFIG||{}).amazonTag;if(!t)return;document.querySelectorAll("a[data-amazon]").forEach(function(a){a.href+=(a.href.indexOf("?")<0?"?":"&")+"tag="+encodeURIComponent(t);a.rel="sponsored noopener";});var n=document.getElementById("amazon-note");if(n)n.hidden=false;})();</script>"""


def cheat_page():
    body = f"""
<h1>Cheat mode</h1>
<p class="lede">The developer of Towers of Babble regards word finders as cheating. This page gives what they wrote, what this site does beyond a list of words, and what that means for the scoreboards every player shares.</p>

<h2 id="developer">What the developer wrote</h2>
<p>Asked on the game's Steam forum, the developer wrote that in their view anagram solvers are cheating and make the game less fun, and that the team will not enforce against them or ban anyone (<a href="{STEAM_THREAD}">Steam discussion, December 9, 2026</a>).</p>

<h2 id="does">What this site does that the game does not</h2>
<ul>
<li><b>Every word at once.</b> The game's HINT gives one suggestion at a time and charges crystal after the first. This site lists every tower, harvester and modifier the rack can spell, with the level's word rules applied.</li>
<li><b>Use every tile.</b> It finds the fewest words that empty the rack.</li>
<li><b>Quests.</b> It sorts the words by the quests you hold, and finds a Mystery Word from a few words of its definition.</li>
<li><b>Metawords.</b> It lists every word a row of buildings can still become.</li>
<li><b>Semantic bonuses.</b> The game shows the pairs you have already found. This site lists every modifier that gives a building its semantic bonus, before any is tried.</li>
<li><b>Level forecasts.</b> A level's quests, the answer to its Mystery Word, a Void level's starting letters and the order its relics are offered in all follow from the level's name, and the site shows them. On the other tiers it can work out an attempt's seed from the starting letters, which shows the first relic offer and the first letter-upgrade cards before they are bought. These sit in a collapsed block under the level's mods.</li>
</ul>

<h2 id="boards">What that affects</h2>
<p>First clears and high scores are shared by all players. A run played with a finder lands on the same boards as a run played without one, so using this site changes a record other people care about.</p>

<h2 id="not">What the site does not do</h2>
<ul>
<li>It does not change the game, its memory or its save files, and it sends nothing to the game.</li>
<li>Share your rack reads a picture of the game's window in your browser. The picture is not uploaded.</li>
<li>The <a href="rules.html">rules reference</a> and the loadout planner say nothing about the tiles in your hand.</li>
</ul>

<h2 id="choice">The parts that can be left unused</h2>
<p>The forecasts stay hidden until their block is opened. The finder shows nothing until letters are typed or the rack is shared. The rules reference works on its own.</p>
"""
    return page("Cheat mode: what the developer of Towers of Babble thinks of word finders | Babbletiles", "The developer of Towers of Babble regards word finders as cheating. What they wrote, what Babbletiles does, and what it affects.", "cheat.html", body)


def feedback_page():
    issue = REPO + "/issues/new?" + "title=&body=" + "%0A".join(x.replace(" ", "%20") for x in ["What I did:", "", "What the site showed:", "", "What the game showed:", "", "Level name:", "Screen size (if the rack was misread):", "Game build (bottom of the site):"])
    body = f"""
<h1>Improvable</h1>
<p class="lede">This site was written with an AI model and checked against the game's own code wherever the game's code could be run. The parts that could not be checked that way are the ones most likely to be wrong, and reports are the quickest way to fix them.</p>

<h2 id="send">Where to send it</h2>
<p><a class="btn" href="{issue}" rel="noopener">Open an issue on GitHub</a></p>
<p>An issue needs a free GitHub account. <a href="{REPO}/issues">Issues already open</a> show what is known.</p>
<p id="contact" hidden>Or write to <a id="contact-link"></a>.</p>

<h2 id="useful">Reports that help most</h2>
<ul>
<li><b>A word the site lists and the game refuses</b>, or the reverse. Give the level's name: every rule comes from it.</li>
<li><b>A number that differs from the game's card</b>: damage, range, harvest amount, a special.</li>
<li><b>A rack or level name read wrongly</b> from the game's window or a screenshot. Give the screen size and, if possible, attach the picture.</li>
<li><b>A quest, level mod or relic the site does not handle.</b></li>
<li><b>A phone or browser where the page does not work.</b></li>
<li><b>Something missing</b> that would make the site more useful.</li>
</ul>

<h2 id="checked">What is checked already</h2>
<ul>
<li>The word rules are compared with the game's own rule check on about 285,000 word and level pairs.</li>
<li>Level tiers, level mods, quests, hint order, relic offers and starting letters are compared with output from the game's own code, run offline.</li>
<li>Reading the game's window was tested on the store screenshots and on a running game in one window size.</li>
<li>How the game finds metaword rows on the map was read from its code and not checked in a running game. What a metaword gives is checked against the code and, for one word, against a running game.</li>
</ul>
<p>The <a href="about.html">About</a> page lists the limits in full.</p>

<h2 id="source">The source</h2>
<p>The code, the tests and the tools that read the game's files are on <a href="{REPO}">GitHub</a>. Fixes are welcome as pull requests.</p>
<script>(function(){{var c=(window.BR_CONFIG||{{}}).contact;if(!c)return;var a=document.getElementById("contact-link");a.textContent=c.replace(/^mailto:/,"");a.href=c;document.getElementById("contact").hidden=false;}})();</script>
"""
    return page("Improvable: send a correction or a request | Babbletiles", "How to report a wrong word, a wrong number or a misread rack on Babbletiles, and what has been checked already.", "feedback.html", body)


def main():
    open(os.path.join(SITE, "cheat.html"), "w", encoding="utf8", newline="\n").write(cheat_page())
    open(os.path.join(SITE, "feedback.html"), "w", encoding="utf8", newline="\n").write(feedback_page())
    open(os.path.join(SITE, "rules.html"), "w", encoding="utf8", newline="\n").write(rules_page())
    open(os.path.join(SITE, "sponsors.html"), "w", encoding="utf8", newline="\n").write(sponsors_page())
    open(os.path.join(SITE, "about.html"), "w", encoding="utf8", newline="\n").write(about_page())
    today = meta["built"]
    open(os.path.join(SITE, "sitemap.xml"), "w", encoding="utf8", newline="\n").write(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        "".join(f"  <url><loc>{DOMAIN}/{p}</loc><lastmod>{today}</lastmod></url>\n" for p in ("", "rules.html", "sponsors.html", "cheat.html", "feedback.html", "about.html")) + "</urlset>\n")
    open(os.path.join(SITE, "robots.txt"), "w", encoding="utf8", newline="\n").write(f"User-agent: *\nAllow: /\nSitemap: {DOMAIN}/sitemap.xml\n")
    for n in ("rules.html", "about.html", "sponsors.html", "cheat.html", "feedback.html", "sitemap.xml", "robots.txt"):
        print(n, os.path.getsize(os.path.join(SITE, n)))


if __name__ == "__main__":
    main()
