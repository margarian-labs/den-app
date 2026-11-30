param(
    [ValidateSet(1, 6)][int]$N = 6,
    [int]$Settle = 60,
    [string]$Exe = 'target\release\den.exe',
    [string]$Out = ''
)
$ErrorActionPreference = 'Stop'

if (-not $Out) { $Out = "tests\measure\out\mem-$N.json" }
$Exe = (Resolve-Path -LiteralPath $Exe).Path
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Out) | Out-Null
$profileDir = Join-Path $env:TEMP "den-mem-$([guid]::NewGuid().ToString('N'))"

function Get-Tree([int]$RootPid) {
    $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId
    $ids = [System.Collections.Generic.HashSet[int]]::new()
    [void]$ids.Add($RootPid)
    do {
        $before = $ids.Count
        foreach ($p in $all) {
            if ($ids.Contains([int]$p.ParentProcessId)) { [void]$ids.Add([int]$p.ProcessId) }
        }
    } while ($ids.Count -ne $before)
    $ids
}

function Get-CpuSeconds([int[]]$Ids) {
    $map = @{}
    foreach ($id in $Ids) {
        $p = Get-Process -Id $id -ErrorAction SilentlyContinue
        if ($p) { $map[$id] = $p.TotalProcessorTime.TotalSeconds }
    }
    $map
}

$oldBaseline = $env:DEN_BASELINE
$oldProfile = $env:WEBVIEW2_USER_DATA_FOLDER
$env:DEN_BASELINE = "$N"
$env:WEBVIEW2_USER_DATA_FOLDER = $profileDir
$app = Start-Process -FilePath $Exe -PassThru
$env:DEN_BASELINE = $oldBaseline
$env:WEBVIEW2_USER_DATA_FOLDER = $oldProfile

try {
    Start-Sleep -Seconds 5
    if ($app.HasExited) { throw "den.exe exited early with code $($app.ExitCode)" }
    Start-Sleep -Seconds $Settle
    if ($app.HasExited) { throw "den.exe exited during settle with code $($app.ExitCode)" }

    $ids = @(Get-Tree $app.Id)
    $perf = @{}
    Get-CimInstance Win32_PerfRawData_PerfProc_Process | ForEach-Object { $perf[[int]$_.IDProcess] = [double]$_.WorkingSetPrivate }
    $cpuStart = Get-CpuSeconds $ids

    $rows = foreach ($id in $ids) {
        $p = Get-Process -Id $id -ErrorAction SilentlyContinue
        if (-not $p -or -not $perf.ContainsKey($id)) { continue }
        [pscustomobject]@{
            name = $p.ProcessName
            pid = $id
            privateWorkingSetMB = [math]::Round($perf[$id] / 1MB, 1)
            privateBytesMB = [math]::Round($p.PrivateMemorySize64 / 1MB, 1)
        }
    }
    $rows = @($rows)

    $windowStart = Get-Date
    Start-Sleep -Seconds 60
    $windowSeconds = ((Get-Date) - $windowStart).TotalSeconds
    $cpuEnd = Get-CpuSeconds @(Get-Tree $app.Id)
    $cpuDelta = 0.0
    foreach ($id in $cpuEnd.Keys) {
        $start = if ($cpuStart.ContainsKey($id)) { $cpuStart[$id] } else { 0.0 }
        $cpuDelta += $cpuEnd[$id] - $start
    }

    $result = [ordered]@{
        n = $N
        processes = $rows
        totalPrivateWorkingSetMB = [math]::Round(($rows | Measure-Object privateWorkingSetMB -Sum).Sum, 1)
        totalPrivateBytesMB = [math]::Round(($rows | Measure-Object privateBytesMB -Sum).Sum, 1)
        cpuPercentOneCore = [math]::Round($cpuDelta / $windowSeconds * 100, 2)
        settleSeconds = $Settle
    }
    $result | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $Out -Encoding utf8

    "N=$N settle=${Settle}s"
    $rows | Format-Table name, pid, privateWorkingSetMB, privateBytesMB -AutoSize | Out-String -Width 200
    "total private working set: $($result.totalPrivateWorkingSetMB) MB"
    "total private bytes:       $($result.totalPrivateBytesMB) MB"
    "cpu over 60 s:            $($result.cpuPercentOneCore) % of one core"
    "json: $Out"
}
finally {
    & taskkill.exe /PID $app.Id /T /F | Out-Null
    for ($i = 0; $i -lt 10 -and (Test-Path -LiteralPath $profileDir); $i++) {
        Remove-Item -LiteralPath $profileDir -Recurse -Force -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $profileDir) { Start-Sleep -Seconds 1 }
    }
}
