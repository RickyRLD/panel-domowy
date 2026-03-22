@echo off
node -e "console.log('N8N_USER_FOLDER:', JSON.stringify(process.env.N8N_USER_FOLDER)); console.log('USERPROFILE:', JSON.stringify(process.env.USERPROFILE)); console.log('join:', require('path').join(process.env.N8N_USER_FOLDER||process.env.USERPROFILE, '.n8n'));" > C:\AI\panel\logs\vars_test.txt 2>&1
