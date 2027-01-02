# Babbletiles

**https://babbletiles.com**

Unofficial word finder, loadout planner and metaword finder for Towers of Babble (Everybody House Games, Steam app 4984400). A static site: no server code, no accounts, no build step for the pages themselves.

The site follows the approach of [Mootzfeldt's Towers of Babble Word Finder](https://sittch.github.io/TowersOfBabbleWordFinder/) ([source](https://github.com/Mootzfeldt/TowersOfBabbleWordFinder), MIT): read the game's own files and run the game's own level code offline, so the words, stats and rules shown are the game's. That finder came first. Sources are listed under [Credits and sources](#credits-and-sources).

- `docs/` is the site. `index.html` holds the three modes (Rack Finder, Loadout Planner and Metaword Finder); the section Screen widths below says how it lays itself out, `rules.html` is the rules reference, `about.html` covers data sources, limits and privacy, `cheat.html` gives the developer's view of word finders, `feedback.html` says how to report a mistake, and `sponsors.html` lists sponsored words.
- `docs/engine.js` is the search, rule and quest code, and the solver behind Use Every Tile. `docs/app.js` is the interface.
- `docs/semantic.js` works out the game's Semantic Bonus: which modifiers give a building up to +50% damage or harvest because their words fit. It ranks the game's word vectors the way the game's code does (`SemanticBuffs`). Its data is fetched when a building is first named: `docs/data/sem-mods.bin` (the 9,994 modifiers the game ranks, with their vectors), `sem-pairs.txt` (the game's named pairs) and 128 bytes of `sem-hosts.bin` for each building, asked for as a byte range of that 15 MB file.
- `docs/reader.js` reads the rack and the level name from a shared game window or a screenshot, in the browser. `docs/reader-data.js` holds its letter shapes. Both load only when the reader is first used.
- `docs/sim.js` is the game's draw, relic, letter-upgrade, hint, quest and mastery rules, ported from its code: a level's quests from its name, a Void level's starting letters and relic order, and the attempt's seed found from the starting letters. It loads on first need, with `docs/data/sim.json`.
- `docs/data/` is built from an installed copy of the game: `words.txt` (195,281 words with the stats the game shows), `levels.txt` (118,428 levels with faction, terrain and mods), `meta.json` (tables, counts and the quest list), `sim.json` (relics, prices, upgrade table), `mastery.txt` (the three mastery goal levels of every level word; fetched only when a visitor asks for a word's goals) and `mystery.txt` (a look-up index for the Mystery Word quest: for each word the quest can ask for, the distinct words of its definition cut to six letters; the definitions themselves are not copied). `sponsors.json` holds the sponsored words and the prices.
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
    python tools\build_mystery.py --game "<...>\Towers of Babble"
    python tools\build_semantic.py --game "<...>\Towers of Babble"
    python tools\build_pages.py
    node tools\test_engine.js
    node tools\test_sim.js
    node tools\test_reader.js
    node tools\test_semantic.js
    python tools\test_sponsors.py
    node tools\test_ui.js               (with the local server running)

`tools\update\check_game.ps1` runs these steps by itself when Steam has installed a new build; see `tools\update\README.md`.

`build_pages.py` calls Node once, to count secret classes with the engine.

Then set `dataVersion` in `docs/config.js` to the new Steam build id (it is printed in `docs/data/meta.json`) so browsers fetch the new files.

`extract.ps1` copies the game's managed DLLs to `build/managed`, compiles seven small C# programs with the compiler that ships with Windows (`ExtractLevels`, `CurseDump`, `RuleCheck`, `QuestDump`, `SimDump`, `ILDump` for reading a method's instructions: `ILDump.exe build\managed all build\il\all.txt` writes every method, and `RawIL` for types of the game's own `mscorlib`), and runs the game's own level, curse, word-rule, quest, draw, relic, upgrade, hint and mastery code offline. `SimDump` also writes `docs/data/sim.json` and `docs/data/mastery.txt`; it takes about six minutes, five of them on the mastery goals. The game folder is only read.

## Screen widths

The page gives way in this order as its window narrows.

1. **Under 1,400 px** the row of sponsored words over the list is left out. A sponsored word's card gleams instead, and shows its sponsor's line while it is pointed at or has the keyboard. Its details carry the sponsor's link.
2. **Under 1,289 px** three columns no longer fit beside both side panels, so in the Rack Finder the level's panel folds into a line of tabs over the list: Level, Level rules, Quests. (The Metaword Finder has no level panel and no filters: the letters placed decide its list, and only the order can be changed. A metaword is spelled by buildings, so the level's word rules, the quests that count words made from tiles and the Rack Finder's filters do not apply to it. The one limit it keeps is rows of 8 or more letters when the game's metaword quest is pressed.) A tab opens its panel, which hangs over the left of the list; a second press, a press elsewhere or Escape folds it. The Level tab carries the level's name once one is set.
3. **Where three columns still do not fit** (a list under 669 px wide, which is a window under about 960 px) tabs pick the one column in view: a tab for each kind, with its count. The tabs take the place of the Show chips, so no kind is switched off, and they stay at the top of the list while it scrolls. `app.js` measures the list and keeps the class `tabbed` on `body`, which the styles go by.
4. **At 900 px and under** the page is laid out as the game lays out its own screen. The tiles are a bar fixed to the bottom edge, with their buttons in one row that slides sideways. Each row of a column's filters is a button that opens a list of boxes to tick, and the semantic-bonus box is one button. A word's details are a sheet that comes up from the bottom. In the planner the bar along the bottom edge is the loadout: five slots, a field that takes a building's name, and its buttons.

On a phone the on-screen keyboard is given room by the page (`interactive-widget=resizes-content`), and where a browser lays the page out behind the keyboard instead, the bar is lifted by the keyboard's height (`visualViewport`). The second case has not been tried on a device.

## Favorites and the planner's difficulty

Every word's card has a star. Starred words are kept in the browser's own storage (`localStorage`, key `babbletiles.favorites`) and are sent nowhere. The planner lists one difficulty at a time and opens on Abyssal; beside the eight difficulties are All (every difficulty the chosen rank can play) and Favorites. In the planner a plus or minus beside the star puts the building in a loadout slot or takes it out.

A count of how many players have starred a word needs a counting service, and is off until `docs/config.js` names one in `favCounter` (the comment there gives the form). With it set, the first star a browser gives a word tells the service which word it was, the count shows beside the star, and the About page says that the service is used. Such a count can be raised by anyone and cannot be lowered. `node tools/test_favcount.js` checks this against a stand-in service on the same computer; no outside service is asked.

## What the tests check

`node tools/test_engine.js` compares the engine with answers from the game's own functions:

- tier, faction, terrain and mod text for all 118,428 levels;
- `GameController.WordRuleFail` on 284,574 word and level pairs, including the message text;
- `LevelMods.StarterWordAllowed` on the same pairs;
- `Quests.OnWordFormed` on every word in the list, for 24 quests (4,692,747 answers);
- rack matching against brute force on 40 random racks, with and without any-letter tiles;
- quest order (most wanted first), letters taken off the rack, and Use Every Tile against trying every sequence of words on 150 random racks.

`node tools/test_sim.js` compares `docs/sim.js` with the game's code: `System.Random`, the level seed, relic decks, 15,371 starting hands, tile draws (refill, reroll, +RACK, shuffle), relic offers and picks, letter-upgrade drafts, the tags of every word, hint candidates, the mastery bonus bit for bit, the mastery goals of all 118,428 level words, the quests of a level, the seed recovered from a starting hand, and what a metaword gives its row (the game's `MetaWords.MakeSource` for 8,571 words, with and without the ELOQUENT talent).

`node tools/test_semantic.js` checks the Semantic Bonus look-up. It compares the site's shares with the game's own `SemanticBuffs.Fraction`, which `SimDump` runs offline for 408 buildings (`build/check/sem_fraction.tsv`, about 148,000 shares). Where the game is installed it also works the pairings of 405 buildings out a second way, straight from the game's `resources.assets` and in the game's single-precision arithmetic. Words tied on one of the game's lists can differ, since the game orders a tie in a way that cannot be followed from outside; the check requires the second answer to lie inside the range the site gives for the tie. Where a save file on the computer holds pairs the game itself recorded, each must come out as a pair. The fetch of a building's vectors is tried against stand-in servers that send byte ranges, send the whole file, and send a part that cannot be used.

`node tools/test_ui.js` (with the local server running) drives the page in a throwaway headless Chrome (start screen, typing onto the rack, Remove These Letters and Reset the Rack, Use Every Tile, the no-words message, the Quests tab, Hint, mastery, a loaded save, a Void level's fixed draws, a level's quests, a pasted picture, the Metaword Finder, the filters in each column, a quest pressed to list only its words, the semantic-bonus box, the planner's difficulty row, favorites and loadout slots, the order in which the page gives way as its window narrows, the layout of a phone-width screen, the sponsor pages).

## The screenshot reader

`docs/reader.js` finds the row of cream tiles along the bottom of the game screen, cuts out each tile's letter, stretches it to 20 x 20 and compares it with a stored shape for every letter. It reads the orange level name at the top left the same way and accepts it only when it fits a level name letter for letter. Nothing is uploaded: the page reads pixels from a canvas.

    python tools\make_reader_cases.py        # test pictures from design/ref, as raw files for Node
    node tools\make_reader_glyphs.js         # tile letters cut from those screenshots
    python tools\make_reader_templates.py    # docs/reader-data.js
    node tools\test_reader.js

Letter shapes come from the game's own tiles where the reference pictures show the letter (20 letters), and otherwise from TeX Gyre Heros Bold, a free Helvetica clone, when a TeX installation provides it (Arial Bold if not). Only the 20 x 20 shapes are shipped. The game deals letters only, so there is no blank tile to read.

A tile must be a cream square on the bar's gray with one dark letter in it. Sandy maps are cream too, and the map's grid cuts them into squares, so colour alone is not enough. Frames of a shared window are read at full size.

`design/ref` holds the store screenshots these steps read, and `design/ref/live` three pictures of a running game (two of its window, one as Chrome delivers a shared window). They show the publisher's game: keep them out of a public repository.

`test_reader.js` reports four things: the shipped shapes on the store screenshots and the live pictures at several sizes and qualities (70 pictures); the same pictures read with shapes that never saw them; made-up racks holding every letter in six fonts; and the rack's own look. The game's rack is 17 slots to a row in two rows. It tints the tile of an upgraded letter, and it dims every tile while the pointer is over a building on the map or a menu is open; a dimmed rack is read from its own colour and gives no tints. The pictures for that last part are frames of a running game listed in `design/ref/live/more.tsv`, which stay out of the repository, so the part is skipped where they are missing.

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

## Credits and sources

- **Approach:** [Mootzfeldt's Towers of Babble Word Finder](https://github.com/Mootzfeldt/TowersOfBabbleWordFinder) (MIT), hosted at https://sittch.github.io/TowersOfBabbleWordFinder/. Reading the game's files and running its level code offline follows that project. It also covers relics and semantic bonuses in a word's stats, which this site does not.
- **Stat formulas:** the Steam guide [Stats and technical info](https://steamcommunity.com/sharedfiles/filedetails/?id=3846138119) by BadPiggy1024.
- **Game data:** read from an installed copy of Towers of Babble by the tools in `tools/extract/`. Towers of Babble, its word list and its data belong to Everybody House Games. The developer regards word finders as cheating and has said the team will not enforce against them ([Steam discussion, December 9, 2026](https://steamcommunity.com/app/4984400/discussions/0/564801048991120255/)); see `docs/cheat.html`.
- **Code:** written with Claude (Anthropic's AI model), directed by the repository's owner.

The repository was named `babble-rack` until January 2027; GitHub forwards the old address.
