@echo off
cd /d "C:\Users\ivanc\Desktop\Server agent\files"

echo.
echo ═══════════════════════════════════════
echo  ORCHID v2 - Multi-Agent Orchestrator
echo ═══════════════════════════════════════
echo.

:: Buscar y matar proceso en puerto 3001
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":3001" ^| findstr "LISTENING"') do (
    echo Matando proceso existente PID %%a...
    taskkill /PID %%a /F >nul 2>&1
)

timeout /t 2 /nobreak >nul

echo Iniciando servidor ORCHID en puerto 3001...
start /B node server.js

timeout /t 3 /nobreak >nul

echo Abriendo UI en navegador...
start http://localhost:3001

echo.
echo ═══════════════════════════════════════
echo  ORCHID corriendo en http://localhost:3001
echo  Los logs se guardan en orchid-debug.log
echo ═══════════════════════════════════════
echo.
echo Presiona cualquier tecla para salir...
pause >nul