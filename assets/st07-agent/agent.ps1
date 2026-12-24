# PIU ST.07 test log agent (Windows PowerShell 5.1)
# Reads the daily CSV logs of the tester (name contains yyyyMMdd) READ-ONLY and sends new lines to the PIU Line web database.
# It never changes, moves or deletes a log file. Started every minute by the Windows task "PIU ST07 Test Log".
# config.json : url, key, folder   state.json : what was sent already   agent.log : last events   lastrun.txt : last start
# Every 10 minutes, and when something goes wrong, it also reports the names of the newest files in the log folder and the end of
# agent.log, so a problem can be found without going to the PC.
param([switch]$ShowResult)
$ErrorActionPreference = 'Stop'
$version = '3'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$stateFile = Join-Path $dir 'state.json'
$logFile = Join-Path $dir 'agent.log'
$maxLines = 2000          # lines per request
$reportMinutes = 10       # tell the web "this PC is on" at least this often
$inv = [Globalization.CultureInfo]::InvariantCulture
$dated = '(?<!\d)2[05]\d\d[-_.]?[01]\d[-_.]?[0-3]\d(?!\d)'

function Write-Log([string]$text) {
  $old = @()
  if (Test-Path -LiteralPath $logFile) { $old = @([IO.File]::ReadAllLines($logFile) | Select-Object -Last 400) }
  [IO.File]::WriteAllLines($logFile, [string[]]($old + ((Get-Date).ToString('yyyy-MM-dd HH:mm:ss', $inv) + '  ' + $text)))
}
function Save-State {
  $tmp = $stateFile + '.tmp'
  [IO.File]::WriteAllText($tmp, (@{ lastReport = $script:lastReport; lastError = $script:lastError; parser = $script:parser; files = $script:sent } | ConvertTo-Json -Depth 4))
  Move-Item -LiteralPath $tmp -Destination $stateFile -Force
}
# Shared read: the tester program can keep writing while we read. The size comes from the open file, because the size
# in the folder list can stay old while another program keeps the file open.
function Open-Log([string]$path) {
  return New-Object IO.FileStream($path, [IO.FileMode]::Open, [IO.FileAccess]::Read, ([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
}
function Send-Data([hashtable]$data) {
  $data.action = 'testlog'; $data.key = $cfg.key; $data.pc = [Environment]::MachineName
  $body = $data | ConvertTo-Json -Depth 4 -Compress
  $r = Invoke-RestMethod -Uri $cfg.url -Method Post -ContentType 'text/plain;charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 120
  if (-not $r.ok) { $why = [string]$r.error; if (-not $why) { $why = 'unexpected answer from the server' }; throw $why }
  # The web says which version of its log reader answered. When it was improved, all files are sent once more (the web keeps each run once).
  $now = [string]$r.parser; if (-not $now) { $now = 'none' }
  if ($script:parser -and $script:parser -ne $now) { $script:again = $true }
  $script:parser = $now
  return $r
}

$added = 0; $failed = ''; $files = @(); $cfg = $null
$script:sent = @{}; $script:lastReport = [long]0; $script:lastError = ''; $script:parser = ''; $script:again = $false
try {
  [IO.File]::WriteAllText((Join-Path $dir 'lastrun.txt'), [DateTime]::UtcNow.Ticks.ToString($inv))
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $cfg = [IO.File]::ReadAllText((Join-Path $dir 'config.json')) | ConvertFrom-Json
  if (Test-Path -LiteralPath $stateFile) {
    try {
      $s = [IO.File]::ReadAllText($stateFile) | ConvertFrom-Json
      if ($s.lastReport) { $script:lastReport = [long]$s.lastReport }
      $script:lastError = [string]$s.lastError
      $script:parser = [string]$s.parser
      foreach ($p in $s.files.PSObject.Properties) { $script:sent[$p.Name] = @{ size = [long]$p.Value.size; line = [int]$p.Value.line } }
    } catch { Write-Log 'state.json is damaged: sending all files again (the web ignores runs it already has)' }
  }
  if (-not (Test-Path -LiteralPath $cfg.folder)) { throw ('Log folder not found: ' + $cfg.folder) }
  $root = (Get-Item -LiteralPath $cfg.folder).FullName.TrimEnd('\', '/')
  # daily files, also in sub-folders
  $files = @(Get-ChildItem -LiteralPath $root -Recurse -ErrorAction SilentlyContinue | Where-Object { -not $_.PSIsContainer -and $_.Extension -eq '.csv' -and $_.Name -match $dated } | Sort-Object Name)
  $recent = @($files | Select-Object -Last 5) + @($files | Sort-Object LastWriteTimeUtc | Select-Object -Last 5) | ForEach-Object { $_.FullName }
  foreach ($f in $files) {
    $name = $f.FullName.Substring($root.Length + 1).Replace('\', '/'); $known = $script:sent[$name]
    if ($known -and $known.size -eq $f.Length -and $recent -notcontains $f.FullName) { continue }
    try {
      $fs = Open-Log $f.FullName
      try {
        $size = $fs.Length
        if ($known -and $known.size -eq $size) { continue }
        $text = (New-Object IO.StreamReader($fs, (New-Object Text.UTF8Encoding($false)), $true)).ReadToEnd()
      } finally { $fs.Dispose() }
      $lines = [string[]]($text -split "`r?`n")
      # Send again from the first line of the last run we sent: that run may not have been finished.
      $from = 1
      if ($known -and $size -ge $known.size -and $known.line -le $lines.Length) { $from = $known.line }
      # All lines of one run have the same time in the first column: a run starts where that time changes.
      $last = ''
      $starts = @(for ($i = $from - 1; $i -lt $lines.Length; $i++) { $at = ($lines[$i] -split ',')[0]; if ($at.Trim() -and $at -ne $last) { $last = $at; $i + 1 } })
      $newRuns = 0
      while ($from -le $lines.Length) {
        $to = $lines.Length
        if ($to - $from + 1 -gt $maxLines) {
          $cut = @($starts | Where-Object { $_ -gt $from -and $_ -le $from + $maxLines })
          if ($cut.Length) { $to = $cut[-1] - 1 }
        }
        $r = Send-Data @{ file = $name; start = $from; lines = [string[]]$lines[($from - 1)..($to - 1)] }
        $newRuns += [int]$r.added
        if ([int]$r.skipped) { Write-Log ($name + ': ' + $r.skipped + ' line(s) not understood, header: ' + $lines[0] + ' | first: ' + $r.sample) }
        $from = $to + 1
      }
      $lastStart = 1
      if ($starts.Length) { $lastStart = $starts[-1] } elseif ($known -and $size -ge $known.size) { $lastStart = $known.line }
      $script:sent[$name] = @{ size = $size; line = $lastStart }
      Save-State
      $added += $newRuns
      Write-Log ($name + ': ' + $newRuns + ' new test(s) sent')
    } catch { $failed = $name + ': ' + $_.Exception.Message; Write-Log ('ERROR ' + $failed) }
  }
} catch { $failed = $_.Exception.Message; try { Write-Log ('ERROR ' + $failed) } catch { } }

# report
if ($cfg -and ($ShowResult -or $failed -ne $script:lastError -or ([DateTime]::UtcNow.Ticks - $script:lastReport) -gt [TimeSpan]::FromMinutes($reportMinutes).Ticks)) {
  try {
    $list = @()
    if (Test-Path -LiteralPath $cfg.folder) {
      $list = @(Get-ChildItem -LiteralPath $cfg.folder -Recurse -ErrorAction SilentlyContinue | Where-Object { -not $_.PSIsContainer } | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 30 |
        ForEach-Object { $_.LastWriteTime.ToString('yyyy-MM-dd HH:mm', $inv) + '  ' + $_.Length + '  ' + $_.FullName.Substring((Get-Item -LiteralPath $cfg.folder).FullName.TrimEnd('\', '/').Length + 1) })
    }
    $newest = ''; if ($files.Length) { $newest = @($files | Sort-Object LastWriteTimeUtc)[-1].Name }
    $by = 'task'; if ($ShowResult) { $by = 'setup' }
    $log = ''; if (Test-Path -LiteralPath $logFile) { $log = (@([IO.File]::ReadAllLines($logFile) | Select-Object -Last 25) -join "`n") }
    [void](Send-Data @{ file = ''; start = 1; lines = [string[]]@(); report = @{ version = $version; startedBy = $by; folder = [string]$cfg.folder; newest = $newest; error = $failed; files = ($list -join "`n"); log = $log } })
    $script:lastReport = [DateTime]::UtcNow.Ticks; $script:lastError = $failed
    Save-State
  } catch { if (-not $failed) { $failed = $_.Exception.Message }; try { Write-Log ('ERROR report: ' + $_.Exception.Message) } catch { } }
}
if ($script:again) {
  $script:sent = @{}
  try { Save-State; Write-Log 'The web can read more now: sending all files again' } catch { }
}
if ($ShowResult) { return @{ added = $added; error = $failed; files = $files.Length } }
