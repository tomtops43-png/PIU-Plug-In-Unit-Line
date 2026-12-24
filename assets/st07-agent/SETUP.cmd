@echo off
if not exist "%~dp0files\config.json" (
  echo.
  echo  Please extract the ZIP first: right click the ZIP file, choose "Extract All", then open SETUP again.
  echo.
  pause
  exit /b 1
)
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0files\install.ps1"
if errorlevel 1 pause
