@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul

cd /d "%~dp0"

echo ============================================================
echo   NTPEXION - Khoi dong may chu Production (Windows + XAMPP)
echo ============================================================

where node >nul 2>nul
if errorlevel 1 (
    echo [LOI] Khong tim thay Node.js trong PATH.
    echo Vui long cai dat Node.js 22 LTS tai: https://nodejs.org/
    pause
    exit /b 1
)

for /f "delims=" %%V in ('node -p "process.versions.node"') do set "NODE_VER=%%V"
for /f "delims=." %%M in ("%NODE_VER%") do set "NODE_MAJOR=%%M"

echo [INFO] Phien ban Node.js hien tai: v%NODE_VER%
if %NODE_MAJOR% LSS 22 (
    echo [CANH BAO] Khuyen nghi dung Node.js 22 LTS ^(hien tai la v%NODE_VER%^).
    echo Neu gap loi native voi better-sqlite3, hay cai Node.js 22 LTS.
)

if not exist ".env" (
    echo [CANH BAO] Chua tim thay tep .env.
    if exist ".env.example" (
        echo Hay sao chep .env.example thanh .env, dien SESSION_SECRET va DB_PATH truoc khi chay that.
    )
    echo.
)

if not exist "node_modules" (
    echo [INFO] Chua co thu muc node_modules. Dang cai dat dependencies production...
    call npm install --omit=dev
    if errorlevel 1 (
        echo.
        echo [LOI] Cai dat node_modules that bai!
        echo Neu loi lien quan den better-sqlite3 tren Windows:
        echo   1. Kiem tra dang dung Node.js 22 LTS ^(ban 64-bit^) de tai file binary dung san.
        echo   2. Hoac cai Visual Studio Build Tools ^(Desktop development with C++^) va Python 3.
        echo Xem chi tiet trong file DEPLOY_XAMPP.md.
        pause
        exit /b 1
    )
)

if not exist "dist\index.html" (
    echo [INFO] Chua co ban build frontend ^(dist\index.html^). Dang kiem tra de build...
    if exist "node_modules\.bin\vite.cmd" (
        call npm run build
        if errorlevel 1 (
            echo [LOI] Build that bai! Vui long kiem tra lai loi o tren.
            pause
            exit /b 1
        )
    ) else (
        echo [LOI] Thieu thu muc dist\. Hay chay "npm install && npm run build" tren may build hoac tai day.
        pause
        exit /b 1
    )
)

if not exist "dist-server\server.js" (
    echo [INFO] Chua co file dist-server\server.js. Dang build server...
    if exist "node_modules\.bin\esbuild.cmd" (
        call npm run build:server
        if errorlevel 1 (
            echo [LOI] Build server that bai!
            pause
            exit /b 1
        )
    ) else (
        echo [LOI] Thieu file dist-server\server.js. Hay chay "npm run build" truoc khi chay start.bat.
        pause
        exit /b 1
    )
)

if not defined NODE_ENV set "NODE_ENV=production"

echo [INFO] Dang khoi dong may chu bang Node thuan ^(node dist-server\server.js^)...
echo [INFO] Nhan Ctrl+C de dung may chu.
echo.

node dist-server\server.js
set "EXIT_CODE=%ERRORLEVEL%"

if not "%EXIT_CODE%"=="0" (
    echo.
    echo [LOI] May chu dung dot ngot voi ma loi %EXIT_CODE%.
    echo Hay kiem tra lai tep .env ^(PORT, DB_PATH, SESSION_SECRET^) hoac xem muc Xu ly su co trong DEPLOY_XAMPP.md.
    pause
)

exit /b %EXIT_CODE%
