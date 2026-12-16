@echo off
setlocal
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -File "%~dp0ARRANQUE.ps1" %*
set "rc=%errorlevel%"
if "%~1"=="" pause
exit /b %rc%
