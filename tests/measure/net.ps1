param(
    [string]$Exe = 'target\release\den.exe',
    [int]$Seconds = 60
)
$ErrorActionPreference = 'Stop'

$Exe = (Resolve-Path -LiteralPath $Exe).Path
$profileDir = Join-Path $env:TEMP "den-net-$([guid]::NewGuid().ToString('N'))"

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

$loopback = '127.0.0.1', '::1'
$seen = @{}
$denRemote = $false

$oldBaseline = $env:DEN_BASELINE
$oldProfile = $env:WEBVIEW2_USER_DATA_FOLDER
$env:DEN_BASELINE = '1'
$env:WEBVIEW2_USER_DATA_FOLDER = $profileDir
$app = Start-Process -FilePath $Exe -PassThru
$env:DEN_BASELINE = $oldBaseline
$env:WEBVIEW2_USER_DATA_FOLDER = $oldProfile

try {
    Start-Sleep -Seconds 10
    if ($app.HasExited) { throw "den.exe exited early with code $($app.ExitCode)" }
    $names = @{}
    $end = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $end) {
        $ids = @(Get-Tree $app.Id)
        foreach ($id in $ids) {
            if (-not $names.ContainsKey($id)) { $names[$id] = (Get-Process -Id $id -ErrorAction SilentlyContinue).ProcessName }
        }
        $remotes = @()
        $remotes += Get-NetTCPConnection -ErrorAction SilentlyContinue |
            Where-Object { $ids -contains [int]$_.OwningProcess -and $_.RemoteAddress -notin $loopback -and $_.RemoteAddress -notin '0.0.0.0', '::' } |
            ForEach-Object { [pscustomobject]@{ pid = [int]$_.OwningProcess; proto = 'TCP'; remote = "$($_.RemoteAddress):$($_.RemotePort)" } }
        $remotes += Get-NetUDPEndpoint -ErrorAction SilentlyContinue |
            Where-Object { $ids -contains [int]$_.OwningProcess } |
            ForEach-Object { [pscustomobject]@{ pid = [int]$_.OwningProcess; proto = 'UDP'; remote = "local $($_.LocalAddress):$($_.LocalPort)" } }
        foreach ($r in $remotes) {
            $key = "$($r.pid)|$($r.proto)|$($r.remote)"
            if (-not $seen.ContainsKey($key)) { $seen[$key] = $r }
            if ($r.pid -eq $app.Id -and $r.proto -eq 'TCP') { $denRemote = $true }
        }
        Start-Sleep -Seconds 2
    }

    "den.exe pid $($app.Id), sampled ${Seconds}s every 2s"
    if ($seen.Count -eq 0) { 'no non-loopback TCP connections and no UDP endpoints' }
    foreach ($r in $seen.Values | Sort-Object pid, proto, remote) {
        "$($names[$r.pid]) (pid $($r.pid)) $($r.proto) $($r.remote)"
    }
    "den.exe own non-loopback TCP connection: $denRemote"
}
finally {
    & taskkill.exe /PID $app.Id /T /F | Out-Null
    for ($i = 0; $i -lt 10 -and (Test-Path -LiteralPath $profileDir); $i++) {
        Remove-Item -LiteralPath $profileDir -Recurse -Force -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $profileDir) { Start-Sleep -Seconds 1 }
    }
}
if ($denRemote) { exit 1 }
exit 0
