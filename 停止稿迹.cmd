@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
node.exe launcher.mjs --stop
if errorlevel 1 (
  pause
  exit /b 1
)
