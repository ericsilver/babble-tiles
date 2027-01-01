"""Build the data behind the site's Semantic Bonus look-up from an installed copy of Towers of Babble.

    python tools/build_semantic.py [--game "D:/SteamLibrary/steamapps/common/Towers of Babble"]

The game gives a building up to +50% damage (harvest, on a harvester) for each modifier whose word fits the
building's word. How it decides (SemanticBuffs in the game's code):

  * Every word has a 64-number vector. For a building, the game ranks the modifiers it calls eligible (about
    10,000 common ones) by how close their vectors are to the building's, adjectives and verbs apart. The
    150 closest of each kind give a bonus: all of it for the first 50, falling in a line to six tenths of it
    at place 150.
  * A second set of vectors ("bare") is ranked the same way, and its 50 closest of each kind give all of it.
  * A list of named pairs gives all of it whatever the vectors say.

Those three things are text assets inside the game's resources.assets: semantic_vectors,
semantic_vectors_bare and semantic_pairs. They are read here and written to docs/data/ in the order of the
site's own word list (docs/data/words.txt, so run tools/build_data.py first):

  sem-mods.bin    the eligible modifiers: their words, kinds and both vectors
  sem-hosts.bin   128 bytes for each tower and harvester of words.txt (cursed towers included), in its order:
                  both vectors, or zeros where the game has none for the word
  sem-pairs.txt   the named pairs, one building per line: "building modifier modifier ..."

The game folder is only read.
"""
import argparse
import json
import os
import struct
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAGIC = b"BSM1"


def find_game(arg):
    if arg:
        return arg
    for lib in (r"C:\Program Files (x86)\Steam", r"D:\SteamLibrary", r"E:\SteamLibrary"):
        p = os.path.join(lib, "steamapps", "common", "Towers of Babble")
        if os.path.isdir(p):
            return p
    sys.exit("Game folder not found; pass --game")


def text_asset(data, name, ok):
    """The bytes of a Unity TextAsset called name. In a serialized file a TextAsset is its name (length, bytes,
    padding to four) followed by its contents (length, bytes). ok(contents) says whether a match is the real one."""
    nb = name.encode("ascii")
    key = struct.pack("<i", len(nb)) + nb + b"\0" * ((4 - len(nb) % 4) % 4)
    pos, found = 0, []
    while True:
        i = data.find(key, pos)
        if i < 0:
            break
        pos = i + 1
        at = i + len(key)
        if at + 4 > len(data):
            continue
        n = struct.unpack_from("<i", data, at)[0]
        if n <= 0 or at + 4 + n > len(data):
            continue
        blob = data[at + 4:at + 4 + n]
        if ok(blob):
            found.append(blob)
    if len(found) != 1:
        sys.exit("resources.assets: expected one text asset named %s, found %d" % (name, len(found)))
    return found[0]


def vector_set(blob, name):
    """SemanticDB.VectorSet.Load: 'SSV2', count, dims, then for each word: length, letters, flags, dims signed bytes."""
    if blob[:4] != b"SSV2":
        sys.exit("%s: the format is %r, not SSV2; the game changed how it stores its word vectors" % (name, blob[:4]))
    count, dims = struct.unpack_from("<ii", blob, 4)
    pos, index, flags, offs = 12, {}, [], []
    for k in range(count):
        n = blob[pos]
        w = blob[pos + 1:pos + 1 + n].decode("utf8")
        pos += 1 + n
        flags.append(blob[pos])
        pos += 1
        offs.append(pos)
        pos += dims
        index[w] = k
    if pos != len(blob):
        sys.exit("%s: %d bytes read of %d" % (name, pos, len(blob)))
    return {"blob": blob, "dims": dims, "index": index, "flags": flags, "offs": offs, "words": list(index)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--game")
    ap.add_argument("--out", default=os.path.join(ROOT, "docs", "data"))
    a = ap.parse_args()
    game = find_game(a.game)
    data_dir = os.path.join(game, "TowersOfBabble_Data")
    sa = os.path.join(data_dir, "StreamingAssets")

    # The game's word table (UnitDatabase.Load): every unit of units.json that is not on the blacklist.
    black = set()
    for line in open(os.path.join(sa, "blacklist.txt"), encoding="utf8"):
        t = line.strip()
        if t and t[0] != "#":
            black.add(t.lower())
    kind = {}
    for u in json.load(open(os.path.join(sa, "units.json"), encoding="utf8"))["units"]:
        w = (u.get("word") or "").lower()
        if w and w not in black:
            kind[w] = u["kind"]

    res = open(os.path.join(data_dir, "resources.assets"), "rb").read()
    main_set = vector_set(text_asset(res, "semantic_vectors", lambda b: b[:3] == b"SSV"), "semantic_vectors")
    bare_set = vector_set(text_asset(res, "semantic_vectors_bare", lambda b: b[:3] == b"SSV"), "semantic_vectors_bare")
    pairs_text = text_asset(res, "semantic_pairs", lambda b: b"\t" in b[:200]).decode("utf8")
    dims = main_set["dims"]
    if bare_set["dims"] != dims:
        sys.exit("the two vector sets have different sizes: %d and %d" % (dims, bare_set["dims"]))

    # ---- the modifiers the game ranks (SemanticBuffs.ModRows and BuildWin): in the vector set, a modifier in the
    # word table, and flagged eligible. Words too short to spell and words the game turns into cursed towers are
    # kept: they hold places in the ranking all the same.
    def mod_rows(vs):
        rows = []
        for w, k in vs["index"].items():
            kd = kind.get(w)
            if kd in ("MODIFIER_QUALITY", "MODIFIER_ACTION") and vs["flags"][k] & 1:
                rows.append((w, 0 if kd == "MODIFIER_QUALITY" else 1))
        return rows
    mods = mod_rows(main_set)
    if mods != mod_rows(bare_set):
        sys.exit("the two vector sets do not rank the same modifiers in the same order")
    if not (2000 < len(mods) < 60000):
        sys.exit("unexpected number of eligible modifiers: %d" % len(mods))

    # ---- the site's buildings, in the order of words.txt
    hosts, site_mods = [], set()
    for line in open(os.path.join(a.out, "words.txt"), encoding="utf8"):
        p = line.rstrip("\n").split(" ")
        if len(p) < 2:
            continue
        if p[1] in ("T", "H", "t", "h"):      # a lower-case kind is a building that is not a level (a cursed tower)
            hosts.append(p[0])
        else:
            site_mods.add(p[0])

    def vec(vs, w):
        k = vs["index"].get(w)
        if k is None:
            return bytes(dims)
        v = vs["blob"][vs["offs"][k]:vs["offs"][k] + dims]
        if not any(v):
            sys.exit("%s has an all-zero vector, which this file uses to mean no vector" % w)
        return v

    names = "\n".join(w for w, _ in mods).encode("ascii")
    with open(os.path.join(a.out, "sem-mods.bin"), "wb") as f:
        f.write(MAGIC + struct.pack("<IIII", len(mods), dims, len(hosts), len(names)))
        f.write(names)
        f.write(bytes(k for _, k in mods))
        for vs in (main_set, bare_set):
            for w, _ in mods:
                f.write(vec(vs, w))
    missing = [0, 0]
    with open(os.path.join(a.out, "sem-hosts.bin"), "wb") as f:
        for w in hosts:
            for j, vs in enumerate((main_set, bare_set)):
                v = vec(vs, w)
                missing[j] += not any(v)
                f.write(v)

    # ---- named pairs (SemanticBuffs.EnsurePairs): "building<TAB>modifier modifier ...". Kept for the site's own
    # buildings and modifiers.
    host_set, out, n_pairs = set(hosts), [], 0
    for line in pairs_text.split("\n"):
        t = line.find("\t")
        if t <= 0:
            continue
        h = line[:t].lower()
        ms = sorted({m.lower() for m in line[t + 1:].strip().split(" ") if m.lower() in site_mods})
        if h in host_set and ms:
            out.append(h + " " + " ".join(ms))
            n_pairs += len(ms)
    out.sort()
    with open(os.path.join(a.out, "sem-pairs.txt"), "w", encoding="utf8", newline="\n") as f:
        f.write("\n".join(out) + "\n")

    n_q = sum(1 for _, k in mods if k == 0)
    print("sem-mods.bin   %d eligible modifiers (%d adjectives, %d verbs), %d numbers each, %d bytes" % (
        len(mods), n_q, len(mods) - n_q, dims, os.path.getsize(os.path.join(a.out, "sem-mods.bin"))))
    print("sem-hosts.bin  %d buildings, %d bytes; without a vector: %d in the main set, %d in the bare set" % (
        len(hosts), os.path.getsize(os.path.join(a.out, "sem-hosts.bin")), missing[0], missing[1]))
    print("sem-pairs.txt  %d named pairs for %d buildings" % (n_pairs, len(out)))
    print("eligible modifiers that cannot be attached (too short to spell, or cursed): %d" % sum(1 for w, _ in mods if w not in site_mods))


if __name__ == "__main__":
    main()
