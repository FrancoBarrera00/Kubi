@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Kubi - Tus asistentes de IA 3D
color 0B

echo.
echo  ========================================
echo           BIENVENIDO A KUBI 3D
echo  ========================================
echo.

:: 1. Verificar si Node.js esta instalado
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo  [!] Falta instalar Node.js para poder abrir Kubi.
    echo.
    echo  Es gratis y se instala en 1 minuto - Siguiente, Siguiente, Finalizar.
    echo  Abriendo la pagina oficial de descarga...
    start "" "https://nodejs.org/es"
    echo.
    echo  Cuando termines de instalarlo, cerra esta ventana y volve a abrir ABRIR_KUBI.bat.
    pause
    exit /b
)

:: 2. Crear .env si no existe
if not exist ".env" (
    if exist ".env.example" (
        copy ".env.example" ".env" >nul
    )
)

:: 3. Instalar dependencias solo la primera vez
if not exist "dashboard\node_modules" (
    echo  [*] Primera vez abriendo Kubi... preparando todo.
    echo      Esto tarda solo 1 o 2 minutos, espera un momento...
    echo.
    call npm run monitor:install
    if %errorlevel% neq 0 (
        echo.
        echo  [X] Hubo un problema al instalar. Revisa tu conexion a internet e intenta de nuevo.
        pause
        exit /b
    )
    echo.
    echo  [OK] Listo, instalacion terminada.
)

:: 4. Levantar Kubi (Vite abre el navegador automaticamente)
echo  [*] Iniciando Kubi...
echo  [*] Se va a abrir en tu navegador en unos segundos.
echo  [*] Deja esta ventana abierta mientras uses Kubi (podes minimizarla).
echo.
call npm run monitor
pause