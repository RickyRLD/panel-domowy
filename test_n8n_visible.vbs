Set WshShell = CreateObject("WScript.Shell")
WshShell.Run "cmd /k ""C:\AI\panel\autostart.bat""", 1, False
WScript.Quit
