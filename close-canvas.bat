@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul

set "APP_DIR=%~dp0"
set "PID_FILE=%APP_DIR%tmp\t8-backend.pid"
set "PORT=18766"

title T8 Penguin Canvas Stopper
cd /d "%APP_DIR%" || goto :fail_cd

echo ==================================================
echo T8 Penguin Canvas Stopper
echo ==================================================
echo Project: %CD%
echo.

set "STOPPED=0"

if exist "%PID_FILE%" (
  for /f "usebackq delims=" %%P in ("%PID_FILE%") do (
    set "PID=%%P"
    if defined PID (
      echo [1/2] Stopping backend PID !PID!...
      taskkill /F /T /PID !PID! >nul 2>&1
      if errorlevel 1 (
        echo   [WARN] PID !PID! was not running or could not be stopped.
      ) else (
        echo   [OK] Stopped PID !PID!.
        set "STOPPED=1"
      )
    )
  )
  del /f /q "%PID_FILE%" >nul 2>&1
) else (
  echo [1/2] PID file was not found. Falling back to port lookup.
)

echo [2/2] Releasing port %PORT%...
set "FOUND_PORT=0"
for /f "tokens=5" %%A in ('netstat -ano ^| findstr /R /C:":%PORT% .*LISTENING"') do (
  set "FOUND_PORT=1"
  echo   Port %PORT% is used by PID %%A. Stopping it...
  taskkill /F /T /PID %%A >nul 2>&1
  if errorlevel 1 (
    echo   [WARN] Could not stop PID %%A.
  ) else (
    echo   [OK] Stopped PID %%A.
    set "STOPPED=1"
  )
)
if "%FOUND_PORT%"=="0" echo   Port %PORT% is already free.

echo.
if "%STOPPED%"=="1" (
  echo [OK] Canvas backend has been stopped.
) else (
  echo [OK] No running canvas backend was found.
)
powershell.exe -NoProfile -Command "Start-Sleep -Seconds 3" >nul 2>&1
exit /b 0

:fail_cd
echo [ERROR] Could not enter the project directory: %APP_DIR%
pause
exit /b 1
