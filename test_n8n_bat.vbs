Set WshShell = CreateObject("WScript.Shell")
WshShell.Run "cmd /c ""C:\AI\panel\test_n8n_bat.bat""", 0, False
WScript.Quit
