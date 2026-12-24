# PIU ST.07 test log agent: setup. No administrator rights needed.
# Copies the agent to %LOCALAPPDATA%\PIU_ST07, finds the log folder, sends the existing logs once and adds a Windows task that runs every minute.
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$title = 'PIU ST.07'
$task = 'PIU ST07 Test Log'
$dest = Join-Path $env:LOCALAPPDATA 'PIU_ST07'
$src = Split-Path -Parent $MyInvocation.MyCommand.Path
function Show-Box([string]$text, [string]$buttons = 'OK', [string]$icon = 'Information') { return [string][Windows.Forms.MessageBox]::Show($text, $title, $buttons, $icon) }
function Test-LogFolder([string]$path) {
  if (-not $path -or -not (Test-Path -LiteralPath $path)) { return $null }
  return @(Get-ChildItem -LiteralPath $path -ErrorAction SilentlyContinue | Where-Object { -not $_.PSIsContainer -and $_.Name -match '^\d{8}\.csv$' } | Sort-Object Name)[-1]
}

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
    if (Test-LogFolder $folder) { break }
  }
  while ($true) {
    $last = Test-LogFolder $folder
    if ($last) {
      $a = Show-Box ("พบโฟลเดอร์ Log ของเครื่องเทส`n`n" + $folder + "`nไฟล์ล่าสุด: " + $last.Name + "`n`nใช้โฟลเดอร์นี้ใช่ไหม") 'YesNoCancel' 'Question'
      if ($a -eq 'Yes') { break }
      if ($a -ne 'No') { exit }
    }
    $pick = New-Object Windows.Forms.FolderBrowserDialog
    $pick.Description = 'เลือกโฟลเดอร์ที่เก็บไฟล์ Log ของเครื่องเทส (เช่น 20261210.csv)'
    $pick.ShowNewFolderButton = $false
    if ($pick.ShowDialog() -ne 'OK') { exit }
    $folder = $pick.SelectedPath
    if (-not (Test-LogFolder $folder)) { [void](Show-Box "โฟลเดอร์นี้ไม่มีไฟล์ Log แบบ 20261210.csv`nกรุณาเลือกใหม่" 'OK' 'Warning') }
  }

  # 2. copy the program
  [void](New-Item -ItemType Directory -Path $dest -Force)
  foreach ($n in 'agent.ps1', 'run.vbs', 'install.ps1', 'UNINSTALL.cmd', 'README.txt') { Copy-Item -LiteralPath (Join-Path $src $n) -Destination $dest -Force }
  Remove-Item -LiteralPath (Join-Path $dest 'setup.ps1') -Force -ErrorAction SilentlyContinue # name used by the first version
  $cfg = [IO.File]::ReadAllText((Join-Path $src 'config.json')) | ConvertFrom-Json
  $cfg.folder = $folder
  [IO.File]::WriteAllText((Join-Path $dest 'config.json'), ($cfg | ConvertTo-Json))

  # 3. first send, so a problem shows now and not later
  Write-Host 'Sending the existing logs, please wait...'
  $r = & (Join-Path $dest 'agent.ps1') -ShowResult

  # 4. every minute, hidden, only while this user is signed in
  $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('//B //Nologo "' + (Join-Path $dest 'run.vbs') + '"')
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
  $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
  [void](Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $set -Force)

  if ($r.error) { [void](Show-Box ("ติดตั้งแล้ว แต่ยังส่งข้อมูลไม่ได้`n`n" + $r.error + "`n`nโปรแกรมจะลองส่งใหม่เองทุก 1 นาที ถ่ายรูปหน้าจอนี้ไว้แจ้งผู้ดูแล") 'OK' 'Warning') }
  else { [void](Show-Box ("ติดตั้งเสร็จแล้ว`n`nส่งผลเทสเข้าเว็บ " + $r.added + " ครั้ง จาก " + $r.files + " ไฟล์`nต่อไปผลเทสใหม่จะเข้าเว็บเองทุก 1 นาที")) }
} catch { [void](Show-Box ("ติดตั้งไม่สำเร็จ`n`n" + $_.Exception.Message) 'OK' 'Error') }
