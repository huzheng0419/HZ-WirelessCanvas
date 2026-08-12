@echo off
setlocal EnableExtensions
chcp 65001 >nul

set "APP_DIR=%~dp0"
cd /d "%APP_DIR%" || goto :fail_cd

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%APP_DIR%scripts\run-canvas.ps1" %*
exit /b %ERRORLEVEL%

:fail_cd
echo [ERROR] Could not enter the project directory: %APP_DIR%
pause
exit /b 1
