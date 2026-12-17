@echo off
chcp 65001 >nul
setlocal EnableExtensions DisableDelayedExpansion

set "SRC=%~dp0"
if "%SRC:~-1%"=="\" set "SRC=%SRC:~0,-1%"
set "BASE=%LOCALAPPDATA%\BentoPDF Desktop"
set "DEST=%BASE%\app"
set "STATE=%BASE%\source-state.txt"
set "SRC_EXE=%SRC%\BentoPDF Desktop.exe"
set "SRC_ASAR=%SRC%\resources\app.asar"
set "DEST_EXE=%DEST%\BentoPDF Desktop.exe"

if not exist "%SRC_EXE%" goto missing
if not exist "%SRC_ASAR%" goto missing

for %%F in ("%SRC_EXE%") do set "EXE_META=%%~tF#%%~zF"
for %%F in ("%SRC_ASAR%") do set "ASAR_META=%%~tF#%%~zF"
set "FINGERPRINT=%SRC%#%EXE_META%#%ASAR_META%"

set "SAVED="
if exist "%STATE%" set /p SAVED=<"%STATE%"
if exist "%DEST_EXE%" if "%SAVED%"=="%FINGERPRINT%" goto launch

echo BentoPDF Desktop helyi példányának szinkronizálása...
if not exist "%BASE%" mkdir "%BASE%"
if not exist "%DEST%" mkdir "%DEST%"
robocopy "%SRC%" "%DEST%" /MIR /R:2 /W:2 /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 goto syncfail
setlocal EnableDelayedExpansion
>"%STATE%" echo(!FINGERPRINT!
endlocal
if not exist "%DEST_EXE%" goto missing
echo Kész, indítás...

:launch
start "" "%DEST_EXE%" %*
exit /b 0

:missing
echo Hiba: nem található a BentoPDF Desktop futtatható fájlja vagy az app.asar.
pause
exit /b 1

:syncfail
echo Hiba: a helyi példány frissítése nem sikerült. Lehet, hogy a BentoPDF Desktop éppen fut, vagy a hálózati elérés hibás.
pause
exit /b 1
