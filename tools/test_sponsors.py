"""Checks for tools/sponsors/sponsor.py: reading a Venmo email, reading a note, and turning payments into flags.

    python tools/test_sponsors.py

Works in a scratch folder with the real word list, so docs/data/sponsors.json is not touched. The email is
laid out as Venmo's 2026 payment emails are (taken from a "You paid" email, turned around); the people in it
are made up. The last check asks docs/sponsors.js for the note the site writes and reads it back.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(HERE, "sponsors"))
import sponsor  # noqa: E402

fails = 0


def check(name, ok, detail=""):
    global fails
    print(("ok   " if ok else "FAIL ") + name + (("  " + str(detail)) if detail and not ok else ""))
    if not ok:
        fails += 1


def mail(payer, amount, note, txn="9000000000000000000"):
    dollars, cents = amount.split(".")
    subject = "%s paid you $%s" % (payer, amount)
    body = ("%s %s\n\n| |\n\n| |\n\n| |\n\n| |\n|---|\n| | |\n|---|---|\n\n| |\n\n| |\n\n| |\n|---|\n| %s paid you $ %s. %s %s "
            "[See transaction](https://venmo.com/story/9000000000000000009?k=00000000-0000) ## Transaction details### Date Dec 31, 2026### Status Completed "
            "### Transaction ID %s### Sent to @example | |\n|---|---|\n\n| |\n\n| |\n|---|\n| For any issues, including the recipient not receiving funds, "
            "please contact us at Help Center at help.venmo.com. Venmo is a service of PayPal, Inc. | |\n|---|---|") % (subject, subject, payer, dollars, cents, note, txn)
    return subject, body


# ---- the email
s, b = mail("Jordan Example", "1.00", "babble: QUIXOTIC - Sam from Ohio")
p = sponsor.parse_mail(s, b)
check("a payment email gives the payer, the amount, the note and the transaction id",
      p == {"payer": "Jordan Example", "amount": 1.0, "note": "babble: QUIXOTIC - Sam from Ohio", "txn": "9000000000000000000"}, p)
p = sponsor.parse_mail(*mail("Ana Maria de la Cruz-Example", "1,250.00", ":venmo_dollar: babble: zephyr"))
check("a long name, a comma in the amount and an emoji code", p and p["payer"] == "Ana Maria de la Cruz-Example" and p["amount"] == 1250.0 and p["note"] == ":venmo_dollar: babble: zephyr", p)
check("an email about money sent, not received, is not a payment to the account", sponsor.parse_mail("You paid Jordan Example $2.00", b) is None)
check("a monthly statement is not a payment", sponsor.parse_mail("Your November 2026 transaction history", "Your transaction history for November 2026 is now available.") is None)
p = sponsor.parse_mail("Jordan Example paid you $1.00", "Nothing here that looks like the usual layout.")
check("a layout the reader does not know leaves the note unread, for review", p is not None and p["note"] is None, p)

# ---- the note
cases = [
    ("babble: QUIXOTIC", (["quixotic"], "", "")),
    ("Babble: quixotic - Sam from Ohio", (["quixotic"], "Sam from Ohio", "")),
    ("babble quixotic zephyr - Sam", (["quixotic", "zephyr"], "Sam", "")),
    ("babble: quixotic, zephyr and vow / The O'Neil-Smith Family", (["quixotic", "zephyr", "vow"], "The O'Neil-Smith Family", "")),
    (":tada: babble: QUIXOTIC \u2014 Sam \U0001F389", (["quixotic"], "Sam", "")),
    ("thanks! babble: vow", (["vow"], "", "")),
    ("babble: QUIXOTIC - Jos\u00e9 \u2019Pepe\u2019 N\u00fa\u00f1ez", (["quixotic"], "Jos 'Pepe' N ez", "")),
]
bad = [(n, sponsor.parse_note(n)) for n, want in cases if sponsor.parse_note(n) != want]
check("notes: one word, a name after a dash, several words, a slash, emoji, a long dash, accents", not bad, bad)
held = ["thanks for the tool", "", "babble:", "babble: 12345", "babble: http://x.example - me", "dinner and drinks", "rent", "QUIXOTIC", "Pizza!"]
bad = [(n, sponsor.parse_note(n)) for n in held if not sponsor.parse_note(n)[2]]
check("notes with no tag or no word are refused with a reason, one-word notes such as RENT included", not bad, bad)
check("a shown name keeps letters, digits, spaces and . ' & - and is cut at 24", sponsor.clean_name("  <b>Sam</b> & Co. -- the 'best' team in Ohio!! ") == "bSamb & Co. -- the 'best")

# ---- payments into flags, in a scratch folder
tmp = tempfile.mkdtemp(prefix="babble-sponsors-")
try:
    os.makedirs(os.path.join(tmp, "docs", "data"))
    shutil.copy(os.path.join(ROOT, "docs", "data", "words.txt"), os.path.join(tmp, "docs", "data", "words.txt"))
    json.dump({"price": 1, "venmo": "example", "noteTag": "babble", "sponsors": {"house": {"name": "House", "url": "https://example.org/"}},
               "words": {"vow": {"by": "house", "on": "2026-12-31"}}}, open(os.path.join(tmp, "docs", "data", "sponsors.json"), "w", encoding="utf8"))
    st = sponsor.Store(tmp)
    pay = lambda i, amount, note, payer="Jordan Example": {"id": i, "date": "2027-01-02", "payer": payer, "amount": amount, "note": note}  # noqa: E731
    e = st.apply(pay("t1", 1.0, "babble: QUIXOTIC - Sam from Ohio"), today="2027-01-02")
    check("a dollar with a word and a name plants a named flag", e["status"] == "applied" and st.data["words"]["quixotic"] == {"name": "Sam from Ohio", "on": "2027-01-02"}, e)
    e = st.apply(pay("t1", 1.0, "babble: QUIXOTIC - Sam from Ohio"), today="2027-01-03")
    check("the same transaction is handled once", e["status"] == "seen" and "also" not in st.data["words"]["quixotic"], e)
    e = st.apply(pay("t2", 1.0, "babble: zephyr"), today="2027-01-02")
    check("no name gives a flag with no name", e["status"] == "applied" and st.data["words"]["zephyr"] == {"on": "2027-01-02"}, e)
    e = st.apply(pay("t3", 1.0, "babble: zebra oxen"), today="2027-01-02")
    check("two words for one dollar is held", e["status"] == "held" and "zebra" not in st.data["words"], e)
    e = st.apply(pay("t4", 2.0, "babble: zebra oxen - Pat"), today="2027-01-02")
    check("two words for two dollars plants both", e["status"] == "applied" and st.data["words"]["zebra"]["name"] == "Pat" and st.data["words"]["oxen"]["name"] == "Pat", e)
    e = st.apply(pay("t5", 1.0, "babble: qzxv"), today="2027-01-02")
    check("a word that is not in the game's list is held", e["status"] == "held" and "qzxv" not in st.data["words"], e)
    e = st.apply(pay("t6", 0.5, "babble: tower"), today="2027-01-02")
    check("less than the price is held", e["status"] == "held", e)
    e = st.apply(pay("t7", 5.0, "thanks for the tool"), today="2027-01-02")
    check("a payment with no word in its note is held", e["status"] == "held", e)
    e = st.apply(pay("t8", 1.0, "babble: vow - Robin"), today="2027-01-02")
    check("a word that has a sponsor keeps it and lists the second beside it",
          e["status"] == "applied" and st.data["words"]["vow"]["by"] == "house" and st.data["words"]["vow"]["also"] == [{"name": "Robin", "on": "2027-01-02"}], st.data["words"]["vow"])
    e = st.apply(pay("t9", 1.0, "babble: tower - visit www.example.com"), today="2027-01-02")
    check("a name that is a link is left off and the flag still goes up", e["status"] == "applied" and st.data["words"]["tower"] == {"on": "2027-01-02"} and "name_note" in e, e)
    os.makedirs(st.private, exist_ok=True)
    open(st.holds_path, "w", encoding="utf8").write("t10\n")
    e = st.apply(pay("t10", 1.0, "babble: castle - Someone Rude"), today="2027-01-02")
    check("a name the watcher put on hold is left off", e["status"] == "applied" and st.data["words"]["castle"] == {"on": "2027-01-02"}, e)
    e = st.apply({"id": "t11", "payer": "X", "amount": 1.0, "note": None}, today="2027-01-02")
    check("an email whose note could not be found is held", e["status"] == "held", e)
    again = sponsor.Store(tmp)
    check("the data file is written as valid JSON and reads back the same", again.data == st.data and open(st.data_path, encoding="utf8").read().endswith("}\n"))
    led = st.ledger()
    check("every payment is in the private ledger with its payer; the public file names no payer",
          len(led) == 11 and all(x.get("payer") for x in led) and "Jordan" not in open(st.data_path, encoding="utf8").read(), len(led))

    # ---- emails waiting in the inbox folder
    inbox = os.path.join(st.private, "inbox")
    os.makedirs(inbox)
    for k, (payer, amount, note, txn) in enumerate([("Jordan Example", "1.00", "babble: GALLEON - Jo", "9000000000000000001"), ("Lee Example", "850.00", "rent", "9000000000000000002")]):
        subj, body = mail(payer, amount, note, txn)
        json.dump({"id": "gm%d" % k, "date": "2027-01-04T10:00:00Z", "subject": subj, "body": body}, open(os.path.join(inbox, "gm%d.json" % k), "w", encoding="utf8"))
    json.dump({"id": "gm9", "date": "2027-01-04", "subject": "Your December 2026 transaction history", "body": "x"}, open(os.path.join(inbox, "gm9.json"), "w", encoding="utf8"))
    rows = sponsor.read_inbox(st)
    out = [st.apply(pay_)["status"] if pay_ else "skipped" for _, pay_, _ in rows]
    check("emails in the inbox folder: one flag, an ordinary payment marked RENT held, a statement skipped", out == ["applied", "held", "skipped"] and st.data["words"]["galleon"]["name"] == "Jo" and "rent" not in st.data["words"], out)

    # ---- packs and patterns: 25 words for $10, 1,000 for $100, a star for any letters
    d = json.load(open(st.data_path, encoding="utf8"))
    d["packs"] = [{"words": 25, "price": 10}, {"words": 1000, "price": 100}]
    d["letterCost"] = sponsor.letter_costs(json.load(open(os.path.join(ROOT, "docs", "data", "sim.json"), encoding="utf8"))["letterFreq"])
    json.dump(d, open(st.data_path, "w", encoding="utf8"))
    st2 = sponsor.Store(tmp)
    got = [st2.words_for(a) for a in (0.5, 1, 2, 9.99, 10, 12, 100, 110, 250.5)]
    check("what a payment covers: $1 a word, 25 for $10, 1,000 for $100, the largest packs counted first", got == [0, 1, 2, 9, 25, 27, 1000, 1025, 2125], got)
    check("a note's items: words and star patterns, each once, stars run together",
          sponsor.parse_note("babble: Mermaid, sea* **ING sea* and *oo* - Ocean Fan") == (["mermaid", "sea*", "*ing", "*oo*"], "Ocean Fan", ""), sponsor.parse_note("babble: Mermaid, sea* **ING sea* and *oo* - Ocean Fan"))
    before = set(st2.data["words"])
    e = st2.apply(pay("p1", 10.0, "babble: MERMAID SEA* * - Ocean Fan"), today="2027-01-05")
    ws = e.get("words", [])
    seas = [w for w in ws[1:] if w.startswith("sea")]
    check("a $10 pack: the written word, then words that start with SEA, then the rest filled; 25 in all, none already sponsored, all under the name",
          e["status"] == "applied" and len(ws) == 25 and ws[0] == "mermaid" and len(seas) >= 1 and ws[1:1 + len(seas)] == seas and not (set(ws) & before) and e["unused"] == 0
          and all(st2.data["words"][w] == {"name": "Ocean Fan", "on": "2027-01-05"} for w in ws), e)
    e = st2.apply(pay("p2", 10.0, "babble: " + " ".join(sorted(w for w in st2.game_words() if len(w) == 5)[:26])), today="2027-01-05")
    check("26 words written out against a $10 pack are held", e["status"] == "held" and "covers 25" in e["reason"], e)
    e = st2.apply(pay("p3", 10.0, "babble: ZEPHYR QUARTZ"), today="2027-01-05")
    check("a pack that names fewer words than it covers plants those and records the rest as unused", e["status"] == "applied" and e["words"] == ["zephyr", "quartz"] and e["unused"] == 23 and "23 paid-for words not named" in sponsor.describe(e), e)
    had = set(st2.data["words"])
    e = st2.apply(pay("p4", 100.0, "babble: * - Big Sponsor"), today="2027-01-05")
    ws = e.get("words", [])
    check("$100 with a star alone: 1,000 flags, each on a word that had none, the easiest to spell first",
          e["status"] == "applied" and len(set(ws)) == 1000 and not (set(ws) & had) and ws == [w for w in st2.ranked() if w not in had][:1000] and "1000 flags" in sponsor.describe(e), sponsor.describe(e))
    e = st2.apply(pay("p5", 1.0, "babble: *ZZZQ*"), today="2027-01-05")
    check("a pattern that no word fits is held", e["status"] == "held", e)
    st3 = sponsor.Store(tmp)
    check("the data file is read back whole after 1,000 flags", len(st3.data["words"]) == len(st2.data["words"]) and st3.data["packs"] == d["packs"] and st3.data["letterCost"] == d["letterCost"], len(st3.data["words"]))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

# ---- the site previews a pack exactly as this script fills it
try:
    real = sponsor.Store(ROOT)
    lists = ["MERMAID SEA* *", "*ING", "QU* *Q*", "VOW LOVE *", "*", "ZZZNOTAWORD TEA"]
    js2 = ("const fs = require('fs'); const S = require(%s).BabbleSponsors;"
           "S.data = JSON.parse(fs.readFileSync(%s, 'utf8'));"
           "S.useWords(fs.readFileSync(%s, 'utf8').split('\\n').map((l) => l.slice(0, l.indexOf(' '))).filter(Boolean));"
           "console.log(JSON.stringify({ covers: [0.5, 1, 2, 9.99, 10, 12, 100, 110, 250.5].map((a) => S.wordsFor(a)),"
           " lists: %s.map((t) => [25, 1000].map((n) => { const r = S.resolve(S.items(t), n); return [r.words, r.unknown, r.over, r.unused]; })) }));"
           ) % (json.dumps(os.path.join(ROOT, "docs", "sponsors.js")), json.dumps(real.data_path), json.dumps(real.words_path), json.dumps(lists))
    out = json.loads(subprocess.run(["node", "-e", js2], capture_output=True, text=True, check=True).stdout)
    mine = [[list(real.resolve(sponsor.parse_note("babble: " + t)[0], n)) for n in (25, 1000)] for t in lists]
    mine = json.loads(json.dumps(mine))
    check("the site counts what a payment covers as this script does", out["covers"] == [real.words_for(a) for a in (0.5, 1, 2, 9.99, 10, 12, 100, 110, 250.5)], out["covers"])
    diff = [(lists[i], n) for i in range(len(lists)) for k, n in enumerate((25, 1000)) if out["lists"][i][k] != mine[i][k]]
    check("the site's preview of a pack lists the same words in the same order as this script plants: %d lists at 25 and at 1,000 words" % len(lists), not diff, diff)
    check("words with a sponsor are skipped by patterns and kept when written out", "love" in mine[3][0][0] and "vow" in mine[3][0][0] and not (set(mine[4][1][0]) & set(real.data["words"])), mine[3][0][0][:5])
except (OSError, subprocess.CalledProcessError) as err:
    check("the site's preview of a pack matches this script (needs node)", False, getattr(err, "stderr", err))

# ---- the site and this script agree on the note
js = ("const S = require(%s).BabbleSponsors;"
      "console.log(JSON.stringify([['quixotic',''],['zephyr','Sam from Ohio'],['vow',\"The O'Neil-Smith Family & Co.\"],['tower','<script>alert(1)</script>']].map(([w, n]) => S.payNote(w, n))));"
      ) % json.dumps(os.path.join(ROOT, "docs", "sponsors.js"))
try:
    notes = json.loads(subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True).stdout)
    got = [sponsor.parse_note(n)[:2] for n in notes]
    want = [(["quixotic"], ""), (["zephyr"], "Sam from Ohio"), (["vow"], "The O'Neil-Smith Family"), (["tower"], "scriptalert1script")]
    check("the note the site writes is the note this script reads: " + " | ".join(notes), got == want, got)
except (OSError, subprocess.CalledProcessError) as err:
    check("the note the site writes is the note this script reads (needs node)", False, err)

print("%d failed" % fails if fails else "all sponsor checks passed")
sys.exit(1 if fails else 0)
