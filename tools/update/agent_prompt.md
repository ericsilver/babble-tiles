# Bring the site up to a new build of Towers of Babble

You are running unattended in the repository of Babbletiles, a fan site for the game Towers of Babble. Steam installed a new build of the game. A script rebuilt the site's data from the game's files and ran the checks, and some of them failed. The details of this run are at the end of this prompt.

## What to do

1. Read the log named under "This run" to see which step or check failed and how.
2. Read `README.md` (the sections on data and on rebuilding) and the developer's posts at the end of this prompt to learn what changed in the game.
3. Find the cause. The checks compare the site's code (`docs/engine.js`, `docs/sim.js`, `docs/reader.js`, `docs/semantic.js`) with output the game's own code produced offline (`build/check/`, `build/extract/`); the semantic-bonus check compares it with the data the site's own build step wrote (`docs/data/sem-*`). A failure usually means a rule, a formula or a table in the game changed. `tools/extract/ILDump.cs` and the files in `build/il/` show the game's code if they are present.
4. Change the site's code or its build tools so that it follows the game again. Rerun the failing check until it passes, then run all of them:
   `node tools/test_engine.js`, `node tools/test_sim.js`, `node tools/test_reader.js`, `node tools/test_semantic.js`, `python tools/test_sponsors.py`.
5. Where a page check in `tools/test_ui.js` fails only because a number followed the data (a count of words, a sample word), update the expected text and say which ones in your report. Do not change a check to hide a behaviour that is wrong.
6. Commit your changes on the current branch with a message that says what changed in the game and what you changed.
7. Write `private/update/agent-report.md`: what changed in the game, what you changed, which checks pass now, and anything you could not settle.

## Limits

- Work only inside this repository. Do not read or write anything in the game's folder or its save folder, and do not start the game.
- Stay on the current branch. Do not switch branches, merge, push, or change `main`.
- Do not edit `docs/data/sponsors.json` or anything under `private/` except `private/update/agent-report.md`.
- If the cause is unclear, or the fix would mean guessing at a rule, stop and write what you found in the report.
