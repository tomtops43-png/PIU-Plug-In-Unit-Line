@echo off
cd /d "%TEMP%"
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0setup.ps1" -Uninstall
