# PIU ST.07 test log agent (Windows PowerShell 5.1)
# Reads the daily CSV logs of the tester (yyyyMMdd.csv) READ-ONLY and sends new lines to the PIU Line web database.
# It never changes, moves or deletes a log file. Started every minute by the Windows task "PIU ST07 Test Log".
# config.json : url, key, folder   state.json : what was sent already   agent.log : last events
param([switch]$ShowResult)
$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$stateFile = Join-Path $dir 'state.json'
$logFile = Join-Path $dir 'agent.log'
$maxLines = 2000          # lines per request
$heartbeatMinutes = 10    # tell the web "this PC is on" at least this often

function Write-Log([string]$text) {
  $old = @()
  if (Test-Path -LiteralPath $logFile) { $old = @([IO.File]::ReadAllLines($logFile) | Select-Object -Last 400) }
  [IO.File]::WriteAllLines($logFile, [string[]]($old + ((Get-Date).ToString('yyyy-MM-dd HH:mm:ss', [Globalization.CultureInfo]::InvariantCulture) + '  ' + $text)))
}
function Save-State {
  $tmp = $stateFile + '.tmp'
  [IO.File]::WriteAllText($tmp, (@{ lastContact = $script:lastContact; files = $script:sent } | ConvertTo-Json -Depth 4))
  Move-Item -LiteralPath $tmp -Destination $stateFile -Force
}
# shared read: the tester program can keep writing while we read
function Read-Lines([string]$path) {
  $fs = New-Object IO.FileStream($path, [IO.FileMode]::Open, [IO.FileAccess]::Read, ([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
  try {
    $reader = New-Object IO.StreamReader($fs, (New-Object Text.UTF8Encoding($false)), $true)
    $text = $reader.ReadToEnd()
  } finally { $fs.Dispose() }
  return ,[string[]]($text -split "`r?`n")
}
function Send-Lines([string]$file, [int]$start, [string[]]$lines) {
  $body = @{ action = 'testlog'; key = $cfg.key; pc = [Environment]::MachineName; file = $file; start = $start; lines = $lines } | ConvertTo-Json -Depth 3 -Compress
  $r = Invoke-RestMethod -Uri $cfg.url -Method Post -ContentType 'text/plain;charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 120
  if (-not $r.ok) { $why = [string]$r.error; if (-not $why) { $why = 'unexpected answer from the server' }; throw $why }
  $script:lastContact = [DateTime]::UtcNow.Ticks
  return $r
}

$added = 0; $failed = ''
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $cfg = [IO.File]::ReadAllText((Join-Path $dir 'config.json')) | ConvertFrom-Json
  $script:sent = @{}; $script:lastContact = 0
  if (Test-Path -LiteralPath $stateFile) {
    try {
      $s = [IO.File]::ReadAllText($stateFile) | ConvertFrom-Json
      $script:lastContact = [long]$s.lastContact
      foreach ($p in $s.files.PSObject.Properties) { $script:sent[$p.Name] = @{ size = [long]$p.Value.size; ticks = [long]$p.Value.ticks; line = [int]$p.Value.line } }
    } catch { Write-Log 'state.json is damaged: sending all files again (the web ignores runs it already has)' }
  }
  if (-not (Test-Path -LiteralPath $cfg.folder)) { throw ('Log folder not found: ' + $cfg.folder) }
  $files = @(Get-ChildItem -LiteralPath $cfg.folder | Where-Object { -not $_.PSIsContainer -and $_.Name -match '^\d{8}\.csv$' } | Sort-Object Name)
  foreach ($f in $files) {
    $size = $f.Length; $ticks = $f.LastWriteTimeUtc.Ticks; $known = $script:sent[$f.Name]
    if ($known -and $known.size -eq $size -and $known.ticks -eq $ticks) { continue }
    if (([DateTime]::UtcNow - $f.LastWriteTimeUtc).TotalSeconds -ge 0 -and ([DateTime]::UtcNow - $f.LastWriteTimeUtc).TotalSeconds -lt 5) { continue } # still being written: next minute
    try {
      $lines = Read-Lines $f.FullName
      # Send again from the first line of the last run we sent: that run may not have been finished.
      $from = 1
      if ($known -and $size -ge $known.size -and $known.line -le $lines.Length) { $from = $known.line }
      $starts = @(for ($i = $from - 1; $i -lt $lines.Length; $i++) { if ($lines[$i] -match '^[^,]*,[^,]*,[^,]*,[^,]*,"?1"?,') { $i + 1 } })
      $newRuns = 0
      while ($from -le $lines.Length) {
        $to = $lines.Length
        if ($to - $from + 1 -gt $maxLines) {
          $cut = @($starts | Where-Object { $_ -gt $from -and $_ -le $from + $maxLines })
          if ($cut.Length) { $to = $cut[-1] - 1 }
        }
        $r = Send-Lines $f.Name $from ([string[]]$lines[($from - 1)..($to - 1)])
        $newRuns += [int]$r.added
        if ([int]$r.skipped) { Write-Log ($f.Name + ': ' + $r.skipped + ' line(s) not understood') }
        $from = $to + 1
      }
      $lastStart = 1
      if ($starts.Length) { $lastStart = $starts[-1] }
      $script:sent[$f.Name] = @{ size = $size; ticks = $ticks; line = $lastStart }
      Save-State
      $added += $newRuns
      Write-Log ($f.Name + ': ' + $newRuns + ' new test(s) sent')
    } catch { $failed = $f.Name + ': ' + $_.Exception.Message; Write-Log ('ERROR ' + $failed) }
  }
  if (-not $failed -and ([DateTime]::UtcNow.Ticks - $script:lastContact) -gt [TimeSpan]::FromMinutes($heartbeatMinutes).Ticks) {
    [void](Send-Lines '' 1 ([string[]]@()))
    Save-State
  }
} catch { $failed = $_.Exception.Message; Write-Log ('ERROR ' + $failed) }
if ($ShowResult) { return @{ added = $added; error = $failed; files = @($files).Length } }
