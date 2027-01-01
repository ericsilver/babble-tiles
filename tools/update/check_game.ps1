# Game update check. Looks for news from the developer and for a new build of Towers of Babble on this PC, and
# brings the site's data up to the new build.
#
#   1. Steam's public news feed for the game is read, and posts not seen before are saved under private\update\news.
#   2. The build Steam has installed is compared with the build the site's data was read from (docs\data\meta.json).
#   3. On a new build the data is rebuilt from the game's files, exactly as the README's "Rebuild after a game
#      update" says, and every check is run.
#        - The engine, rule, reader, semantic-bonus and sponsor checks compare the site with output from the game's own
#          code and files. If they pass, the new data is committed to main and pushed, which publishes it.
#        - If any of them fails, nothing is published. The rebuilt files go on a branch named game-<build>, and
#          Claude is started there (no push allowed) to find what changed in the game and adapt the code. Its
#          changes stay on the branch until someone reads them and merges.
#   4. A short report is written to private\update\last-report.txt, and Windows shows a notice when there is news.
#
# Steam installs a new build only while Steam is running, so a post about a patch can arrive before the build does.
#
#   -Force     rebuild and check even when the build has not changed
#   -NoPush    never commit or push; leave the rebuilt files in the working tree
#   -NoAgent   do not start Claude when checks fail
#
# To run it every three days:  powershell -ExecutionPolicy Bypass -File tools\update\schedule.ps1
# Settings that belong to one machine go in private\local.ps1 (see tools\sponsors\run_watch.ps1).
param([switch]$Force, [switch]$NoPush, [switch]$NoAgent, [string]$Game = '')
$ErrorActionPreference = 'Continue'
$env:PYTHONIOENCODING = 'utf-8'
$APP  = 4984400
$repo = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$ClaudeExe = 'claude'
$local = Join-Path $repo 'private\local.ps1'
if (Test-Path $local) { . $local }
$dir  = Join-Path $repo 'private\update'
$logs = Join-Path $dir 'logs'
$newsDir = Join-Path $dir 'news'
New-Item -ItemType Directory -Force $logs, $newsDir | Out-Null
$log    = Join-Path $logs ((Get-Date -Format 'yyyy-MM-dd_HHmm') + '.txt')
$report = Join-Path $dir 'last-report.txt'
$stateFile = Join-Path $dir 'state.json'
$lines = New-Object System.Collections.Generic.List[string]
function Say($t) { $t | Out-File -FilePath $log -Encoding utf8 -Append; Write-Host $t }
function Note($t) { $lines.Add($t); Say $t }
function Finish($code) {
    @("Babbletiles game update check, $(Get-Date -Format 'yyyy-MM-dd HH:mm')", '') + $lines + @('', "Full log: $log") | Out-File -FilePath $report -Encoding utf8
    exit $code
}
function Toast($title, $text) {
    try {
        [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
        $xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
        $t = $xml.GetElementsByTagName('text')
        [void]$t.Item(0).AppendChild($xml.CreateTextNode($title)); [void]$t.Item(1).AppendChild($xml.CreateTextNode($text))
        $app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
        [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
    } catch { Say "(no notice shown: $($_.Exception.Message))" }
}
Set-Location $repo
$state = @{ newsDate = 0; build = '' }
if (Test-Path $stateFile) { try { $j = Get-Content $stateFile -Raw | ConvertFrom-Json; $state.newsDate = [long]$j.newsDate; $state.build = [string]$j.build } catch { } }
$first = -not (Test-Path $stateFile)

# ---- 1. news from the developer
$fresh = @()
try {
    $r = Invoke-RestMethod -Uri "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=$APP&count=15&maxlength=6000&format=json" -TimeoutSec 30
    $items = @($r.appnews.newsitems | Sort-Object date)
    $fresh = @($items | Where-Object { [long]$_.date -gt $state.newsDate })
    foreach ($n in $fresh) { ($n | ConvertTo-Json -Depth 4) | Out-File (Join-Path $newsDir "$($n.gid).json") -Encoding utf8 }
    if ($items.Count) { $state.newsDate = [long]($items[-1].date) }
    if ($first) { Note "First run: $($items.Count) posts on Steam noted as already seen."; $fresh = @() }
    elseif ($fresh.Count) { Note "$($fresh.Count) new post(s) on Steam:"; foreach ($n in $fresh) { Note ("  {0}  {1}  {2}" -f ([DateTimeOffset]::FromUnixTimeSeconds([long]$n.date).ToString('yyyy-MM-dd')), $n.title, $n.url) } }
    else { Note 'No new posts on Steam.' }
} catch { Note "Steam's news feed could not be read: $($_.Exception.Message)" }

# ---- 2. the installed build against the site's
if (-not $Game) {
    foreach ($lib in "${env:ProgramFiles(x86)}\Steam", 'D:\SteamLibrary', 'E:\SteamLibrary') {
        $p = Join-Path $lib 'steamapps\common\Towers of Babble'
        if (Test-Path $p) { $Game = $p; break }
    }
}
if (-not $Game -or -not (Test-Path $Game)) { Note 'The game is not installed on this PC, so its build could not be read.'; $state | ConvertTo-Json | Out-File $stateFile -Encoding utf8; Finish 0 }
$manifest  = Join-Path (Split-Path (Split-Path $Game -Parent) -Parent) "appmanifest_$APP.acf"
$installed = ([regex]'"buildid"\s+"(\d+)"').Match((Get-Content $manifest -Raw)).Groups[1].Value
$site      = [string](Get-Content (Join-Path $repo 'docs\data\meta.json') -Raw | ConvertFrom-Json).gameBuild
Note "Installed build $installed; the site's data is from build $site."
$state.build = $installed
$state | ConvertTo-Json | Out-File $stateFile -Encoding utf8
if ($installed -eq $site -and -not $Force) {
    if ($fresh.Count) {
        Note 'The posts above may describe a build Steam has not installed here yet. Open Steam so it updates the game; the next check picks the build up.'
        Toast 'Babbletiles: news from the Towers of Babble developer' ("$($fresh.Count) new post(s); the installed build has not changed. See $report")
    }
    Finish 0
}

# ---- 3. rebuild from the game's files
$branch = (git rev-parse --abbrev-ref HEAD)
$dirty  = (git status --porcelain --untracked-files=no) -join "`n"
if ($branch -ne 'main' -or $dirty) {
    Note "STOPPED before rebuilding: the repository is on '$branch'$(if ($dirty) { ' with uncommitted changes' }). Commit or put them aside, switch to main and run this again."
    Toast 'Babbletiles: a new game build needs a rebuild' "Build $installed is installed. The rebuild did not start: see $report"
    Finish 2
}
if (-not $NoPush) { git pull -q --ff-only origin main *>&1 | Out-File -FilePath $log -Encoding utf8 -Append }
$failed = @()
function Step($name, [scriptblock]$run) {
    Say "== $name"
    & $run *>&1 | Out-File -FilePath $log -Encoding utf8 -Append
    if ($LASTEXITCODE) { $script:failed += $name; Say "   exit code $LASTEXITCODE" }
}
Step 'extract'      { powershell -NoProfile -ExecutionPolicy Bypass -File tools\extract\extract.ps1 -Game $Game -SkipLink }
if (-not $failed) { Step 'build_data'    { python tools\build_data.py --game $Game --extract build\extract } }
if (-not $failed) { Step 'build_mystery' { python tools\build_mystery.py --game $Game } }
if (-not $failed) { Step 'build_semantic' { python tools\build_semantic.py --game $Game } }
if (-not $failed) { Step 'letter costs'  { python tools\sponsors\sponsor.py costs } }
if (-not $failed) {
    $cfg = Join-Path $repo 'docs\config.js'
    $text = [IO.File]::ReadAllText($cfg)
    $new  = [regex]::Replace($text, 'dataVersion:\s*"[^"]*"', "dataVersion: `"$installed`"")
    if ($new -ne $text) { [IO.File]::WriteAllText($cfg, $new, (New-Object Text.UTF8Encoding $false)) }
    Step 'build_pages'  { python tools\build_pages.py }
}
if ($failed) { Note "The rebuild stopped at: $($failed -join ', ')." }

# ---- checks
$blocking = @()
if (-not $failed) {
    foreach ($t in @(@('engine', 'node', 'tools\test_engine.js'), @('ported rules', 'node', 'tools\test_sim.js'), @('reader', 'node', 'tools\test_reader.js'), @('semantic bonus', 'node', 'tools\test_semantic.js'), @('sponsors', 'python', 'tools\test_sponsors.py'))) {
        Say "== check: $($t[0])"
        $out = & $t[1] $t[2] 2>&1 | Out-String
        $out | Out-File -FilePath $log -Encoding utf8 -Append
        if ($LASTEXITCODE) { $blocking += $t[0]; foreach ($l in ($out -split "`n" | Where-Object { $_ -match '^FAIL' } | Select-Object -First 6)) { Note "  $($t[0]): $($l.Trim())" } }
    }
    # The page checks need the site served and a throwaway Chrome. Numbers that follow the data (how many words fit
    # a pattern, and the like) are expected to move with a new build, so only a script error blocks publishing.
    $srv = Start-Process python -ArgumentList '-m', 'http.server', '8791', '--bind', '127.0.0.1', '--directory', 'docs' -PassThru -WindowStyle Hidden
    Start-Sleep -Seconds 2
    $env:BR_URL = 'http://127.0.0.1:8791/index.html?nolink'
    Say '== check: page'
    $ui = & node tools\test_ui.js (Join-Path $dir 'chrome') 2>&1 | Out-String
    $ui | Out-File -FilePath $log -Encoding utf8 -Append
    Remove-Item Env:\BR_URL
    try { Stop-Process -Id $srv.Id -Force -ErrorAction Stop } catch { }
    $uiFail = @($ui -split "`n" | Where-Object { $_ -match '^FAIL' })
    if ($ui -match 'FAILED' -or $ui -match 'FAIL no script errors' -or $ui -notmatch 'no script errors') { $blocking += 'page (script error, or the run did not finish)' }
    elseif ($uiFail.Count) { Note "$($uiFail.Count) page check(s) expect numbers from the old build and need their expected text refreshed:"; foreach ($l in ($uiFail | Select-Object -First 8)) { Note "  $($l.Trim().Substring(0, [Math]::Min(200, $l.Trim().Length)))" } }
}

$changed = (git status --porcelain --untracked-files=no) -join "`n"
$rebuilt = [string](Get-Content (Join-Path $repo 'docs\data\meta.json') -Raw | ConvertFrom-Json).gameBuild
if (-not $failed -and -not $blocking) {
    if (-not $changed) { Note 'The rebuild changed nothing.'; Finish 0 }
    if ($NoPush) { Note "Build $rebuilt rebuilt and checked; the files are in the working tree, not committed (-NoPush)."; Finish 0 }
    git add docs
    git commit -q -m "Data from game build $rebuilt" -m "Rebuilt and checked by tools/update/check_game.ps1."
    git push -q origin main *>&1 | Out-File -FilePath $log -Encoding utf8 -Append
    if ($LASTEXITCODE) { Note "Build $rebuilt is committed on main; the push failed (see the log). Run 'git push' to publish it." }
    else { Note "Published the data from build $rebuilt ($(git rev-parse --short HEAD))." }
    Toast 'Babbletiles: updated to a new game build' "Data from build $rebuilt is live. See $report"
    Finish 0
}

# ---- something did not pass: nothing is published; the work goes on a branch
Note "NOT PUBLISHED. Failing: $((@($failed) + @($blocking)) -join ', ')."
if ($NoPush) { Note 'The rebuilt files are in the working tree (-NoPush).'; Finish 1 }
$work = "game-$installed"
git switch -q -C $work
git add -A docs
git commit -q -m "Work in progress: data from game build $installed, checks failing" -m "Left here by tools/update/check_game.ps1. Not published."
Note "The rebuilt files are on the branch '$work'."
if (-not $NoAgent) {
    Say '== Claude'
    $newsText = ($fresh | ForEach-Object { "### $($_.title) ($($_.url))`n$($_.contents)" }) -join "`n`n"
    $prompt = (Get-Content (Join-Path $PSScriptRoot 'agent_prompt.md') -Raw -Encoding UTF8) +
        "`n`n## This run`n`n- Branch: $work`n- Old build: $site. New build: $installed.`n- Failing: $((@($failed) + @($blocking)) -join ', ')`n- Log of the rebuild and the checks: $log`n`n## Posts from the developer since the last check`n`n" + $(if ($newsText) { $newsText } else { '(none)' }) + "`n"
    $tools = 'Read,Edit,Write,Glob,Grep,Bash(node tools/*),Bash(python tools/*),Bash(git status*),Bash(git diff*),Bash(git log*),Bash(git add*),Bash(git commit*)'
    $prompt | & $ClaudeExe -p --model claude-opus-5-6 --permission-mode acceptEdits --allowedTools $tools *>&1 | Out-File -FilePath $log -Encoding utf8 -Append
    Note "Claude worked on '$work'; its account is in private\update\agent-report.md. Nothing was pushed."
}
git switch -q main
Toast 'Babbletiles: a new game build needs attention' "Build $installed did not pass the checks. See $report"
Finish 1
