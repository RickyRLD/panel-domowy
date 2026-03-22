@echo off
set GENERIC_TIMEZONE=Europe/Warsaw
set WEBHOOK_URL=https://feodal-unenigmatic-ewa.ngrok-free.dev
set N8N_USER_FOLDER=C:\Users\ricky
set NODE_FUNCTION_ALLOW_BUILTIN=https,http,fs,path,os,crypto,url,querystring
set NODE_FUNCTION_ALLOW_EXTERNAL=*
echo Starting n8n... >> C:\AI\panel\logs\n8n_test.txt
"C:\Users\ricky\AppData\Roaming\npm\n8n.cmd" start >> C:\AI\panel\logs\n8n_test.txt 2>&1
echo Exit code: %ERRORLEVEL% >> C:\AI\panel\logs\n8n_test.txt
