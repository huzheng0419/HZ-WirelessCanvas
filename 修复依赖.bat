@echo off
setlocal EnableExtensions
chcp 65001 >nul

set "APP_DIR=%~dp0"
cd /d "%APP_DIR%" || goto :fail_cd

echo ==================================================
echo RUIJIANG Canvas - 依赖修复工具
echo ==================================================
echo Project: %CD%
echo.

echo [1/4] 检查 Node.js...
where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js 未找到，请先安装 Node.js LTS
    pause
    exit /b 1
)
for /f "delims=" %%V in ('node -v') do echo [OK] Node.js %%V

echo.
echo [2/4] 检查包管理器...
where pnpm >nul 2>&1
if not errorlevel 1 (
    set "PKG_MGR=pnpm"
    echo [OK] 找到 pnpm
) else (
    set "PKG_MGR=npm"
    echo [OK] 使用 npm
)

echo.
echo [3/4] 删除损坏的 node_modules...
if exist "node_modules" (
    echo   正在删除 node_modules...
    rmdir /s /q "node_modules" 2>nul
    if exist "node_modules" (
        echo [WARN] 部分文件删除失败，尝试继续...
    ) else (
        echo [OK] node_modules 已删除
    )
) else (
    echo [OK] node_modules 不存在，跳过
)

if exist "backend\node_modules" (
    echo   正在删除 backend\node_modules...
    rmdir /s /q "backend\node_modules" 2>nul
    if exist "backend\node_modules" (
        echo [WARN] 部分文件删除失败，尝试继续...
    ) else (
        echo [OK] backend\node_modules 已删除
    )
)

echo.
echo [4/4] 重新安装依赖...
echo   使用 %PKG_MGR% install...
if "%PKG_MGR%"=="pnpm" (
    pnpm install --shamefully-hoist
) else (
    npm install
)
if errorlevel 1 (
    echo.
    echo [ERROR] 依赖安装失败！
    echo 请检查网络连接，或手动删除 node_modules 后重试。
    pause
    exit /b 1
)
echo [OK] 依赖安装完成

echo.
echo ==================================================
echo 修复完成！
echo ==================================================
echo.
echo 启动开发模式: 双击 start-dev.bat
echo 启动生产模式: 双击 启动画布.bat
echo.
pause
exit /b 0

:fail_cd
echo [ERROR] 无法进入项目目录: %APP_DIR%
pause
exit /b 1
