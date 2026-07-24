@echo off
setlocal

cd /d "%~dp0"
set "HERE=%~dp0"

echo ============================================
echo   briefing-bot setup
echo ============================================
echo.
echo Project dir: %HERE%

REM Find node
for /f "tokens=*" %%i in ('where node 2^>nul') do set "NODE=%%i"
if "%NODE%"=="" (
    echo [ERROR] node not found - install Node.js first
    pause
    exit /b 1
)
echo Node: %NODE%
echo.

REM Create wrapper scripts
echo @echo off> "%HERE%run-brief.bat"
echo cd /d "%HERE%">> "%HERE%run-brief.bat"
echo "%NODE%" morning-brief.js>> "%HERE%run-brief.bat"

echo @echo off> "%HERE%run-monitor.bat"
echo cd /d "%HERE%">> "%HERE%run-monitor.bat"
echo "%NODE%" event-monitor.js>> "%HERE%run-monitor.bat"

echo [OK] Created wrapper scripts
echo.

REM Remove old tasks if exist
schtasks /delete /tn "BriefingBot-Morning" /f >nul 2>&1
schtasks /delete /tn "BriefingBot-Monitor" /f >nul 2>&1

echo Installing tasks (admin required)...
echo.

REM Task 1: morning brief at 07:00 daily
schtasks /create /tn "BriefingBot-Morning" /tr "%HERE%run-brief.bat" /sc daily /st 07:00 /f
if %ERRORLEVEL% equ 0 (echo [OK] Morning brief - 07:00 daily) else (echo [FAIL] Morning brief - run as Administrator?)

REM Task 2: event monitor every 20 min
schtasks /create /tn "BriefingBot-Monitor" /tr "%HERE%run-monitor.bat" /sc minute /mo 20 /st 06:00 /et 22:00 /f
if %ERRORLEVEL% equ 0 (echo [OK] Event monitor - every 20min) else (echo [FAIL] Event monitor - run as Administrator?)

echo.
echo Done. Manage tasks: taskschd.msc
echo Remove tasks: remove-schedule.bat
echo.
pause
