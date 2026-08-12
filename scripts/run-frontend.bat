@echo off
chcp 65001 >nul
cd /d "%T8_APP_DIR%"
"%T8_NODE_EXE%" "%T8_APP_DIR%node_modules\vite\bin\vite.js" --host 127.0.0.1 --port 11422 --strictPort --configLoader runner
echo.
echo Frontend stopped.
pause
