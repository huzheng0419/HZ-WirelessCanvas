@echo off
setlocal EnableExtensions
chcp 65001 >nul

set "APP_DIR=%~dp0"
title RUIJIANG Canvas Launcher
cd /d "%APP_DIR%" || goto :fail

echo ==================================================
echo RUIJIANG Canvas Launcher
echo ==================================================
echo Starting backend and web page...
echo.

call "%APP_DIR%launch-canvas.bat" %*
set "LAUNCH_EXIT=%ERRORLEVEL%"

if not "%LAUNCH_EXIT%"=="0" goto :failed
exit /b 0

:fail
echo [ERROR] Could not open the project directory.
pause
exit /b 1

:failed
echo.
echo [ERROR] Canvas startup failed. Check the message above and the log files.
pause
exit /b %LAUNCH_EXIT%
