Set WshShell = CreateObject("WScript.Shell")
WshShell.Run "cmd /c ""C:\AI\panel\test_simple.bat""", 0, True
WScript.Quit
