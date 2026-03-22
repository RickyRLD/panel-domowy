Set WshShell = CreateObject("WScript.Shell")
WshShell.Run "cmd /c ""C:\AI\panel\autostart.bat""", 0, False
WScript.Quit
