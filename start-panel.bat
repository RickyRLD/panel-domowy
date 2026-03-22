@echo off
title Panel Domowy - Server
echo.
echo  ╔══════════════════════════════════════╗
echo  ║       Panel Domowy - Restart         ║
echo  ╚══════════════════════════════════════╝
echo.

:: Zabij istniejacy proces na porcie 8080
echo [1/3] Zatrzymywanie starego serwera...
for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr ":8080 "') do (
    taskkill /f /pid %%a >nul 2>&1
)
timeout /t 2 /nobreak >nul

:: Zabij ComfyUI jesli chodzi
echo [2/3] Zatrzymywanie ComfyUI (jesli uruchomione)...
for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr ":8000 "') do taskkill /f /pid %%a >nul 2>&1
for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr ":8188 "') do taskkill /f /pid %%a >nul 2>&1
timeout /t 1 /nobreak >nul

:: Uruchom panel server
echo [3/3] Uruchamianie Panel Domowy...
node C:\AI\panel\server.js
