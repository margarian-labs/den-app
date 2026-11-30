param(
    [Parameter(Mandatory)][int]$Root,
    [int]$Window = 60,
    [Parameter(Mandatory)][string]$Out
)
$ErrorActionPreference = 'Stop'

function Get-Tree([int]$RootPid) {
    $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name
    $ids = [System.Collections.Generic.HashSet[int]]::new()
    [void]$ids.Add($RootPid)
    do {
        $before = $ids.Count
        foreach ($p in $all) {
            if ($ids.Contains([int]$p.ParentProcessId)) { [void]$ids.Add([int]$p.ProcessId) }
        }
    } while ($ids.Count -ne $before)
    $all | Where-Object { $ids.Contains([int]$_.ProcessId) }
}

function Get-Group([string]$Name) {
    switch -Regex ($Name) {
        '^den\.exe$' { 'den' }
        '^msedgewebview2\.exe$' { 'den' }
        '^(OpenConsole|conhost)\.exe$' { 'console' }
        default { 'sessions' }
    }
}

function Get-CpuSeconds($Procs) {
    $map = @{}
    foreach ($p in $Procs) {
        $g = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
        if ($g) { $map[[int]$p.ProcessId] = $g.TotalProcessorTime.TotalSeconds }
    }
    $map
}

$procs = @(Get-Tree $Root)
$perf = @{}
Get-CimInstance Win32_PerfRawData_PerfProc_Process | ForEach-Object { $perf[[int]$_.IDProcess] = [double]$_.WorkingSetPrivate }
$cpuStart = Get-CpuSeconds $procs
$started = Get-Date
Start-Sleep -Seconds $Window
$seconds = ((Get-Date) - $started).TotalSeconds
$cpuEnd = Get-CpuSeconds $procs

$rows = foreach ($p in $procs) {
    $id = [int]$p.ProcessId
    if (-not $perf.ContainsKey($id)) { continue }
    $cpu = 0.0
    if ($cpuStart.ContainsKey($id) -and $cpuEnd.ContainsKey($id)) { $cpu = $cpuEnd[$id] - $cpuStart[$id] }
    [pscustomobject]@{
        name = $p.Name
        pid = $id
        group = Get-Group $p.Name
        privateWorkingSetMB = [math]::Round($perf[$id] / 1MB, 1)
        cpuPercentOneCore = [math]::Round($cpu / $seconds * 100, 2)
    }
}
$rows = @($rows)

$groups = [ordered]@{}
foreach ($g in 'den', 'sessions', 'console') {
    $members = @($rows | Where-Object group -eq $g)
    $groups[$g] = [ordered]@{
        processes = $members.Count
        privateWorkingSetMB = [math]::Round(($members | Measure-Object privateWorkingSetMB -Sum).Sum, 1)
        cpuPercentOneCore = [math]::Round(($members | Measure-Object cpuPercentOneCore -Sum).Sum, 2)
    }
}

[ordered]@{ windowSeconds = [math]::Round($seconds, 1); groups = $groups; processes = $rows } |
    ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $Out -Encoding utf8
