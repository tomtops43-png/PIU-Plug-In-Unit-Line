# PIU ST.07 test log agent: setup. No administrator rights needed.
# Copies the agent to %LOCALAPPDATA%\PIU_ST07, finds the log folder, sends the existing logs once, adds a Windows task that runs
# every minute, and then waits to see that Windows really starts it.
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$title = 'PIU ST.07'
$task = 'PIU ST07 Test Log'
$dest = Join-Path $env:LOCALAPPDATA 'PIU_ST07'
$mark = Join-Path $dest 'lastrun.txt'   # the agent writes it at every start
$src = Split-Path -Parent $MyInvocation.MyCommand.Path
$inv = [Globalization.CultureInfo]::InvariantCulture
$dated = '(?<!\d)2[05]\d\d[-_.]?[01]\d[-_.]?[0-3]\d(?!\d)'
function Show-Box([string]$text, [string]$buttons = 'OK', [string]$icon = 'Information') { return [string][Windows.Forms.MessageBox]::Show($text, $title, $buttons, $icon) }
# newest daily log (*.csv with a date in the name) in this folder and its sub-folders
function Find-Newest([string]$path) {
  if (-not $path -or -not (Test-Path -LiteralPath $path)) { return $null }
  return @(Get-ChildItem -LiteralPath $path -Recurse -Depth 4 -ErrorAction SilentlyContinue | Where-Object { -not $_.PSIsContainer -and $_.Extension -eq '.csv' -and $_.Name -match $dated } | Sort-Object LastWriteTime)[-1]
}
function Wait-Agent([int]$seconds) {
  for ($i = 0; $i -lt $seconds * 2; $i++) { Start-Sleep -Milliseconds 500; if (Test-Path -LiteralPath $mark) { return $true } }
  return $false
}
function Clear-Mark { Remove-Item -LiteralPath $mark -Force -ErrorAction SilentlyContinue }

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
  [void](Show-Box 'ถอนการติดตั้งแล้ว ไฟล์ Log ของเครื่องเทสยังอยู่ครบ')
  exit
}

try {
  # 1. log folder: the DailyReports shortcut (or folder) on the desktop, else ask
  $folder = ''
  $shell = New-Object -ComObject WScript.Shell
  foreach ($desk in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'))) {
    if (-not $desk) { continue }
    $lnk = Join-Path $desk 'DailyReports.lnk'
    if (Test-Path -LiteralPath $lnk) { $folder = $shell.CreateShortcut($lnk).TargetPath }
    elseif (Test-Path -LiteralPath (Join-Path $desk 'DailyReports')) { $folder = Join-Path $desk 'DailyReports' }
    if ($folder) { break }
  }
  $last = Find-Newest $folder
  # A newer tester program may write to another folder: look at the folders next to this one for a newer log
  if ($folder) {
    $up = Split-Path -Parent $folder
    if ($up -and (Split-Path -Parent $up) -and $up -ne $env:USERPROFILE -and $desk -ne $up) {
      $near = Find-Newest $up
      if ($near -and (-not $last -or $near.LastWriteTime -gt $last.LastWriteTime.AddHours(12))) {
        $folder = $up
        $parts = @($near.FullName.Substring($up.TrimEnd('\').Length + 1).Split('\'))
        if ($parts.Length -gt 1) { $folder = Join-Path $up $parts[0] }
        $last = $near
      }
    }
  }
  while ($true) {
    if ($last) {
      $old = ''
      if ($last.LastWriteTime -lt (Get-Date).AddDays(-3)) { $old = "`n`nระวัง: ไฟล์ล่าสุดเก่าหลายวันแล้ว ถ้าเพิ่งเทสไป แปลว่าโปรแกรมเทสเก็บ Log ที่โฟลเดอร์อื่น ให้กด No แล้วเลือกโฟลเดอร์ที่มีไฟล์ของวันนี้" }
      $a = Show-Box ("พบโฟลเดอร์ Log ของเครื่องเทส`n`n" + $folder + "`nไฟล์ล่าสุด: " + $last.Name + "  (" + $last.LastWriteTime.ToString('dd/MM/yyyy HH:mm', $inv) + ")" + $old + "`n`nใช้โฟลเดอร์นี้ใช่ไหม") 'YesNoCancel' 'Question'
      if ($a -eq 'Yes') { break }
      if ($a -ne 'No') { exit }
    }
    $pick = New-Object Windows.Forms.FolderBrowserDialog
    $pick.Description = 'เลือกโฟลเดอร์ที่เก็บไฟล์ Log ของเครื่องเทส (มีไฟล์ของวันนี้ เช่น 20261224.csv)'
    $pick.ShowNewFolderButton = $false
    if ($pick.ShowDialog() -ne 'OK') { exit }
    $folder = $pick.SelectedPath
    $last = Find-Newest $folder
    if (-not $last) { [void](Show-Box "โฟลเดอร์นี้ไม่มีไฟล์ Log แบบ 20261224.csv`nกรุณาเลือกใหม่" 'OK' 'Warning') }
  }

  # 2. copy the program (an older version must not run in between)
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  [void](New-Item -ItemType Directory -Path $dest -Force)
  foreach ($n in 'agent.ps1', 'run.vbs', 'install.ps1', 'UNINSTALL.cmd', 'README.txt') { Copy-Item -LiteralPath (Join-Path $src $n) -Destination $dest -Force }
  # setup.ps1 = name used by the first version. Without state.json every file is sent once more; the web ignores runs it already has.
  foreach ($n in 'setup.ps1', 'state.json') { Remove-Item -LiteralPath (Join-Path $dest $n) -Force -ErrorAction SilentlyContinue }
  $cfg = [IO.File]::ReadAllText((Join-Path $src 'config.json')) | ConvertFrom-Json
  $cfg.folder = $folder
  [IO.File]::WriteAllText((Join-Path $dest 'config.json'), ($cfg | ConvertTo-Json))

  # 3. first send, so a problem shows now and not later
  Write-Host 'Sending the existing logs, please wait...'
  $r = & (Join-Path $dest 'agent.ps1') -ShowResult

  # 4. every minute, hidden, only while this user is signed in. Try until one way really starts the agent.
  Write-Host 'Checking the automatic start, this takes 1-2 minutes...'
  $ps = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + (Join-Path $dest 'agent.ps1') + '"'
  $ways = @(
    @{ exe = 'wscript.exe'; arg = '//B //Nologo "' + (Join-Path $dest 'run.vbs') + '"' },   # no window at all
    @{ exe = 'conhost.exe'; arg = '--headless powershell.exe ' + $ps },                     # PCs where VBScript is switched off
    @{ exe = 'powershell.exe'; arg = '-WindowStyle Hidden ' + $ps }                         # last choice: a window may blink
  )
  $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
  $auto = $false
  foreach ($w in $ways) {
    $action = New-ScheduledTaskAction -Execute $w.exe -Argument $w.arg
    $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
    [void](Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $set -Force)
    Clear-Mark
    Start-ScheduledTask -TaskName $task
    if (-not (Wait-Agent 20)) { Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue; continue }
    # it runs when asked to; now wait for Windows to start it by itself
    Start-Sleep -Seconds 3
    Clear-Mark
    $auto = Wait-Agent 130
    break
  }
  if (-not $auto) {
    $info = Get-ScheduledTaskInfo -TaskName $task
    [void](Show-Box ("Windows ไม่เริ่มโปรแกรมเองทุก 1 นาที`n`nLastTaskResult: " + $info.LastTaskResult + "`nLastRunTime: " + $info.LastRunTime + "`nNextRunTime: " + $info.NextRunTime + "`n`nถ่ายรูปหน้าจอนี้ไว้แจ้งผู้ดูแล") 'OK' 'Warning')
    exit
  }

  if ($r.error) { [void](Show-Box ("ติดตั้งแล้ว แต่ยังส่งข้อมูลไม่ได้`n`n" + $r.error + "`n`nโปรแกรมจะลองส่งใหม่เองทุก 1 นาที ถ่ายรูปหน้าจอนี้ไว้แจ้งผู้ดูแล") 'OK' 'Warning') }
  else { [void](Show-Box ("ติดตั้งเสร็จแล้ว`n`nส่งผลเทสใหม่เข้าเว็บ " + $r.added + " ครั้ง จาก " + $r.files + " ไฟล์`nไฟล์ล่าสุด: " + $last.Name + "`n`nตรวจแล้ว โปรแกรมเริ่มเองได้ ต่อไปผลเทสใหม่จะเข้าเว็บเองทุก 1 นาที")) }
} catch { [void](Show-Box ("ติดตั้งไม่สำเร็จ`n`n" + $_.Exception.Message) 'OK' 'Error') }
