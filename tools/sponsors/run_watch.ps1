# Sponsored-word watcher. Reads new Venmo "paid you" emails and plants the flags they ask for.
#   1. Claude, headless, copies new payment emails from Gmail into private\sponsors\inbox (it can do nothing else).
#   2. sponsor.py reads them: only a note tagged "babble:" that names words in the game's list plants a flag.
#   3. If docs\data\sponsors.json changed and the repository is on main, that one file is committed and pushed.
# Nothing schedules this by default. To run it every three hours (give the full path of this file):
#   schtasks /Create /TN "Babble sponsors watch" /SC HOURLY /MO 3 /TR "powershell -NoProfile -ExecutionPolicy Bypass -File <repository>\tools\sponsors\run_watch.ps1"
# To stop:  schtasks /Delete /TN "Babble sponsors watch" /F
# Settings that belong to one machine (where the claude program is, which Claude settings folder to use) go in
# private\local.ps1, which git ignores:   $ClaudeExe = '...\claude.exe';  $env:CLAUDE_CONFIG_DIR = '...'
param([switch]$NoPush)
$ErrorActionPreference = 'Continue'
$env:PYTHONIOENCODING = 'utf-8'
$repo  = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$ClaudeExe = 'claude'
$local = Join-Path $repo 'private\local.ps1'
if (Test-Path $local) { . $local }
$priv  = Join-Path $repo 'private\sponsors'
$logs  = Join-Path $priv 'logs'
New-Item -ItemType Directory -Force (Join-Path $priv 'inbox'), $logs | Out-Null
$out   = Join-Path $logs ((Get-Date -Format 'yyyy-MM-dd_HHmm') + '.run.txt')
function Say($t) { $t | Out-File -FilePath $out -Encoding utf8 -Append }
Set-Location $repo

$data   = 'docs/data/sponsors.json'
$before = (Get-FileHash $data -Algorithm SHA256).Hash
$dirty  = (git status --porcelain --untracked-files=no) -join "`n"

$seen   = (python tools\sponsors\sponsor.py seen) -join "`n"
$prompt = (Get-Content (Join-Path $PSScriptRoot 'watch_prompt.md') -Raw -Encoding UTF8) + "`n`n## Already handled`n`n" + $(if ($seen) { $seen } else { '(none yet)' }) + "`n"
$tools  = 'Read,Write,Glob,mcp__claude_ai_Gmail__search_threads,mcp__claude_ai_Gmail__get_message'
Say "== fetch $(Get-Date -Format s)"
$prompt | & $ClaudeExe -p --model claude-sonnet-5-6 --permission-mode acceptEdits --allowedTools $tools *>&1 | Out-File -FilePath $out -Encoding utf8 -Append

# The fetch step may write only under private\. If it changed the data file or any tracked file, stop here.
if ((Get-FileHash $data -Algorithm SHA256).Hash -ne $before -or ((git status --porcelain --untracked-files=no) -join "`n") -ne $dirty) {
    Say 'STOPPED: a tracked file changed during the fetch step. Nothing was applied. Look at "git status".'
    exit 2
}

Say "== apply"
python tools\sponsors\sponsor.py ingest *>&1 | Out-File -FilePath $out -Encoding utf8 -Append

if ((Get-FileHash $data -Algorithm SHA256).Hash -eq $before) { Say 'no new flags'; exit 0 }
$branch = (git rev-parse --abbrev-ref HEAD)
if ($NoPush -or $branch -ne 'main' -or $dirty) {
    Say "new flags written to $data, not published (branch $branch$(if ($dirty) { ', other changes in the tree' })$(if ($NoPush) { ', -NoPush' }))"
    exit 0
}
git add $data
git commit -q -m "Sponsored words: new flags" -m "Written by tools/sponsors/run_watch.ps1 from payment emails."
git push -q origin main *>&1 | Out-File -FilePath $out -Encoding utf8 -Append
Say "published $(git rev-parse --short HEAD)"
