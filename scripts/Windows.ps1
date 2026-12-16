$ErrorActionPreference = 'Stop'
$script:Root = Split-Path -Parent $PSScriptRoot

function Refresh-ToolPath {
    $defaults = @()
    if ($env:LOCALAPPDATA) { $defaults += (Join-Path $env:LOCALAPPDATA 'Programs\Ollama') }
    if ($env:ProgramFiles) { $defaults += (Join-Path $env:ProgramFiles 'nodejs') }
    $env:Path = (@($env:Path, [Environment]::GetEnvironmentVariable('Path','Machine'), [Environment]::GetEnvironmentVariable('Path','User')) + $defaults) -join ';'
}

function Test-Node {
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $cmd) { return $false }
    $v = & $cmd.Source -p 'process.versions.node'
    if ($LASTEXITCODE -ne 0) { return $false }
    return ([version]$v -ge [version]'22.13.0')
}

function Ensure-DemoEnv {
    $file = Join-Path $script:Root '.env'
    if (-not (Test-Path -LiteralPath $file)) {
        Copy-Item -LiteralPath (Join-Path $script:Root '.env.example') -Destination $file
    }
}

function Read-LocalSetting([string]$name, [string]$fallback) {
    $file = Join-Path $script:Root '.env'
    if (Test-Path -LiteralPath $file) {
        foreach ($line in Get-Content -LiteralPath $file -Encoding UTF8) {
            if ($line -match ('^\s*' + [regex]::Escape($name) + '\s*=(.*)$')) {
                return $Matches[1].Trim().Trim('"').Trim("'")
            }
        }
    }
    return $fallback
}

function Invoke-CvManagedCompiler([scriptblock]$action) {
    # The helper is managed code and does not use native library search paths.
    # An obsolete LIB entry can make the .NET Framework compiler abort.
    $previousLib = [Environment]::GetEnvironmentVariable('LIB', 'Process')
    try {
        [Environment]::SetEnvironmentVariable('LIB', $null, 'Process')
        & $action
    } finally {
        [Environment]::SetEnvironmentVariable('LIB', $previousLib, 'Process')
    }
}

function New-ProcessJob {
    if (-not ('CvProcessJob' -as [type])) {
        Invoke-CvManagedCompiler { Add-Type -Path (Join-Path $PSScriptRoot 'ProcessJob.cs') -ErrorAction Stop }
    }
    return (New-Object CvProcessJob)
}

function Start-CvProcess($job, [string]$exe, [string[]]$argv, [string]$logName, [string]$logDir) {
    $p = Start-Process -FilePath $exe -ArgumentList $argv -WorkingDirectory $script:Root -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logDir "$logName.out.log") -RedirectStandardError (Join-Path $logDir "$logName.err.log") -PassThru
    try { $job.Add($p) } catch {
        if (-not $p.HasExited) { $p.Kill() }
        throw
    }
    return $p
}

function Read-Json([string]$url) {
    try { return (Invoke-RestMethod -Uri $url -TimeoutSec 2 -ErrorAction Stop) } catch { return $null }
}

function Get-OllamaTags {
    $result = Read-Json 'http://127.0.0.1:11434/api/tags'
    if ($null -eq $result -or -not $result.PSObject.Properties['models']) { return $null }
    return $result
}

function Start-LocalOllama($job,[string]$logDir) {
    if (Get-OllamaTags) { return $true }
    $ollama = Get-Command ollama.exe -ErrorAction SilentlyContinue
    if (-not $ollama) { return $false }
    $env:OLLAMA_HOST = '127.0.0.1:11434'
    $p = Start-CvProcess $job $ollama.Source @('serve') 'ollama' $logDir
    for ($i = 0; $i -lt 30; $i++) {
        if (Get-OllamaTags) { return $true }
        if ($p.HasExited) { break }
        Start-Sleep -Milliseconds 300
    }
    return $false
}
