Set WshShell = CreateObject("WScript.Shell")
WshShell.Run "cmd /c set N8N_USER_FOLDER=C:\Users\ricky && ""C:\AI\panel\test_vars.bat""", 0, True
WScript.Quit
