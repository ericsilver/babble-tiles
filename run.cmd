@echo off
rem Serves the site on this computer and opens it. Close this window to stop.
rem Where the companion program has been built (build\link), the page also follows the running game.
cd /d "%~dp0"
if exist build\link\BabbleLink.exe (
  start "" http://127.0.0.1:8766/
  build\link\BabbleLink.exe --port 8766 --docs docs
) else (
  start "" http://127.0.0.1:8765/
  python -m http.server 8765 --bind 127.0.0.1 --directory docs
)
