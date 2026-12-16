param([switch]$Prueba,[switch]$SinNavegador,[switch]$SinModelo)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'scripts\Windows.ps1')
Set-Location -LiteralPath $Root
$job = $null
$errorCode = 0
$lock = $null
$ownsLock = $false

function Get-ValidPort([string]$value) {
    $port = 0
    if (-not [int]::TryParse($value,[ref]$port) -or $port -lt 1024 -or $port -gt 65535) {
        throw "Puerto inválido: $value. Usa un número entre 1024 y 65535 en .env."
    }
    return $port
}
function Assert-PortFree([int]$port) {
    $tcp = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback),$port
    try { $tcp.Start() } catch { throw "El puerto $port está ocupado. No se cerró ningún proceso ajeno. Cambia los puertos en .env o cierra la otra instancia." }
    finally { $tcp.Stop() }
}
function Wait-App($api,$web,[string]$url) {
    for ($i = 0; $i -lt 40; $i++) {
        if ($api.HasExited -or $web.HasExited) { break }
        $health = Read-Json "$url/api/health"
        if ($health -and $health.components.database -eq 'up') {
            $page = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 2
            if ($page.StatusCode -eq 200) { return }
        }
        Start-Sleep -Milliseconds 300
    }
    throw 'La API o la interfaz no inició. Revisa backend\data\logs.'
}

try {
    Refresh-ToolPath
    if (-not (Test-Node) -or -not (Test-Path -LiteralPath 'node_modules\vite\bin\vite.js')) {
        throw 'Falta preparar el proyecto. Ejecuta INSTALDOR.bat primero.'
    }
    Ensure-DemoEnv
    $normalized = $Root.ToLowerInvariant()
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $key = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($normalized))).Replace('-','') } finally { $sha.Dispose() }
    $lock = New-Object Threading.Mutex($false, ('Local\CancerVida-' + $key))
    try { $ownsLock = $lock.WaitOne(0) } catch [Threading.AbandonedMutexException] { $ownsLock = $true }
    if (-not $ownsLock) { throw 'CáncerVida ya tiene un lanzador abierto en esta carpeta.' }

    $apiPort = Get-ValidPort (Read-LocalSetting 'CANCERVIDA_PORT' '8787')
    $webPort = Get-ValidPort (Read-LocalSetting 'VITE_PORT' '5173')
    if ($apiPort -eq $webPort) { throw 'Los puertos de la API y la interfaz deben ser distintos.' }
    Assert-PortFree $apiPort
    Assert-PortFree $webPort

    $logDir = Join-Path $Root 'backend\data\logs'
    if ($Prueba) {
        $logDir = Join-Path ([IO.Path]::GetTempPath()) ('cancervida-prueba-' + [guid]::NewGuid())
        $env:CANCERVIDA_DATA_DIR = $logDir
        $env:CANCERVIDA_DB_PATH = Join-Path $logDir 'test.sqlite'
    }
    New-Item -Path $logDir -ItemType Directory -Force | Out-Null
    $job = New-ProcessJob
    $env:CANCERVIDA_HOST = '127.0.0.1'
    $env:CANCERVIDA_PORT = "$apiPort"
    $env:VITE_PORT = "$webPort"
    $env:VITE_API_PROXY = "http://127.0.0.1:$apiPort"
    $env:CANCERVIDA_OLLAMA_URL = 'http://127.0.0.1:11434'
    $env:CANCERVIDA_ALLOW_REMOTE_INFERENCE = '0'
    $env:CANCERVIDA_CONTENT_PROFILE = 'demo'
    if ($SinModelo) {
        $env:CANCERVIDA_INFERENCE = 'off'
        $env:CANCERVIDA_MODEL_ID = ''
        $env:OLLAMA_MODEL = ''
    } elseif (-not (Start-LocalOllama $job $logDir)) {
        Write-Host 'Ollama no disponible. La demo seguirá sin generación local.' -ForegroundColor Yellow
    }
    $node = (Get-Command node.exe).Source
    $api = Start-CvProcess $job $node @('backend/src/index.js') 'api' $logDir
    $web = Start-CvProcess $job $node @('node_modules/vite/bin/vite.js') 'web' $logDir
    $url = "http://127.0.0.1:$webPort"
    Wait-App $api $web $url
    Write-Host "CáncerVida listo: $url"
    if ($Prueba) {
        $body = @{username='paciente.demo';password=(Read-LocalSetting 'CANCERVIDA_DEMO_PASSWORD' 'demo-local-2026')} | ConvertTo-Json -Compress
        $reply = Invoke-RestMethod -Method Post -Uri "$url/api/auth/login" -ContentType 'application/json' -Body $body -TimeoutSec 4
        if (-not $reply.token) { throw 'El inicio de sesión de prueba no devolvió un token.' }
        Write-Host "Prueba OK. PID API $($api.Id) / interfaz $($web.Id)."
    } else {
        if (-not $SinNavegador) {
            try { Start-Process $url } catch { Write-Host "No se abrió el navegador automáticamente. Abre $url." }
        }
        Write-Host 'Pulsa Q para cerrar CáncerVida. No se cierra el navegador.'
        while (-not $api.HasExited -and -not $web.HasExited) {
            if ([Console]::KeyAvailable -and [Console]::ReadKey($true).Key -eq 'Q') { break }
            Start-Sleep -Milliseconds 200
        }
        if ($api.HasExited -or $web.HasExited) { throw 'Uno de los servicios se detuvo. Revisa backend\data\logs.' }
    }
} catch {
    $errorCode = 1
    Write-Host ("No se pudo continuar: " + $_.Exception.Message) -ForegroundColor Red
} finally {
    if ($job) { $job.Dispose() }
    if ($ownsLock) { $lock.ReleaseMutex() }
    if ($lock) { $lock.Dispose() }
}
if ($errorCode -eq 0) { Write-Host 'CáncerVida cerrado.' }
exit $errorCode
