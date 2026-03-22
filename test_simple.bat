@echo off
echo BAT_STARTED > C:\AI\panel\logs\bat_started.txt
set N8N_USER_FOLDER=C:\Users\ricky
node -e "console.log('USER_FOLDER:', JSON.stringify(process.env.N8N_USER_FOLDER));" >> C:\AI\panel\logs\bat_started.txt 2>&1
echo DONE >> C:\AI\panel\logs\bat_started.txt
