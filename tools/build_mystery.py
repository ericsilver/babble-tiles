"""Builds docs/data/mystery.txt, the look-up index for the Mystery Word quest.

The quest reads: Make the N-letter word whose definition is "...". For each word the quest can ask for,
this writes the distinct words of its definition, cut to their first 6 letters, in alphabetical order and
without the common ones. That is enough to match what a player types against the right word. The
definitions themselves are not copied into the site.

    python tools/build_mystery.py --game "D:\\SteamLibrary\\steamapps\\common\\Towers of Babble"

The game folder is only read. The words the quest can ask for come from docs/data/sim.json
(questMysteryWords, written by tools/extract/SimDump.cs), so run this after build_data.py.

File format: the first line is "#stop" followed by the common words left out; every other line is a
quest word followed by its stems, all separated by single spaces.
"""
import argparse
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STEM = 6          # letters kept of each definition word
STOP = """a an the of to or and in on at by for with as is are was were be been being it its this that these those
which who whom whose what when where from into onto than then so such not no any some each other also etc esp
especially often usually typically something someone somebody anything anyone used use uses having has have had
can may might will would could should one very more most less out up down off over under about between through
during before after above below own same""".split()


def stems(text, stop):
    seen = set()
    for w in re.findall(r"[a-z]+", text.lower()):
        if len(w) >= 3 and w not in stop:
            seen.add(w[:STEM])
    return sorted(seen)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--game", required=True, help="the game's install folder (read only)")
    ap.add_argument("--out", default=os.path.join(ROOT, "docs", "data", "mystery.txt"))
    a = ap.parse_args()

    defs_path = os.path.join(a.game, "TowersOfBabble_Data", "StreamingAssets", "definitions.json")
    if not os.path.exists(defs_path):
        sys.exit("definitions.json not found under " + a.game)
    with open(defs_path, encoding="utf-8") as f:
        by_word = {e["w"]: e["d"] for e in json.load(f)["defs"]}
    with open(os.path.join(ROOT, "docs", "data", "sim.json"), encoding="utf-8") as f:
        words = json.load(f)["questMysteryWords"].split()

    stop = sorted(set(STOP))
    stopset = set(stop)
    lines, bare = ["#stop " + " ".join(stop)], []
    for w in sorted(set(words)):
        st = stems(by_word.get(w, ""), stopset)
        if not st:
            bare.append(w)
        lines.append(" ".join([w] + st))
    with open(a.out, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")

    n = len(lines) - 1
    total = sum(len(x.split()) - 1 for x in lines[1:])
    print("%d quest words, %d stems (%.1f a word), %d bytes -> %s" % (n, total, total / max(n, 1), os.path.getsize(a.out), os.path.relpath(a.out, ROOT)))
    if bare:
        print("no definition words for: " + " ".join(bare))

    # How well a few stems single out a word: for every word, its three longest stems must rank it first.
    index = [(x.split()[0], set(x.split()[1:])) for x in lines[1:]]
    alone = 0
    for w, st in index:
        pick = sorted(st, key=lambda s: (-len(s), s))[:3]
        if not pick:
            continue
        hits = [v for v, other in index if all(p in other for p in pick)]
        alone += hits == [w]
    print("three stems of a definition name exactly one word for %d of %d" % (alone, n))


if __name__ == "__main__":
    main()
