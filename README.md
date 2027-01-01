# Babble Rack

Unofficial word finder and loadout planner for Towers of Babble (Everybody House Games, Steam app 4984400). A static site: no server code, no accounts, no build step for the pages themselves.

- `docs/` is the site. `index.html` holds the three modes (Rack Finder, Loadout Planner and Metaword Finder), `rules.html` is the rules reference, `about.html` covers data sources, limits and privacy.
- `docs/engine.js` is the search, rule and quest code, and the solver behind Use Every Tile. `docs/app.js` is the interface.
- `docs/reader.js` reads the rack and the level name from a shared game window or a screenshot, in the browser. `docs/reader-data.js` holds its letter shapes. Both load only when the reader is first used.
- `docs/sim.js` is the game's draw, relic, letter-upgrade, hint, quest and mastery rules, ported from its code: a level's quests from its name, a Void level's starting letters and relic order, and the attempt's seed found from the starting letters. It loads on first need, with `docs/data/sim.json`.
- `docs/data/` is built from an installed copy of the game: `words.txt` (195,281 words with the stats the game shows), `levels.txt` (118,428 levels with faction, terrain and mods), `meta.json` (tables, counts and the quest list), `sim.json` (relics, prices, upgrade table) and `mastery.txt` (the three mastery goal levels of every level word; fetched only when a visitor asks for a word's goals).
- `tools/` rebuilds the data, the text pages and the logo, and tests the engine, the reader, the ported rules and the page.
- `build/` is scratch output from the extractor and is not committed.

## Run it locally

Double-click `run.cmd`, or:

    python -m http.server 8765 --bind 127.0.0.1 --directory docs

The pages fetch their data files, so they need a web server; opening `docs/index.html` from disk shows an empty finder.

## Rebuild after a game update

Windows, with the game installed through Steam, Python 3 and Node:

    powershell -ExecutionPolicy Bypass -File tools\extract\extract.ps1
    python tools\build_data.py --extract build\extract
    python tools\build_pages.py
    node tools\test_engine.js
    node tools\test_sim.js
    node tools\test_ui.js               (with the local server running)

`build_pages.py` calls Node once, to count secret classes with the engine.

Then set `dataVersion` in `docs/config.js` to the new Steam build id (it is printed in `docs/data/meta.json`) so browsers fetch the new files.

`extract.ps1` copies the game's managed DLLs to `build/managed`, compiles seven small C# programs with the compiler that ships with Windows (`ExtractLevels`, `CurseDump`, `RuleCheck`, `QuestDump`, `SimDump`, `ILDump` for reading a method's instructions: `ILDump.exe build\managed all build\il\all.txt` writes every method, and `RawIL` for types of the game's own `mscorlib`), and runs the game's own level, curse, word-rule, quest, draw, relic, upgrade, hint and mastery code offline. `SimDump` also writes `docs/data/sim.json` and `docs/data/mastery.txt`; it takes about six minutes, five of them on the mastery goals. The game folder is only read.

## What the tests check

`node tools/test_engine.js` compares the engine with answers from the game's own functions:

- tier, faction, terrain and mod text for all 118,428 levels;
- `GameController.WordRuleFail` on 284,574 word and level pairs, including the message text;
- `LevelMods.StarterWordAllowed` on the same pairs;
- `Quests.OnWordFormed` on every word in the list, for 24 quests (4,692,747 answers);
- rack matching against brute force on 40 random racks, with and without any-letter tiles;
- quest order (most wanted first), letters taken off the rack, and Use Every Tile against trying every sequence of words on 150 random racks.

`node tools/test_sim.js` compares `docs/sim.js` with the game's code: `System.Random`, the level seed, relic decks, 15,371 starting hands, tile draws (refill, reroll, +RACK, shuffle), relic offers and picks, letter-upgrade drafts, the tags of every word, hint candidates, the mastery bonus bit for bit, the mastery goals of all 118,428 level words, the quests of a level, and the seed recovered from a starting hand.

`node tools/test_ui.js` (with the local server running) drives the page in a throwaway headless Chrome (start screen, typing onto the rack, Remove These Letters and Reset the Rack, Use Every Tile, the no-words message, the Quests tab, Hint, mastery, a loaded save, a Void level's fixed draws, a level's quests, a pasted picture).

## The screenshot reader

`docs/reader.js` finds the row of cream tiles along the bottom of the game screen, cuts out each tile's letter, stretches it to 20 x 20 and compares it with a stored shape for every letter. It reads the orange level name at the top left the same way and accepts it only when it fits a level name letter for letter. Nothing is uploaded: the page reads pixels from a canvas.

    python tools\make_reader_cases.py        # test pictures from design/ref, as raw files for Node
    node tools\make_reader_glyphs.js         # tile letters cut from those screenshots
    python tools\make_reader_templates.py    # docs/reader-data.js
    node tools\test_reader.js

Letter shapes come from the game's own tiles where the reference pictures show the letter (20 letters), and otherwise from TeX Gyre Heros Bold, a free Helvetica clone, when a TeX installation provides it (Arial Bold if not). Only the 20 x 20 shapes are shipped. The game deals letters only, so there is no blank tile to read.

A tile must be a cream square on the bar's gray with one dark letter in it. Sandy maps are cream too, and the map's grid cuts them into squares, so colour alone is not enough. Frames of a shared window are read at full size.

`design/ref` holds the store screenshots these steps read, and `design/ref/live` three pictures of a running game (two of its window, one as Chrome delivers a shared window). They show the publisher's game: keep them out of a public repository.

`test_reader.js` reports three things: the shipped shapes on the store screenshots and the live pictures at several sizes and qualities (50 pictures); the same pictures read with shapes that never saw them; and made-up racks holding every letter in six fonts.

    node tools\live\chrome_app.js <profile folder>    # with the game running: Share Your Rack end to end in a separate Chrome

`tools/live` holds the pieces for that: `GrabWindow.cs` photographs the game's window, `cdp.js` drives a separate Chrome whose share dialog picks the game's window by itself, `collect.js` keeps one frame per distinct rack while someone plays.

## Numbers shown

The game adds 10 damage and 1.32 range to every tower when it loads `units.json`, and multiplies a harvester's bonus range by 1.4 (`UnitDatabase.Load`). `build_data.py` applies the same steps, so the site shows 15 damage and 5.32 range for a plain tower, as the game does.

## Hosting on GitHub Pages

The site is the `docs/` folder of this repository, deployed by GitHub Pages from the default branch. `tools/site.json` holds the address it is served at and whether search engines may list it; `tools/set_domain.py` writes that address into the pages:

    python tools\set_domain.py https://babbletiles.com --index --cname babbletiles.com

That command sets the canonical and share-image addresses, removes the `noindex` tag, writes `docs/CNAME` and regenerates the text pages and sitemap. Until a domain is set the site is served under the account's main Pages domain and is marked `noindex`.

At the registrar, the apex domain gets A records for 185.199.108.153, 185.199.109.153, 185.199.110.153 and 185.199.111.153 (and AAAA records for 2606:50c0:8000::153 to 2606:50c0:8003::153), and `www` gets a CNAME to `ericsilver.github.io`. Add the domain in the repository's Pages settings before pointing DNS at GitHub, and turn on Enforce HTTPS once the certificate has been issued. Sharing a window works only over HTTPS.

The page has a Game tab that appears only when a companion program on the same computer answers at 127.0.0.1:8766. That program is not part of this repository, and the hosted site never looks for it.

## Ads

`docs/config.js` holds the AdSense publisher id and ad unit id. With both empty the site loads no ad code.

## Logo and design concepts

`tools/make_logo.py` draws the current logo, favicon and share image from block letters defined in the script. `tools/gen_design.py` asks the Gemini image model for alternative logos and page mockups and saves them to `design/`; it needs `GEMINI_API_KEY` and a funded Gemini project.

## Credits

Towers of Babble and its data belong to Everybody House Games. Stat formulas follow the Steam guide "Stats and technical info" by BadPiggy1024. Running the game's level code offline follows the approach of Mootzfeldt's TowersOfBabbleWordFinder (MIT).
