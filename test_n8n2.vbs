Set WshShell = CreateObject("WScript.Shell")
WshShell.Run "cmd /c set N8N_USER_FOLDER=C:\Users\ricky && set GENERIC_TIMEZONE=Europe/Warsaw && set NODE_FUNCTION_ALLOW_BUILTIN=https,http,fs,path,os,crypto,url,querystring && set NODE_FUNCTION_ALLOW_EXTERNAL=* && ""C:\Users\ricky\AppData\Roaming\npm\n8n.cmd"" start >> ""C:\AI\panel\logs\n8n.log"" 2>> ""C:\AI\panel\logs\n8n_err.log""", 0, False
WScript.Quit
