# Sample top CPU (perf) + top RAM (working set) for Jarvis get_top_processes.
$ErrorActionPreference = 'SilentlyContinue'
function Sanitize([string]$s) {
  if ($null -eq $s) { return '' }
  return ([regex]::Replace([string]$s, '[\u0000-\u001F\u007F]', ' ')).Trim()
}
function BaseName([string]$s) {
  return (Sanitize $s) -replace '#\d+$', ''
}
$cores = [Math]::Max(1, [int]$env:NUMBER_OF_PROCESSORS)
if ($cores -lt 1) {
  $cores = [Math]::Max(1, (Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum)
}
$os = Get-CimInstance Win32_OperatingSystem
$memTotal = [int64]$os.TotalVisibleMemorySize * 1024
$memFree = [int64]$os.FreePhysicalMemory * 1024
$cpuLoad = 0
try {
  $cpuLoad = [math]::Round((@(Get-CimInstance Win32_Processor) | Measure-Object -Property LoadPercentage -Average).Average, 1)
} catch {}
$skip = [System.Collections.Generic.HashSet[string]]::new([string[]]@(
  'Idle', 'System Idle Process', 'System', 'Registry', 'Memory Compression', 'Secure System', '_Total'
))

$cpuMap = @{}
try {
  Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | ForEach-Object {
    $base = BaseName ([string]$_.Name)
    if (-not $base -or $skip.Contains($base)) { return }
    $procId = [int]$_.IDProcess
    if ($procId -le 0) { return }
    $pct = [double]$_.PercentProcessorTime
    $ws = [int64]$_.WorkingSetPrivate
    if (-not $cpuMap.ContainsKey($base)) {
      $cpuMap[$base] = [ordered]@{ name = $base; pid = $procId; cpu_pct = 0.0; mem = [int64]0; title = '' }
    }
    $cpuMap[$base].cpu_pct += $pct
    $cpuMap[$base].mem += $ws
  }
} catch {}

$topCpu = @(
  $cpuMap.Values |
    Sort-Object { [double]$_.cpu_pct } -Descending |
    Select-Object -First 12 |
    ForEach-Object {
      [pscustomobject]@{
        name     = [string]$_.name
        title    = ''
        pid      = [int]$_.pid
        cpu_pct  = [math]::Round([double]$_.cpu_pct, 1)
        mem      = [int64]$_.mem
      }
    }
)

$ramMap = @{}
Get-Process -ErrorAction SilentlyContinue | ForEach-Object {
  $base = Sanitize ([string]$_.ProcessName)
  if (-not $base -or $skip.Contains($base)) { return }
  if (-not $ramMap.ContainsKey($base)) {
    $title = Sanitize ([string]$_.MainWindowTitle)
    if ($title.Length -gt 48) { $title = $title.Substring(0, 45) + '...' }
    $ramMap[$base] = [ordered]@{ name = $base; pid = [int]$_.Id; cpu_pct = 0.0; mem = [int64]0; title = $title }
  }
  $ramMap[$base].mem += [int64]$_.WorkingSet64
  if ([string]$_.MainWindowTitle -and -not $ramMap[$base].title) {
    $t = Sanitize ([string]$_.MainWindowTitle)
    if ($t.Length -gt 48) { $t = $t.Substring(0, 45) + '...' }
    $ramMap[$base].title = $t
  }
}

$topRam = @(
  $ramMap.Values |
    Sort-Object { [int64]$_.mem } -Descending |
    Select-Object -First 12 |
    ForEach-Object {
      [pscustomobject]@{
        name     = [string]$_.name
        title    = [string]$_.title
        pid      = [int]$_.pid
        cpu_pct  = 0
        mem      = [int64]$_.mem
      }
    }
)

$payload = [ordered]@{
  ok            = $true
  cpu_load_pct  = $cpuLoad
  cpu_cores     = $cores
  mem_total     = $memTotal
  mem_free      = $memFree
  top_cpu       = @($topCpu)
  top_ram       = @($topRam)
  t             = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
}
($payload | ConvertTo-Json -Compress -Depth 6)
