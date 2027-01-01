"""Sponsored words: turn payments into flags on the site.

    python tools/sponsors/sponsor.py ingest [--dry-run]        read private/sponsors/inbox/*.json (Venmo emails) and apply them
    python tools/sponsors/sponsor.py pay --id ID --payer NAME --amount 1.00 --note "babble: WORD - Name"
    python tools/sponsors/sponsor.py add WORD [--name "Shown name" | --by SPONSOR_ID]
    python tools/sponsors/sponsor.py name WORD "Shown name"    set or change the name shown with a flag ("" removes it)
    python tools/sponsors/sponsor.py remove WORD
    python tools/sponsors/sponsor.py list | held | seen
    python tools/sponsors/sponsor.py costs                     write the letter costs the ranking uses into sponsors.json

What is public and what is not:
  docs/data/sponsors.json      the site reads this: each sponsored word, the date, and the name the sponsor asked to show
  private/sponsors/            never published (git ignores it): ledger.jsonl holds every payment with the payer's
                               name, the amount and the note; inbox/ and done/ hold the emails as they were read

A payment is matched to its words by its note, which the site fills in as "babble: WORD" or "babble: WORD - Name".
Several words may be listed before the dash. The amount says how many words the payment covers: the "price" for
one word, and the "packs" in sponsors.json for many (25 for $10, 1000 for $100), the largest packs counted first.

An item with a star is a pattern: SEA* is every word that starts with SEA, *ING every word that ends in ING,
*OO* every word with OO in it, and * alone is any word. The words written out are taken first. Then each pattern
in turn adds words that have no sponsor yet, the ones most racks can spell first (by the letter costs in
sponsors.json, then A to Z), until the payment is used up. docs/sponsors.js previews the same list by the same
rules; tools/test_sponsors.py checks the two against each other.

Anything that cannot be matched exactly (no tag, a word that is not in the game's list, more words written out
than the payment covers) is held, never guessed. A note with no tag is always held: the account also receives
ordinary payments, and "rent" is a word in the game. A payment is handled once: its Venmo transaction id goes in
the ledger.
"""
import argparse
import datetime
import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
NAME_MAX = 24          # the same limit as docs/sponsors.js
WORD_RE = re.compile(r"[a-z]+")
ITEM_RE = re.compile(r"[a-z*]+")
EMOJI_CODE = re.compile(r":[a-z0-9_+\-]+:")          # Venmo's plain-text emails write emoji as :name:
LINKISH = re.compile(r"(https?|www)\b|\.(com|net|org|io|gg|ly|co|tv|me|xyz|app|dev)\b|@", re.I)


def clean_name(s):
    """A shown name: letters, digits, spaces and . ' & - only, as docs/sponsors.js cleans it."""
    s = re.sub(r"[^A-Za-z0-9 .'&-]", "", s or "")
    s = re.sub(r"\s+", " ", s)
    s = re.sub(r"^[\s-]+", "", s)
    return s[:NAME_MAX].strip()


def parse_note(note, tag="babble"):
    """The words and the shown name a payment note asks for.

    Returns (items, name, problem). The items are everything after the tag up to the first dash, slash or bar: words,
    and patterns with a star, each once and in order. The name is what follows. A note without the tag is never read
    as a sponsorship, even when it is one word: "rent" or "pizza" on an ordinary payment must not plant a flag.
    """
    raw = EMOJI_CODE.sub(" ", note or "")
    raw = re.sub(r"[\u2012-\u2015]", "-", raw)           # en and em dashes, as a phone keyboard types them
    raw = re.sub(r"[\u2018\u2019]", "'", raw)
    raw = re.sub(r"[^\x20-\x7e]", " ", raw)            # emoji and other symbols
    raw = re.sub(r"\s+", " ", raw).strip()
    if not raw:
        return [], "", "the note is empty"
    m = re.search(r"\b" + re.escape(tag) + r"\b\s*[:=]?\s*(.*)$", raw, re.I)
    if not m:
        return [], "", 'the note has no "%s:" tag' % tag
    rest = m.group(1)
    parts = re.split(r"\s+-+\s*|\s*[/|]\s*|\s*-+\s+", rest, maxsplit=1)
    words_part, name_part = parts[0], (parts[1] if len(parts) > 1 else "")
    if re.search(r"[^A-Za-z ,;&+*]", words_part):
        return [], "", "the words in the note could not be read: " + words_part.strip()[:40]
    words = [re.sub(r"\*+", "*", w) for w in ITEM_RE.findall(re.sub(r"\band\b", " ", words_part.lower()))]
    if not words:
        return [], "", "the note names no word"
    return list(dict.fromkeys(words)), name_part.strip(), ""


def is_pattern(item):
    return "*" in item


def pattern_re(item):
    """A pattern as a test on a whole word: each star is any run of letters."""
    return re.compile("^" + "[a-z]*".join(re.escape(x) for x in item.split("*")) + "$")


def letter_costs(freq):
    """How rare each letter is in the tile bag, as whole numbers: 1000 x log2(tiles in the bag / tiles of the letter).
    A word's cost is the sum for its letters, so a lower cost means more racks can spell it."""
    import math
    total = sum(freq.values())
    return {ch.lower(): int(round(1000 * math.log2(total / n))) for ch, n in sorted(freq.items()) if n > 0}


def parse_mail(subject, body):
    """A Venmo "NAME paid you $1.00" email as a payment: payer, amount, note, transaction id. None if it is not one.

    The layout is the one Venmo sends in 2026: the headline twice, then the amount in large type, the note, a
    "See transaction" link and a details block with the transaction id.
    """
    m = re.match(r"^\s*(.+?) paid you(?:r)? \$([\d,]+(?:\.\d\d)?)(?: request)?\s*$", subject or "")
    if not m:
        return None
    payer, amount = m.group(1).strip(), float(m.group(2).replace(",", ""))
    text = re.sub(r"\s+", " ", body or "")
    note = None
    cut = text.find("See transaction")
    if cut >= 0:
        head = text[:cut]
        hits = list(re.finditer(r"paid you(?:r)? \$\s*[\d,]+\s*(?:\.\s*\d\d)?(?: request)?", head))
        if hits:
            note = re.sub(r"[|\[\]]", " ", head[hits[-1].end():])
            note = re.sub(r"\s+", " ", note).strip()
    if note is None:
        old = re.search(r"\bNote:?\s*(.+?)\s*(?:Payment ID|Transaction ID|$)", text)     # the older layout
        if old:
            note = old.group(1).strip()
    tid = re.search(r"(?:Transaction|Payment) ID:?\s*#?\s*(\d{6,})", text)
    return {"payer": payer, "amount": amount, "note": note, "txn": tid.group(1) if tid else ""}


class Store:
    """The public data file and the private ledger, under one root so a test can use a scratch folder."""

    def __init__(self, root=ROOT):
        self.root = root
        self.data_path = os.path.join(root, "docs", "data", "sponsors.json")
        self.words_path = os.path.join(root, "docs", "data", "words.txt")
        self.private = os.path.join(root, "private", "sponsors")
        self.ledger_path = os.path.join(self.private, "ledger.jsonl")
        self.holds_path = os.path.join(self.private, "name_holds.txt")
        self._words = None
        self._ranked = None
        self.data = json.load(open(self.data_path, encoding="utf8"))
        self.data.setdefault("words", {})
        self.data.setdefault("sponsors", {})

    # ---- reading
    def game_words(self):
        if self._words is None:
            self._words = set()
            for line in open(self.words_path, encoding="utf8"):
                k = line.find(" ")
                if k > 0:
                    self._words.add(line[:k])
        return self._words

    def ledger(self):
        if not os.path.exists(self.ledger_path):
            return []
        return [json.loads(x) for x in open(self.ledger_path, encoding="utf8") if x.strip()]

    def name_holds(self):
        if not os.path.exists(self.holds_path):
            return set()
        return {x.strip() for x in open(self.holds_path, encoding="utf8") if x.strip() and not x.startswith("#")}

    # ---- prices and the order patterns fill in
    def words_for(self, amount):
        """How many words a payment covers: the largest packs first, then single words (as docs/sponsors.js counts)."""
        left, n = int(round(float(amount or 0) * 100)), 0
        if left <= 0:
            return 0
        packs = [p for p in self.data.get("packs") or [] if p.get("words", 0) > 0 and p.get("price", 0) > 0]
        for p in sorted(packs, key=lambda p: -float(p["price"])):
            c = int(round(float(p["price"]) * 100))
            k = left // c
            n += k * int(p["words"])
            left -= k * c
        return n + left // int(round(float(self.data.get("price") or 1) * 100))

    def ranked(self):
        """Every word, the ones most racks can spell first: by letter cost, then A to Z."""
        if self._ranked is None:
            cost = self.data.get("letterCost") or {}
            self._ranked = sorted(self.game_words(), key=lambda w: (sum(int(cost.get(ch, 0)) for ch in w), w))
        return self._ranked

    def resolve(self, items, budget):
        """The words a note's items take with room for `budget` words: (words, unknown, over, unused).
        Written-out words first, then each pattern adds unsponsored words in ranked order."""
        explicit = [t for t in items if not is_pattern(t)]
        unknown = [w for w in explicit if w not in self.game_words()]
        out = [w for w in explicit if w in self.game_words()][:max(0, budget)]
        taken = set(out)
        for p in [t for t in items if is_pattern(t)]:
            if len(out) >= budget:
                break
            rx = pattern_re(p)
            for w in self.ranked():
                if len(out) >= budget:
                    break
                if w in taken or w in self.data["words"] or not rx.match(w):
                    continue
                out.append(w)
                taken.add(w)
        return out, unknown, len(explicit) > budget, max(0, budget - len(out))

    # ---- writing
    def save(self):
        d = self.data
        compact = ("packs", "letterCost")          # small tables read better on one line
        lines = []
        for k, v in d.items():
            if k != "words":
                body = json.dumps(v, ensure_ascii=False) if k in compact else json.dumps(v, indent=2, ensure_ascii=False).replace("\n", "\n  ")
                lines.append("  %s: %s" % (json.dumps(k), body))
        text = "{\n" + ",\n".join(lines) + ',\n  "words": {\n'
        text += ",\n".join("    %s: %s" % (json.dumps(w), json.dumps(e, ensure_ascii=False)) for w, e in d["words"].items())
        text += "\n  }\n}\n"
        json.loads(text)
        with open(self.data_path, "w", encoding="utf8", newline="\n") as f:
            f.write(text)

    def log(self, entry):
        os.makedirs(self.private, exist_ok=True)
        with open(self.ledger_path, "a", encoding="utf8", newline="\n") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")

    def put(self, word, entry):
        """Plant a flag. A word that already has a sponsor keeps it and lists the new one beside it."""
        cur = self.data["words"].get(word)
        if cur is None:
            self.data["words"][word] = entry
            return "new"
        cur.setdefault("also", []).append(entry)
        return "also"

    # ---- one payment
    def apply(self, pay, today=None, dry=False):
        """pay: {id, date, payer, amount, note}. Returns the ledger entry written (status applied, held or seen)."""
        today = today or datetime.date.today().isoformat()
        price = float(self.data.get("price") or 1)
        pid = str(pay.get("id") or "")
        base = {"id": pid, "mail": pay.get("mail", ""), "date": pay.get("date", ""), "payer": pay.get("payer", ""), "amount": pay.get("amount"),
                "note": pay.get("note"), "at": datetime.datetime.now().isoformat(timespec="seconds")}
        if pid and any(x.get("id") == pid for x in self.ledger()):
            return dict(base, status="seen", reason="already handled")

        def held(reason):
            e = dict(base, status="held", reason=reason)
            if not dry:
                self.log(e)
            return e

        if pay.get("note") is None:
            return held("the note could not be found in the email")
        items, name, problem = parse_note(pay["note"], self.data.get("noteTag") or "babble")
        if problem:
            return held(problem)
        amount = pay.get("amount") or 0
        budget = self.words_for(amount)
        words, unknown, over, unused = self.resolve(items, budget)
        if unknown:
            return held("not in the game's word list: " + ", ".join(unknown))
        if budget < 1 or over:
            named = len([t for t in items if not is_pattern(t)])
            return held("paid $%.2f, which covers %d %s; the note names %d" % (amount, budget, "word" if budget == 1 else "words", named))
        if not words:
            return held("no word without a sponsor fits the note")
        shown, name_note = clean_name(name), ""
        if name and (pid in self.name_holds() or pay.get("mail", "") in self.name_holds()):
            shown, name_note = "", "name held for review: " + name[:60]
        elif name and (LINKISH.search(name) or len(re.sub(r"[^A-Za-z0-9]", "", shown)) < 2):
            shown, name_note = "", "name not shown (a link, or nothing readable): " + name[:60]
        result = []
        for w in words:
            entry = {"on": today}
            if shown:
                entry = {"name": shown, "on": today}
            result.append((w, self.put(w, entry) if not dry else ("also" if w in self.data["words"] else "new")))
        e = dict(base, status="applied", words=[w for w, _ in result], shown=shown, second=[w for w, how in result if how == "also"], bought=budget, unused=unused)
        if name_note:
            e["name_note"] = name_note
        if not dry:
            self.save()
            self.log(e)
        return e


def read_inbox(store):
    """Emails saved by the watcher as private/sponsors/inbox/<gmail id>.json: {id, date, subject, body}."""
    out = []
    for path in sorted(glob.glob(os.path.join(store.private, "inbox", "*.json"))):
        try:
            mail = json.load(open(path, encoding="utf8"))
        except (ValueError, OSError) as err:
            out.append((path, None, "unreadable file: %s" % err))
            continue
        p = parse_mail(mail.get("subject", ""), mail.get("body", ""))
        if p is None:
            out.append((path, None, "not a payment to this account: " + str(mail.get("subject", ""))[:60]))
            continue
        pay = {"id": p["txn"] or "mail-" + str(mail.get("id", "")), "mail": str(mail.get("id", "")), "date": str(mail.get("date", ""))[:10],
               "payer": p["payer"], "amount": p["amount"], "note": p["note"]}
        out.append((path, pay, ""))
    return out


def describe(e):
    if e["status"] == "applied":
        ws = e["words"]
        s = ("flag on " + ", ".join(w.upper() for w in ws) if len(ws) <= 8 else "%d flags (%s and %d more)" % (len(ws), ", ".join(w.upper() for w in ws[:6]), len(ws) - 6))
        s += ' as "%s"' % e["shown"] if e.get("shown") else " with no name"
        if e.get("unused"):
            s += "; %d paid-for %s not named" % (e["unused"], "word" if e["unused"] == 1 else "words")
        if e.get("second"):
            s += " (already sponsored, listed second: %s)" % ", ".join(w.upper() for w in e["second"])
        return s + ("; " + e["name_note"] if e.get("name_note") else "")
    return "%s: %s" % (e["status"], e.get("reason", ""))


def main(argv=None):
    ap = argparse.ArgumentParser(description="Sponsored words for the site.")
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("ingest"); a.add_argument("--dry-run", action="store_true")
    a = sub.add_parser("pay"); a.add_argument("--id", required=True); a.add_argument("--payer", default=""); a.add_argument("--amount", type=float, required=True)
    a.add_argument("--note", required=True); a.add_argument("--date", default=""); a.add_argument("--dry-run", action="store_true")
    a = sub.add_parser("add"); a.add_argument("word"); a.add_argument("--name", default=""); a.add_argument("--by", default="")
    a = sub.add_parser("name"); a.add_argument("word"); a.add_argument("shown")
    a = sub.add_parser("remove"); a.add_argument("word")
    sub.add_parser("list"); sub.add_parser("held"); sub.add_parser("seen"); sub.add_parser("costs")
    args = ap.parse_args(argv)
    st = Store()
    if args.cmd == "costs":
        freq = json.load(open(os.path.join(ROOT, "docs", "data", "sim.json"), encoding="utf8"))["letterFreq"]
        st.data["letterCost"] = letter_costs(freq)
        st.save()
        top = st.ranked()[:12] if hasattr(st, "ranked") else []
        print("letter costs written for %d letters; the words most racks can spell: %s" % (len(st.data["letterCost"]), ", ".join(top)))
        return
    if args.cmd == "ingest":
        mails = read_inbox(st)
        n = {"applied": 0, "held": 0, "seen": 0, "skipped": 0}
        for path, pay, why in mails:
            if pay is None:
                n["skipped"] += 1
                print("skipped %s: %s" % (os.path.basename(path), why))
            else:
                e = st.apply(pay, dry=args.dry_run)
                n[e["status"]] += 1
                print("%s  $%.2f  %s" % (pay["id"], pay["amount"], describe(e)))
            if not args.dry_run:
                done = os.path.join(st.private, "done")
                os.makedirs(done, exist_ok=True)
                os.replace(path, os.path.join(done, os.path.basename(path)))
        print("%d emails: %d applied, %d held, %d already handled, %d not payments%s" % (len(mails), n["applied"], n["held"], n["seen"], n["skipped"], " (dry run, nothing written)" if args.dry_run else ""))
    elif args.cmd == "pay":
        e = st.apply({"id": args.id, "payer": args.payer, "amount": args.amount, "note": args.note, "date": args.date}, dry=args.dry_run)
        print(describe(e))
    elif args.cmd == "add":
        w = args.word.lower()
        if w not in st.game_words():
            sys.exit("%s is not in the game's word list" % w.upper())
        if args.by and args.by not in st.data["sponsors"]:
            sys.exit('no sponsor "%s" in sponsors.json; known: %s' % (args.by, ", ".join(st.data["sponsors"])))
        entry = {"by": args.by} if args.by else ({"name": clean_name(args.name)} if clean_name(args.name) else {})
        entry["on"] = datetime.date.today().isoformat()
        how = st.put(w, entry)
        st.save()
        st.log({"id": "", "status": "applied", "words": [w], "shown": entry.get("name", ""), "by": args.by, "note": "added by hand", "at": datetime.datetime.now().isoformat(timespec="seconds")})
        print("flag on %s%s" % (w.upper(), " (listed second)" if how == "also" else ""))
    elif args.cmd == "name":
        w = args.word.lower()
        if w not in st.data["words"]:
            sys.exit("%s has no sponsor" % w.upper())
        e = st.data["words"][w]
        if "by" in e:
            sys.exit("%s belongs to the named sponsor %s; edit that sponsor in sponsors.json" % (w.upper(), e["by"]))
        if clean_name(args.shown):
            e["name"] = clean_name(args.shown)
        else:
            e.pop("name", None)
        st.save()
        print("%s now shows %s" % (w.upper(), '"%s"' % e["name"] if e.get("name") else "no name"))
    elif args.cmd == "remove":
        w = args.word.lower()
        if st.data["words"].pop(w, None) is None:
            sys.exit("%s has no sponsor" % w.upper())
        st.save()
        print("flag removed from %s" % w.upper())
    elif args.cmd == "list":
        for w, e in st.data["words"].items():
            who = st.data["sponsors"].get(e.get("by"), {}).get("name") if e.get("by") else e.get("name") or "(no name)"
            print("%-16s %s  %s%s" % (w, e.get("on", ""), who, "  +%d more" % len(e["also"]) if e.get("also") else ""))
        print("%d sponsored words" % len(st.data["words"]))
    elif args.cmd == "held":
        rows = [x for x in st.ledger() if x.get("status") == "held"]
        for x in rows:
            print("%s  %s  $%s  %s  note: %r  (%s)" % (x.get("date", ""), x.get("payer", ""), x.get("amount"), x.get("id", ""), x.get("note"), x.get("reason", "")))
        print("%d held" % len(rows))
    elif args.cmd == "seen":
        for x in st.ledger():
            if x.get("mail"):
                print(x["mail"])


if __name__ == "__main__":
    main()
