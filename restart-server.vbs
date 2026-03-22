Set sh = CreateObject("WScript.Shell")
sh.Run "taskkill /F /IM node.exe", 0, True
sh.Run "cmd /c timeout /t 2 /nobreak >nul", 0, True
sh.Run "cmd /c node C:\AI\panel\server.js >>C:\AI\panel\logs\panel.log 2>&1", 0, False
WScript.Sleep 3000
sh.Run "cmd /c ""C:\AI\panel\autostart.bat""", 0, False
