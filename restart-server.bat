@echo off
taskkill /F /IM node.exe >nul 2>&1
timeout /t 2 /nobreak >nul
cd /d C:\AI\panel
start "" /B node server.js >nul 2>&1
