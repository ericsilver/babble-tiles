# Rebuilds build/extract and build/check from an installed copy of Towers of Babble by running the
# game's own level, curse, rule, quest, draw, relic, upgrade, hint, mastery and semantic-bonus code offline. The game folder is only read. Windows only: it uses
# the C# compiler that ships with the .NET Framework. Run from the repository root after a game update:
#
#   powershell -ExecutionPolicy Bypass -File tools\extract\extract.ps1 [-Game "<...>\Towers of Babble"]
#   python tools\build_data.py --extract build\extract
#   node tools\test_engine.js
#   node tools\test_sim.js
param([string]$Game = '', [switch]$SkipLink)      # -SkipLink leaves the companion program alone (it cannot be rebuilt while it runs)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $Game) {
  foreach ($lib in "${env:ProgramFiles(x86)}\Steam", 'D:\SteamLibrary', 'E:\SteamLibrary') {
    $p = Join-Path $lib 'steamapps\common\Towers of Babble'
    if (Test-Path $p) { $Game = $p; break }
  }
}
if (-not $Game -or -not (Test-Path $Game)) { throw 'Game folder not found; pass -Game' }
$data = Join-Path $Game 'TowersOfBabble_Data'
$sa = Join-Path $data 'StreamingAssets'
$managed = Join-Path $root 'build\managed'
$ext = Join-Path $root 'build\extract'
$chk = Join-Path $root 'build\check'
New-Item -ItemType Directory -Force $managed, $ext, $chk | Out-Null
Copy-Item "$data\Managed\*.dll" $managed -Force
# Windows' own .NET supplies these; the game's copies only load inside Unity. netstandard.dll stays.
Get-ChildItem $managed -Filter *.dll | Where-Object { $_.Name -match '^(mscorlib|System.*|Microsoft.*|Mono.*)\.dll$' } | Remove-Item
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
foreach ($n in 'ExtractLevels', 'CurseDump', 'RuleCheck', 'QuestDump', 'SimDump', 'ILDump', 'RawIL') {
  & $csc /nologo /optimize+ /platform:x64 "/out:$managed\$n.exe" (Join-Path $PSScriptRoot "$n.cs")
  if ($LASTEXITCODE) { throw "Compile failed: $n" }
}
& "$managed\ExtractLevels.exe" $managed $sa $ext; if ($LASTEXITCODE) { throw 'ExtractLevels failed' }
& "$managed\CurseDump.exe" $managed $sa $ext; if ($LASTEXITCODE) { throw 'CurseDump failed' }
python (Join-Path $root 'tools\make_check_lists.py') --game $Game --levels (Join-Path $ext 'levels.tsv') --out $chk
if ($LASTEXITCODE) { throw 'make_check_lists failed' }
& "$managed\RuleCheck.exe" $managed (Join-Path $chk 'levels.txt') (Join-Path $chk 'words.txt') $chk; if ($LASTEXITCODE) { throw 'RuleCheck failed' }
& "$managed\QuestDump.exe" $managed $sa (Join-Path $chk 'allwords.txt') $ext $chk; if ($LASTEXITCODE) { throw 'QuestDump failed' }
# Draw, relic, upgrade, hint and mastery vectors for tools\test_sim.js, and semantic-bonus shares for tools\test_semantic.js; also writes docs\data\sim.json and mastery.txt
& "$managed\SimDump.exe" $managed $data $root; if ($LASTEXITCODE) { throw 'SimDump failed' }
# The companion program for the page's Game tab, where its source is present (it is kept out of the public repository)
$link = Join-Path $root 'tools\link\BabbleLink.cs'
if ((Test-Path $link) -and -not $SkipLink) {
  New-Item -ItemType Directory -Force (Join-Path $root 'build\link') | Out-Null
  & $csc /nologo /optimize+ /platform:x64 "/out:$root\build\link\BabbleLink.exe" $link
  if ($LASTEXITCODE) { throw 'Compile failed: BabbleLink' }
}
Get-ChildItem $ext, $chk | Select-Object Name, Length | Format-Table -AutoSize
