@echo off
set "APP_DIR=D:\T8-penguin-canvas-main2\T8-penguin-canvas-main2\"
set "NODE_EXE=C:\Users\Windows\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
cd /d "%APP_DIR%backend"
"%NODE_EXE%" --require "%APP_DIR%scripts\proxy-compat-patch.cjs" "%APP_DIR%backend\src\server.js" >> "%APP_DIR%tmp\backend-task.out.log" 2>> "%APP_DIR%tmp\backend-task.err.log"
