# Game update check

`check_game.ps1` keeps the site's data in step with the game. It is written for the PC the site is built on: Windows, with Towers of Babble installed through Steam, Python 3, Node and Chrome.

## What a run does

1. Reads Steam's public news feed for the game and saves posts it has not seen before under `private\update\news\`.
2. Compares the build Steam has installed (`appmanifest_4984400.acf`) with the build the site's data was read from (`gameBuild` in `docs\data\meta.json`).
3. If the build is the same, it stops there. New posts are listed in the report, with a note that Steam may not have installed the patch yet: Steam updates a game only while Steam is running.
4. If the build is new, it rebuilds the data from the game's files (`tools\extract\extract.ps1`, `build_data.py`, `build_mystery.py`, `build_semantic.py`, `sponsor.py costs`, `build_pages.py`), sets `dataVersion` in `docs\config.js`, and runs every check.
   - The engine, ported-rule, reader, semantic-bonus and sponsor checks compare the site with output from the game's own code and files. When they pass, the rebuilt `docs\` is committed to `main` and pushed, which publishes it.
   - Page checks whose expected text holds a number that follows the data (a count of words, a sample word) do not block publishing. They are listed in the report so their expected text can be refreshed.
   - When a check fails, nothing is published. The rebuilt files are committed to a branch named `game-<build>`, and Claude is started on that branch with `agent_prompt.md`. It may read and edit files in the repository, run the tools and checks, and commit on that branch. It cannot push. Its account goes in `private\update\agent-report.md`.
5. Writes `private\update\last-report.txt`, and shows a Windows notice when there is a new post, a new build or a failure.

The rebuild runs only when the repository is on `main` with no uncommitted changes to tracked files.

## Run it

    powershell -ExecutionPolicy Bypass -File tools\update\check_game.ps1
    powershell -ExecutionPolicy Bypass -File tools\update\check_game.ps1 -Force -NoPush     rebuild and check now, publish nothing

`-NoAgent` skips the Claude step. `-Game "<folder>"` names the install when it is not in a usual Steam library.

## Schedule it

    powershell -ExecutionPolicy Bypass -File tools\update\schedule.ps1            every three days at 12:30
    powershell -ExecutionPolicy Bypass -File tools\update\schedule.ps1 -Remove

The task is named "Babbletiles game update check" and runs as the signed-in user. A run missed while the PC was off starts when it is next on.

## Limits

- The Claude step has not been exercised yet. The first newer build, 27845987 on 2027-01-01, was rebuilt and checked with `-NoPush -NoAgent` and published by hand; its one failing check was a test that counted eight difficulties where the game now has nine.
- A patch that changes the game's rules without changing what the checks cover would be published as a plain data refresh. The developer's posts saved in `private\update\news\` are the place to see what a patch changed.
- Settings for one machine (the path of the `claude` program, a Claude settings folder) go in `private\local.ps1`, which git ignores.
