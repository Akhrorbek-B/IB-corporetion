@echo off
chcp 65001 >nul
title IBcorporation IAM Lab
cd /d "%~dp0"
if not exist node_modules (
  echo Kutubxonalar o'rnatilmoqda...
  call npm install --no-audit --no-fund
)
start "" http://localhost:3000/monitor
node server.js
pause
