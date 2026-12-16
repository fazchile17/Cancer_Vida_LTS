$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path -LiteralPath $csc)) { throw 'No se encontró el compilador de .NET Framework 4.x.' }
. (Join-Path $PSScriptRoot 'Windows.ps1')
Invoke-CvManagedCompiler {
    & $csc /nologo /target:exe /platform:anycpu /optimize+ ("/out:" + (Join-Path $root 'ARRANQUE.exe')) (Join-Path $PSScriptRoot 'Arranque.cs')
    if ($LASTEXITCODE -ne 0) { throw "La compilación de ARRANQUE.exe falló ($LASTEXITCODE)." }
}
