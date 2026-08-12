@echo off
setlocal EnableExtensions

set "APP_DIR=%~dp0"
set "CANVAS_URL=http://127.0.0.1:18766"
set "BACKEND_URL=http://127.0.0.1:18766/api/status"
set "BUNDLED_NODE=C:\Users\Windows\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"

title T8 Penguin Canvas Launcher
cd /d "%APP_DIR%" || goto :fail_cd

echo ==================================================
echo T8 Penguin Canvas Launcher
echo ==================================================
echo Project: %CD%
echo.

call :resolve_node
if errorlevel 1 goto :end_error

if not exist "%APP_DIR%package.json" (
  echo [ERROR] package.json was not found in the project root.
  goto :end_error
)

if not exist "%APP_DIR%backend\src\server.js" (
  echo [ERROR] backend\src\server.js was not found.
  goto :end_error
)

if not exist "%APP_DIR%scripts\run-backend.bat" (
  echo [ERROR] scripts\run-backend.bat was not found.
  goto :end_error
)

if not exist "%APP_DIR%scripts\start-backend-hidden.ps1" (
  echo [ERROR] scripts\start-backend-hidden.ps1 was not found.
  goto :end_error
)

if not exist "%APP_DIR%dist\index.html" (
  echo [ERROR] Built canvas files were not found in dist\index.html.
  echo Run npm run build once, then double-click this launcher again.
  goto :end_error
)

if not exist "%APP_DIR%node_modules\express" if not exist "%APP_DIR%backend\node_modules\express" (
  echo [ERROR] Backend dependencies are incomplete.
  echo Run npm install in the project root, then try again.
  goto :end_error
)

set "HOST=0.0.0.0"
set "T8_APP_DIR=%APP_DIR%"
set "T8_NODE_EXE=%NODE_EXE%"
set "T8_BACKGROUND=1"
set "LOG_FILE=%APP_DIR%logs\backend.log"
set "ERR_LOG_FILE=%APP_DIR%logs\backend.err.log"

echo [1/3] Releasing old canvas service on port 18766...
call :release_port 18766
echo.

echo [2/3] Starting canvas backend in background...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%APP_DIR%scripts\start-backend-hidden.ps1" -AppDir "%CD%" -NodeExe "%NODE_EXE%" >nul
if errorlevel 1 goto :backend_failed

call :wait_url "%BACKEND_URL%" "Backend" 45
if errorlevel 1 goto :backend_failed

call :wait_url "%CANVAS_URL%" "Canvas page" 20
if errorlevel 1 goto :canvas_failed

echo [3/3] Opening browser...
start "" "%CANVAS_URL%"

echo.
echo [OK] Canvas is ready: %CANVAS_URL%
echo Backend is running in the background. You can close this launcher window.
echo To stop it later, double-click 关闭画布.bat.
echo Log file: %LOG_FILE%
echo Error log: %ERR_LOG_FILE%
powershell.exe -NoProfile -Command "Start-Sleep -Seconds 3" >nul 2>&1
exit /b 0

:resolve_node
if exist "%BUNDLED_NODE%" (
  set "NODE_EXE=%BUNDLED_NODE%"
) else (
  where node >nul 2>&1
  if not errorlevel 1 (
    set "NODE_EXE=node"
  ) else (
    echo [ERROR] Node.js was not found.
    echo Install Node.js LTS, or run this on the Codex desktop machine.
    exit /b 1
  )
)
for /f "delims=" %%V in ('"%NODE_EXE%" -v 2^>nul') do echo [OK] Node.js %%V
exit /b 0

:wait_url
set "URL=%~1"
set "LABEL=%~2"
set "MAX=%~3"
for /L %%I in (1,1,%MAX%) do (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-WebRequest -Uri '%URL%' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500) { exit 0 } } catch {}; exit 1" >nul 2>&1
  if not errorlevel 1 (
    echo [OK] %LABEL% is ready.
    exit /b 0
  )
  timeout /t 1 /nobreak >nul
)
exit /b 1

:release_port
set "PORT=%~1"
set "FOUND_PORT=0"
for /f "tokens=5" %%A in ('netstat -ano ^| findstr /R /C:":%PORT% .*LISTENING"') do (
  set "FOUND_PORT=1"
  echo   Port %PORT% is used by PID %%A. Stopping it...
  taskkill /F /T /PID %%A >nul 2>&1
  if errorlevel 1 (
    echo   [WARN] Could not stop PID %%A. Close it manually if startup fails.
  ) else (
    echo   [OK] Stopped PID %%A.
  )
)
if "%FOUND_PORT%"=="0" echo   Port %PORT% is free.
exit /b 0

:backend_failed
echo [ERROR] Backend did not become ready. Check logs\backend.log and logs\backend.err.log.
goto :end_error

:canvas_failed
echo [ERROR] Canvas page did not become ready. Check logs\backend.log and logs\backend.err.log.
goto :end_error

:fail_cd
echo [ERROR] Could not enter the project directory: %APP_DIR%
goto :end_error

:end_error
echo.
echo Startup stopped. Fix the error above, then double-click this file again.
pause
exit /b 1
