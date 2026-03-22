Set WshShell = CreateObject("WScript.Shell")
WshShell.Run "cmd /c ""C:\AI\panel\test_env.bat""", 0, True
WScript.Quit
