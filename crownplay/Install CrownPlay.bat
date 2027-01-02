@echo off
setlocal EnableExtensions
title Install CrownPlay
cd /d "%~dp0"
rem Creates a CrownPlay desktop shortcut. Put this file in the same folder as CrownPlay-1.0.9-signed-win.zip (or the extracted CrownPlay folder), then double-click it. The signed exe is not modified.
set "EXE="
for /r "%~dp0" %%F in (CrownPlay*.exe) do if not defined EXE set "EXE=%%F"
if not defined EXE if exist "%~dp0CrownPlay-1.0.9-signed-win.zip" powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -LiteralPath '%~dp0CrownPlay-1.0.9-signed-win.zip' -DestinationPath '%~dp0CrownPlay' -Force"
for /r "%~dp0" %%F in (CrownPlay*.exe) do if not defined EXE set "EXE=%%F"
if not defined EXE (
  echo CrownPlay.exe was not found next to this installer.
  echo Download CrownPlay-1.0.9-signed-win.zip into this same folder and run this file again.
  pause
  exit /b 1
)
for %%I in ("%EXE%") do set "EXEDIR=%%~dpI"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([IO.Path]::Combine([Environment]::GetFolderPath('Desktop'),'CrownPlay.lnk'));$s.TargetPath=$env:EXE;$s.WorkingDirectory=$env:EXEDIR;$s.IconLocation=$env:EXE;$s.Description='CrownPlay';$s.Save()"
if errorlevel 1 (
  echo Could not create the desktop shortcut.
  pause
  exit /b 1
)
echo CrownPlay desktop shortcut created.
pause
