param([switch]$SinModelo)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'scripts\Windows.ps1')
Set-Location -LiteralPath $Root
$job = $null
function Install-OfficialPackage([string]$id) {
    $wg = Get-Command winget.exe -ErrorAction SilentlyContinue
    if (-not $wg) { throw 'No se encontró WinGet. Instala el Instalador de aplicaciones de Microsoft Store y reintenta.' }
    & $wg.Source install --exact --id $id --source winget --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -ne 0) { throw "WinGet no pudo instalar $id (código $LASTEXITCODE)." }
    Refresh-ToolPath
}
try {
    Refresh-ToolPath
    if (-not (Test-Node)) { Install-OfficialPackage 'OpenJS.NodeJS.LTS' }
    if (-not (Test-Node)) { throw 'Se requiere Node.js 22.13 o posterior. Si se acaba de instalar, cierra esta ventana y ejecuta INSTALDOR de nuevo.' }
    $npm = (Get-Command npm.cmd).Source
    & $npm ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw "npm ci falló ($LASTEXITCODE). Revisa la conexión y vuelve a ejecutar INSTALDOR." }
    Ensure-DemoEnv
    if (-not $SinModelo) {
        if (-not (Get-Command ollama.exe -ErrorAction SilentlyContinue)) { Install-OfficialPackage 'Ollama.Ollama' }
        $ollama = Get-Command ollama.exe -ErrorAction SilentlyContinue
        if (-not $ollama) { throw 'Ollama no aparece en PATH. Cierra esta ventana y ejecuta INSTALDOR otra vez.' }
        $logs = Join-Path $Root 'backend\data\logs'
        New-Item -Path $logs -ItemType Directory -Force | Out-Null
        $job = New-ProcessJob
        if (-not (Start-LocalOllama $job $logs)) { throw 'No se pudo iniciar Ollama en 127.0.0.1:11434. Revisa backend\data\logs.' }
        $env:OLLAMA_HOST = '127.0.0.1:11434'
        $installed = (Get-OllamaTags).models | Where-Object { $_.name -eq 'qwen3:1.7b-q4_K_M' }
        if (-not $installed) {
            & $ollama.Source pull 'qwen3:1.7b-q4_K_M'
            if ($LASTEXITCODE -ne 0) { throw "No se pudo descargar Qwen ($LASTEXITCODE)." }
        } else { Write-Host 'Qwen ya está descargado.' }
    }
    & $npm run build
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo compilar la interfaz.' }
    Write-Host 'Instalación lista. Abre ARRANQUE.exe o ARRANQUE.bat.'
} catch {
    Write-Host ("Instalación incompleta: " + $_.Exception.Message) -ForegroundColor Red
    exit 1
} finally {
    if ($job) { $job.Dispose() }
}
