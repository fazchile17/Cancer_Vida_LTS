& (Join-Path (Split-Path -Parent $PSScriptRoot) 'ARRANQUE.ps1') @args
exit $LASTEXITCODE
