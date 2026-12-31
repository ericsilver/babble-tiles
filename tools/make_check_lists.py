"""Pick the levels and candidate words that tools/extract/RuleCheck.exe asks the game about.

    python tools/make_check_lists.py --game <game folder> --levels build/extract/levels.tsv --out build/check

Two or three levels are taken for every rule that restricts words or starting buildings, plus two
plain levels; the candidate words are a fixed random sample with every short word and extra
Y-initial and Y-final words (Y is where vowel rules differ).

Also writes allwords.txt, every word in the game's list plus the cursed words, which
tools/extract/QuestDump.exe runs through the game's quest code.
"""
import argparse
import collections
import json
import os
import random

RULES = ["MinWordLen", "MinScrabbleSum", "ValuableLettersRequired", "RequireDoubleLetter", "ForbidDoubleLetter",
         "WordsStartVowel", "WordsEndVowel", "WordsStartConsonant", "WordsEndConsonant", "RequiredLetter",
         "UniqueTowerFirstLetter", "UniqueTowerWordLength", "UniqueModWordLength", "StartersDoubleLetter",
         "StartersUniqueLetters", "StartersMaxLen", "StartersSameEnds", "StartersFirstLetter", "StartersStartVowel",
         "OneVowelPerRound", "UniqueRackLetters", "NoOnePointConsonants", "LetterExhaustion", "CurseLetter"]
VALUED = ("MinWordLen", "MinScrabbleSum", "StartersMaxLen")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--game", required=True)
    ap.add_argument("--levels", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    random.seed(7)
    pick, plain = collections.defaultdict(list), []
    for line in open(a.levels, encoding="utf8"):
        p = line.rstrip("\n").split("\t")
        kv = dict(x.split("=", 1) for x in p[4:])
        if "Descriptions" not in kv and len(plain) < 2:
            plain.append(p[0])
        for r in RULES:
            if r in kv:
                key = (r, kv[r]) if r in VALUED else (r, kv[r], kv.get("ValuableLetterMin")) if r == "ValuableLettersRequired" else (r,)
                if len(pick[key]) < (3 if len(key) == 1 else 2):
                    pick[key].append(p[0])
    # Levels that carry several word rules at once, to check which message the game reports first.
    multi = []
    word_rules = set(RULES[:10])
    for line in open(a.levels, encoding="utf8"):
        p = line.rstrip("\n").split("\t")
        if sum(1 for x in p[4:] if x.split("=", 1)[0] in word_rules) >= 3 and len(multi) < 25:
            multi.append(p[0])
    levels = sorted(set(plain + multi + [w for v in pick.values() for w in v]))
    units = json.load(open(os.path.join(a.game, "TowersOfBabble_Data", "StreamingAssets", "units.json"), encoding="utf8"))["units"]
    ws = sorted(u["word"] for u in units)
    samp = set(random.sample(ws, 2500))
    samp |= {w for w in ws if len(w) == 2}
    samp |= set(random.sample([w for w in ws if w[0] == "y" or w[-1] == "y"], 300))
    samp |= set(random.sample([w for w in ws if len(w) <= 4], 400))
    os.makedirs(a.out, exist_ok=True)
    open(os.path.join(a.out, "levels.txt"), "w", newline="\n").write("\n".join(levels) + "\n")
    open(os.path.join(a.out, "words.txt"), "w", newline="\n").write("\n".join(sorted(samp)) + "\n")
    sa = os.path.join(a.game, "TowersOfBabble_Data", "StreamingAssets")
    cursed = [l.strip().lower() for l in open(os.path.join(sa, "cursed_words.txt"), encoding="utf8") if l.strip() and not l.startswith("#")]
    everything = sorted(set(w.strip().lower() for w in ws) | set(cursed) | {"level", "abba", "zzz", "yyy"})
    open(os.path.join(a.out, "allwords.txt"), "w", newline="\n").write("\n".join(everything) + "\n")
    print(len(levels), "levels,", len(samp), "words,", len(everything), "words for the quest check")


if __name__ == "__main__":
    main()
