<#
.SYNOPSIS
  Start the full KajCall stack: FastAPI ML (:8001), Spring Boot (:8080), Vite frontend (:5173).

.DESCRIPTION
  Opens each service in its own PowerShell window, waits for the health endpoints,
  then opens http://localhost:5173. A port that is already in use is reported and
  that service is skipped (nothing is killed). Stop everything with .\stop-kajcall.ps1.

.PARAMETER Db
  h2 (default; embedded file DB, no install needed) or postgres
  (jdbc:postgresql://localhost:5432/kajcall_db; set $env:KAJCALL_DB_PASSWORD if not "postgres").

.EXAMPLE
  .\start-kajcall.ps1
  .\start-kajcall.ps1 -Db postgres
#>
param(
    [ValidateSet('h2', 'postgres')]
    [string]$Db = 'h2',
    [int]$TimeoutSec = 120,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

function Test-PortInUse([int]$Port) {
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    return [bool]$conn
}

# A free port can still be unbindable: Hyper-V / WSL / Docker (WinNAT) reserve port
# ranges that move after reboots (see: netsh interface ipv4 show excludedportrange protocol=tcp).
function Test-PortBindable([int]$Port) {
    try {
        $l = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Any, $Port)
        $l.Start(); $l.Stop()
        return $true
    } catch {
        return $false
    }
}

function Start-ServiceWindow([string]$Title, [string]$WorkDir, [string]$Command) {
    $full = "`$Host.UI.RawUI.WindowTitle = '$Title'; Set-Location -LiteralPath '$WorkDir'; $Command"
    # -EncodedCommand (UTF-16LE base64) avoids Start-Process mangling quotes / paths with spaces.
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($full))
    Start-Process powershell -ArgumentList @('-NoExit', '-NoProfile', '-EncodedCommand', $encoded) | Out-Null
}

function Wait-Http([string]$Url, [int]$Seconds) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        try {
            $r = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3
            if ($r.StatusCode -eq 200) { return $true }
        } catch { }
        Start-Sleep -Seconds 2
    }
    return $false
}

# ---------------------------------------------------------------- toolchain
$python = Join-Path $root 'ml-service\.venv\Scripts\python.exe'
if (-not (Test-Path $python)) {
    throw "ml-service venv not found at $python. See README 'ML service' setup."
}

$ideaHome = 'C:\Program Files\JetBrains\IntelliJ IDEA 2026.2.4'
$javaSetup = ''
if (-not (Get-Command java -ErrorAction SilentlyContinue) -and -not $env:JAVA_HOME) {
    $jbr = Join-Path $ideaHome 'jbr'
    if (Test-Path $jbr) { $javaSetup = "`$env:JAVA_HOME = '$jbr'; " }
    else { throw 'No JDK found. Install JDK 21+ or set JAVA_HOME.' }
}
$mvnCmd = (Get-Command mvn -ErrorAction SilentlyContinue).Source
if (-not $mvnCmd) {
    $mvnCmd = Join-Path $ideaHome 'plugins\maven-plugin\lib\maven3\bin\mvn.cmd'
    if (-not (Test-Path $mvnCmd)) { throw 'Maven not found. Install Maven 3.9+ or IntelliJ IDEA.' }
}
# Profile via env var: a "-Dspring-boot.run.profiles=h2" argument gets split at the dots by PowerShell.
$profileSetup = if ($Db -eq 'h2') { "`$env:SPRING_PROFILES_ACTIVE = 'h2'; " } else { "Remove-Item Env:SPRING_PROFILES_ACTIVE -ErrorAction SilentlyContinue; " }

if (-not (Test-Path (Join-Path $root 'frontend\node_modules'))) {
    Write-Host 'Installing frontend dependencies (first run)...' -ForegroundColor Yellow
    Push-Location (Join-Path $root 'frontend'); npm install --no-audit --no-fund; Pop-Location
}

# ---------------------------------------------------------------- ports
# Windows (Hyper-V / WSL / Docker WinNAT) reserves port ranges that move between reboots
# (netsh interface ipv4 show excludedportrange protocol=tcp). Each service uses its default
# port when possible, otherwise the first bindable fallback; the choices are wired together.
# Ports recorded by the previous run: if that service is still listening there, reuse it
# instead of starting a duplicate on another fallback port.
$previous = @{}
$stateFile = Join-Path $root '.kajcall-ports'
if (Test-Path -LiteralPath $stateFile) {
    foreach ($line in Get-Content -LiteralPath $stateFile) {
        if ($line -match '^(ml|backend|frontend)=(\d+)$') { $previous[$Matches[1]] = [int]$Matches[2] }
    }
}

function Select-Port([string]$Key, [string]$Label, [int]$Preferred, [int[]]$Fallbacks) {
    $prev = $previous[$Key]
    if ($prev -and (Test-PortInUse $prev)) { return $prev }
    if ((Test-PortInUse $Preferred) -or (Test-PortBindable $Preferred)) { return $Preferred }
    $alt = $Fallbacks | Where-Object { -not (Test-PortInUse $_) -and (Test-PortBindable $_) } | Select-Object -First 1
    if (-not $alt) { throw "No bindable port for $Label ($Preferred is reserved by Windows). Fix (admin): net stop winnat; net start winnat" }
    Write-Host "[info] port $Preferred is reserved by Windows (WinNAT) - $Label will use :$alt" -ForegroundColor Yellow
    return $alt
}

$mlPort = Select-Port 'ml' 'ML service' 8001 @(9001, 18001, 6001, 28001)
$bePort = Select-Port 'backend' 'backend' 8080 @(9080, 18080, 6080, 28080)
$fePort = Select-Port 'frontend' 'frontend' 5173 @(5500, 5600, 4173, 3000, 9173)
Set-Content -LiteralPath (Join-Path $root '.kajcall-ports') -Value "ml=$mlPort`nbackend=$bePort`nfrontend=$fePort" -Encoding ascii

$mlUrl = "http://localhost:$mlPort"
$beUrl = "http://localhost:$bePort"
$feUrl = "http://localhost:$fePort"

# ---------------------------------------------------------------- launch
$services = @(
    @{ Name = "KajCall ML :$mlPort"; Port = $mlPort; Dir = (Join-Path $root 'ml-service');
       Cmd = "`$env:PORT = '$mlPort'; & '$python' -X utf8 app.py" },
    @{ Name = "KajCall Backend :$bePort"; Port = $bePort; Dir = (Join-Path $root 'backend-spring');
       Cmd = "$javaSetup$profileSetup`$env:SERVER_PORT = '$bePort'; `$env:KAJCALL_ML_URL = '$mlUrl'; & '$mvnCmd' spring-boot:run" },
    @{ Name = "KajCall Frontend :$fePort"; Port = $fePort; Dir = (Join-Path $root 'frontend');
       Cmd = "`$env:KAJCALL_FRONTEND_PORT = '$fePort'; `$env:KAJCALL_SPRING_TARGET = '$beUrl'; `$env:KAJCALL_ML_TARGET = '$mlUrl'; npm run dev" }
)

foreach ($s in $services) {
    if (Test-PortInUse $s.Port) {
        Write-Host ("[skip] port {0} already in use - {1} is probably running already" -f $s.Port, $s.Name) -ForegroundColor Yellow
        continue
    }
    Write-Host ("[start] {0}" -f $s.Name) -ForegroundColor Cyan
    Start-ServiceWindow $s.Name $s.Dir $s.Cmd
}

Write-Host "Waiting for services (database: $Db)..." -ForegroundColor Cyan
$ml = Wait-Http "$mlUrl/health" $TimeoutSec
Write-Host ("  ML service  :$mlPort  " + $(if ($ml) { 'LIVE' } else { 'not ready (check its window)' })) -ForegroundColor $(if ($ml) { 'Green' } else { 'Red' })
$be = Wait-Http "$beUrl/api/health" $TimeoutSec
Write-Host ("  Backend     :$bePort  " + $(if ($be) { 'LIVE' } else { 'not ready (check its window)' })) -ForegroundColor $(if ($be) { 'Green' } else { 'Red' })
$fe = Wait-Http "$feUrl/" 60
Write-Host ("  Frontend    :$fePort  " + $(if ($fe) { "LIVE -> $feUrl" } else { 'not ready (check its window)' })) -ForegroundColor $(if ($fe) { 'Green' } else { 'Red' })

if ($fe -and -not $NoBrowser) { Start-Process $feUrl }
Write-Host 'Stop everything with: .\stop-kajcall.ps1' -ForegroundColor Cyan
