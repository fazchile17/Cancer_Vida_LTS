& (Join-Path (Split-Path -Parent $PSScriptRoot) 'INSTALDOR.ps1') @args
exit $LASTEXITCODE
