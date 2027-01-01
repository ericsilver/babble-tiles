# Registers the game update check to run every three days at 12:30, for the signed-in user.
# If the PC was off or asleep at that time, the check runs when it is next on.
#   powershell -ExecutionPolicy Bypass -File tools\update\schedule.ps1            create or replace the task
#   powershell -ExecutionPolicy Bypass -File tools\update\schedule.ps1 -Remove    delete it
param([switch]$Remove, [int]$Days = 3, [string]$At = '12:30')
$name = 'Babbletiles game update check'
if ($Remove) { Unregister-ScheduledTask -TaskName $name -Confirm:$false; "removed '$name'"; return }
$script   = Join-Path $PSScriptRoot 'check_game.ps1'
$action   = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
$trigger  = New-ScheduledTaskTrigger -Daily -DaysInterval $Days -At $At
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Description 'Checks Steam for news about Towers of Babble and for a new installed build, and rebuilds the Babbletiles data when there is one.' -Force | Out-Null
Get-ScheduledTask -TaskName $name | Select-Object TaskName, State | Format-List
(Get-ScheduledTaskInfo -TaskName $name) | Select-Object NextRunTime | Format-List
