@echo off
set GENERIC_TIMEZONE=Europe/Warsaw
set WEBHOOK_URL=https://panel.bartnik-bartek.pl
set N8N_USER_FOLDER=C:\Users\ricky
set NODE_FUNCTION_ALLOW_BUILTIN=https,http,fs,path,os,crypto,url,querystring
set NODE_FUNCTION_ALLOW_EXTERNAL=*
set N8N_PATH=/n8n/
set N8N_SECURE_COOKIE=false
echo Starting n8n... >> C:\AI\panel\logs\n8n.log
"C:\Users\ricky\AppData\Roaming\npm\n8n.cmd" start >> C:\AI\panel\logs\n8n.log 2>&1
echo Exit code: %ERRORLEVEL% >> C:\AI\panel\logs\n8n.log
