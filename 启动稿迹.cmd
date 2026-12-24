@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
node.exe launcher.mjs %1
if errorlevel 1 (
  pause
  exit /b 1
)
