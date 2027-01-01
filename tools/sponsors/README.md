# Sponsored words

A visitor pays the price of a word on Venmo with a note such as `babble: QUIXOTIC - Sam from Ohio`. The word then carries a small flag on the site, with the name if one was given.

- `docs/data/sponsors.json` is what the site reads: the price, the Venmo username, named sponsors with a link, and each sponsored word. An empty `venmo` turns the offer off; flags already planted still show.
- `docs/sponsors.js` draws the flag, builds the payment link and renders `sponsors.html`.
- `sponsor.py` turns payments into flags. `python tools\sponsors\sponsor.py --help` lists the commands: `ingest`, `pay`, `add`, `name`, `remove`, `list`, `held`.
- `run_watch.ps1` reads new payment emails and applies them. Nothing schedules it by default; the command that does is at the top of the file.
- `private/sponsors/` (ignored by git) holds the ledger of payments with payer names, amounts and notes, the emails as read, and the run logs. None of it is published.

## Rules the script applies

- Only a note with the `babble:` tag is read. A note without it is held, even if it is a single word in the game's list, because the account also receives ordinary payments.
- Every word named must be in `docs/data/words.txt`, and the payment must cover the price for each word. Otherwise the payment is held; `sponsor.py held` lists held payments with the reason.
- A shown name keeps letters, digits, spaces and `. ' & -`, up to 24 characters. A name that looks like a link is left off. The watcher can also hold a name it judges unfit; the flag goes up without it.
- A word that already has a sponsor keeps it. A later sponsor of the same word is listed beside the first.
- A transaction is handled once.

## By hand

    python tools\sponsors\sponsor.py add quixotic --name "Sam from Ohio"
    python tools\sponsors\sponsor.py add vow --by marriage-contract
    python tools\sponsors\sponsor.py name quixotic ""
    python tools\sponsors\sponsor.py remove quixotic

Then commit `docs/data/sponsors.json` and push.

## Checks

    python tools\test_sponsors.py

The email layout in the checks is Venmo's 2026 layout for a payment sent, turned around. No email for a payment received was available when this was written, so the first real one is the test of the reader: if its layout differs, the payment is held with the reason "the note could not be found in the email" and nothing is guessed.
