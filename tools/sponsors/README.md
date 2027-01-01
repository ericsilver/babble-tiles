# Sponsored words

A visitor pays on Venmo with a note such as `babble: QUIXOTIC - Sam from Ohio`. The word then carries a small flag on the site, with the name if one was given. One word costs the `price`; the `packs` cover many words for less (25 for $10, 1,000 for $100).

- `docs/data/sponsors.json` is what the site reads: the prices, the Venmo username, named sponsors with a link, the letter costs that rank words, and each sponsored word. An empty `venmo` turns payment off: flags already planted still show, and the sponsors page still previews what a list of words would cover.
- `docs/sponsors.js` draws the flag, previews the words a note covers, builds the payment link and renders `sponsors.html`.
- `sponsor.py` turns payments into flags. `python tools\sponsors\sponsor.py --help` lists the commands: `ingest`, `pay`, `add`, `name`, `remove`, `list`, `held`, `costs`.

## To open payment

Set `venmo` in `docs/data/sponsors.json` to the Venmo username that should be paid, commit and push. Venmo's terms allow payments for something in return on a business profile, or on a personal profile when the payer tags the payment as a purchase; a payment link cannot set that tag.
- `run_watch.ps1` reads new payment emails and applies them. Nothing schedules it by default; the command that does is at the top of the file.
- `private/sponsors/` (ignored by git) holds the ledger of payments with payer names, amounts and notes, the emails as read, and the run logs. None of it is published.

## Rules the script applies

- Only a note with the `babble:` tag is read. A note without it is held, even if it is a single word in the game's list, because the account also receives ordinary payments.
- The amount says how many words a payment covers: the largest packs are counted first, then single words. $12 covers 27 words.
- Every word written out must be in `docs/data/words.txt`, and there may not be more of them than the payment covers. Otherwise the payment is held; `sponsor.py held` lists held payments with the reason.
- An item with a star is a pattern (`SEA*`, `*ING`, `*OO*`, or `*` alone for any word). After the written-out words, each pattern adds words that have no sponsor yet until the payment is used up, the ones most racks can spell first: lowest letter cost, then A to Z. `sponsor.py costs` writes the letter costs from the game's tile bag.
- Words paid for and not named are not planted. The ledger entry records how many (`unused`).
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
