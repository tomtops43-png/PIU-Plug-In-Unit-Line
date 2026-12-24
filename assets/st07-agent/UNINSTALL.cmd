@echo off
cd /d "%TEMP%"
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0install.ps1" -Uninstall
