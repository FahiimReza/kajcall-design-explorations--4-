<#
.SYNOPSIS
  Stop the KajCall services on the ports chosen by start-kajcall.ps1
  (defaults 8001 ML, 8080 backend, 5173 frontend; others if Windows reserved those).
#>
$chosen = @{ ml = 8001; backend = 8080; frontend = 5173 }
$stateFile = Join-Path $PSScriptRoot '.kajcall-ports'
if (Test-Path -LiteralPath $stateFile) {
    foreach ($line in Get-Content -LiteralPath $stateFile) {
        if ($line -match '^(ml|backend|frontend)=(\d+)$') { $chosen[$Matches[1]] = [int]$Matches[2] }
    }
}

# Array, not an [ordered] hashtable: $h[8001] on an ordered dictionary is a positional index.
$services = @(
    @{ Port = $chosen.ml; Name = 'ML service' },
    @{ Port = $chosen.backend; Name = 'Spring Boot backend' },
    @{ Port = $chosen.frontend; Name = 'Vite frontend' }
)

foreach ($svc in $services) {
    $port = $svc.Port
    $label = $svc.Name
    $pids = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique
    if (-not $pids) {
        Write-Host ("[idle] {0} (:{1}) not running" -f $label, $port) -ForegroundColor DarkGray
        continue
    }
    foreach ($procId in $pids) {
        $name = (Get-Process -Id $procId -ErrorAction SilentlyContinue).ProcessName
        try {
            Stop-Process -Id $procId -Force -ErrorAction Stop
            Write-Host ("[stop] {0} (:{1}) - {2} pid {3}" -f $label, $port, $name, $procId) -ForegroundColor Green
        } catch {
            Write-Host ("[fail] could not stop pid {0} on :{1}: {2}" -f $procId, $port, $_.Exception.Message) -ForegroundColor Red
        }
    }
}
