Option Explicit
Dim fs, shell, root, pythonPath, launcher
Set fs = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
root = fs.GetParentFolderName(WScript.ScriptFullName)
pythonPath = fs.BuildPath(root, ".venv\Scripts\pythonw.exe")
launcher = fs.BuildPath(root, "web-workspace\launch.pyw")
If Not fs.FileExists(pythonPath) Then
    MsgBox "Please install the project dependencies as described in README.md.", 48, "Math Learning Assistant"
    WScript.Quit 1
End If
shell.CurrentDirectory = root
shell.Run Chr(34) & pythonPath & Chr(34) & " " & Chr(34) & launcher & Chr(34), 0, False
