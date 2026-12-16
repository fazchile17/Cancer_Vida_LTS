[CmdletBinding(SupportsShouldProcess=$true)]
param([switch]$Aplicar,[switch]$IncluirModelo)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'scripts\Windows.ps1')
$lock = $null
$ownsLock = $false
$model = 'qwen3:1.7b-q4_K_M'

function Test-Occupied([int]$port) {
    $listener = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback),$port
    try { $listener.Start(); return $false }
    catch [Net.Sockets.SocketException] { return $true }
    finally { $listener.Stop() }
}

function Assert-NoDirectoryLinks([string]$path) {
    $pending = New-Object 'System.Collections.Generic.Stack[string]'
    $pending.Push($path)
    while ($pending.Count -gt 0) {
        $next = $pending.Pop()
        foreach ($entry in Get-ChildItem -LiteralPath $next -Force -Directory) {
            if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw "No se limpia una carpeta que contiene un enlace de directorio: $($entry.FullName)"
            }
            $pending.Push($entry.FullName)
        }
    }
}

try {
    $rootItem = Get-Item -LiteralPath $Root -Force
    if (-not $rootItem.PSIsContainer -or ($rootItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'La raíz del proyecto no es una carpeta física.'
    }
    for ($ancestor=$rootItem.Parent; $ancestor; $ancestor=$ancestor.Parent) {
        if ($ancestor.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "La ruta pasa por un enlace de directorio: $($ancestor.FullName)"
        }
    }
    $rootPath = [IO.Path]::GetFullPath($rootItem.FullName).TrimEnd('\')
    $packageFile = Join-Path $rootPath 'package.json'
    if (-not (Test-Path -LiteralPath (Join-Path $rootPath 'backend\src\index.js') -PathType Leaf) -or
        -not (Test-Path -LiteralPath $packageFile -PathType Leaf) -or
        (Get-Content -LiteralPath $packageFile -Raw | ConvertFrom-Json).name -ne 'cancervida') {
        throw 'No se encontró la raíz del proyecto CáncerVida. Deja este script al lado de package.json.'
    }
    $targets = @()
    foreach ($name in @('node_modules','dist')) {
        $path = Join-Path $rootPath $name
        $entry = Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
        if (-not $entry) { Write-Host "No existe: $name"; continue }
        $actual = [IO.Path]::GetFullPath($entry.FullName)
        $expected = [IO.Path]::GetFullPath($path)
        if (-not $entry.PSIsContainer -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            -not $actual.Equals($expected,[StringComparison]::OrdinalIgnoreCase) -or
            -not $actual.StartsWith($rootPath + '\',[StringComparison]::OrdinalIgnoreCase)) {
            throw "La ruta no es una carpeta local segura: $path"
        }
        $targets += $actual
        Write-Host "Destino local: $actual"
    }
    if ($IncluirModelo) {
        Write-Host "Modelo objetivo: $model (almacén local compartido de Ollama)." -ForegroundColor Yellow
    }
    Write-Host 'Se conservan el código, .env, SQLite, respaldos, Node.js, Ollama y los otros modelos.'

    if (-not $Aplicar) {
        Write-Host 'Vista previa: no se cambió nada. Usa -Aplicar para ejecutar.'
        exit 0
    }
    if ($WhatIfPreference) {
        foreach ($path in $targets) { [void]$PSCmdlet.ShouldProcess($path,'Eliminar carpeta regenerable') }
        if ($IncluirModelo) { [void]$PSCmdlet.ShouldProcess($model,'Quitar modelo del Ollama local compartido') }
        exit 0
    }

    $sha = [Security.Cryptography.SHA256]::Create()
    try { $key = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($rootPath.ToLowerInvariant()))).Replace('-','') }
    finally { $sha.Dispose() }
    $lock = New-Object Threading.Mutex($false, ('Local\CancerVida-' + $key))
    try { $ownsLock = $lock.WaitOne(0) } catch [Threading.AbandonedMutexException] { $ownsLock = $true }
    if (-not $ownsLock) { throw 'Cierra CáncerVida con Q antes de limpiar.' }

    foreach ($check in @(@('VITE_PORT','5173'),@('CANCERVIDA_PORT','8787'))) {
        $port = 0
        $value = Read-LocalSetting $check[0] $check[1]
        if (-not [int]::TryParse($value,[ref]$port) -or $port -lt 1024 -or $port -gt 65535) { throw "Puerto inválido en .env: $value" }
        if (Test-Occupied $port) { throw "El puerto $port está ocupado. Detén la demo antes de limpiar; no se cerró ningún proceso." }
    }
    foreach ($path in $targets) { Assert-NoDirectoryLinks $path }

    $ollama = $null
    $modelPresent = $false
    if ($IncluirModelo) {
        Refresh-ToolPath
        $ollama = Get-Command ollama.exe -ErrorAction SilentlyContinue
        if (-not $ollama) { throw 'No se encontró Ollama. Puedes limpiar las dependencias sin -IncluirModelo.' }
        $tags = Get-OllamaTags
        if (-not $tags) { throw 'No responde Ollama local en 127.0.0.1:11434. Ábrelo y reintenta, o quita -IncluirModelo.' }
        $modelPresent = [bool]($tags.models | Where-Object { $_.name -ceq $model })
        if (-not $modelPresent) { Write-Host 'Qwen ya está ausente del Ollama local.' }
    }
    foreach ($path in $targets) {
        if ($PSCmdlet.ShouldProcess($path,'Eliminar carpeta regenerable')) {
            Remove-Item -LiteralPath $path -Force -Recurse
            if (Test-Path -LiteralPath $path) { throw "No se logró eliminar $path" }
            Write-Host "Eliminado: $path"
        }
    }
    if ($modelPresent -and $PSCmdlet.ShouldProcess($model,'Quitar modelo del Ollama local compartido')) {
        $env:OLLAMA_HOST = '127.0.0.1:11434'
        & $ollama.Source rm $model
        if ($LASTEXITCODE -ne 0) { throw "Ollama no pudo eliminar $model (código $LASTEXITCODE)." }
        $after = Get-OllamaTags
        if (-not $after -or ($after.models | Where-Object { $_.name -ceq $model })) {
            throw 'No se pudo verificar que Ollama quitara el modelo.'
        }
        Write-Host "Modelo ya no listado: $model"
    }
    Write-Host 'Limpieza terminada. Ejecuta INSTALDOR.bat para volver a preparar el proyecto.'
} catch {
    Write-Host ("Limpieza interrumpida: " + $_.Exception.Message) -ForegroundColor Red
    exit 1
} finally {
    if ($ownsLock) { $lock.ReleaseMutex() }
    if ($lock) { $lock.Dispose() }
}
