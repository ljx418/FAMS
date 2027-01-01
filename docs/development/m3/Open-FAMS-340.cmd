@echo off
setlocal EnableExtensions DisableDelayedExpansion
echo FAMS 340 - isolated sample only. Checking the local session...
"%ProgramFiles%\nodejs\node.exe" "%~dp0r6\e48\regression\experience\open-local.mjs"
if errorlevel 1 goto failed
if /i "%~1"=="--no-browser" exit /b 0
start "" "http://127.0.0.1:37813/dashboard"
if errorlevel 1 goto failed
exit /b 0

:failed
echo FAMS sample not opened. See ROLLOUT.md, section 356, for restart instructions.
if not /i "%~1"=="--no-browser" pause
exit /b 1
