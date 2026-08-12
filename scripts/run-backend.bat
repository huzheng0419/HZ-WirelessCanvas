@echo off
chcp 65001 >nul
cd /d "%T8_APP_DIR%backend"
"%T8_NODE_EXE%" --require "%T8_APP_DIR%scripts\proxy-compat-patch.cjs" "%T8_APP_DIR%backend\src\server.js"
echo.
echo Backend stopped.
if /I not "%T8_BACKGROUND%"=="1" pause
