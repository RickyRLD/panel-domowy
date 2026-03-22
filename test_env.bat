@echo off
set N8N_USER_FOLDER=C:\Users\ricky
echo "|%N8N_USER_FOLDER%|" > C:\AI\panel\logs\env_test.txt
node -e "console.log('N8N_USER_FOLDER:', JSON.stringify(process.env.N8N_USER_FOLDER)); console.log('len:', process.env.N8N_USER_FOLDER ? process.env.N8N_USER_FOLDER.length : 0);" >> C:\AI\panel\logs\env_test.txt 2>&1
node -e "const os=require('os'); console.log('HOMEPATH:', JSON.stringify(process.env.HOMEPATH)); console.log('APPDATA:', JSON.stringify(process.env.APPDATA)); console.log('os.homedir:', JSON.stringify(os.homedir()));" >> C:\AI\panel\logs\env_test.txt 2>&1
node -e "
const n = require('C:/Users/ricky/AppData/Roaming/npm/node_modules/n8n/node_modules/n8n-core/dist/instance-settings/instance-settings.js');
" >> C:\AI\panel\logs\env_test.txt 2>&1
