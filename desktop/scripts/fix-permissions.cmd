@echo off
setlocal
set "DIR=%~dp0"
if "%DIR:~-1%"=="\" set "DIR=%DIR:~0,-1%"
echo Setting permissions for "%DIR%" ...
icacls "%DIR%" /grant "*S-1-5-32-545:(OI)(CI)(RX)"
if errorlevel 1 goto failed
icacls "%DIR%" /grant "*S-1-15-2-1:(OI)(CI)(RX)"
if errorlevel 1 goto failed
echo Done. BentoPDF Desktop can now run from this folder.
pause
exit /b 0
:failed
echo Failed to set permissions. Run this file from the folder containing BentoPDF Desktop.exe.
pause
exit /b 1
