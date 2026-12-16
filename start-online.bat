@echo off
chcp 65001 >nul
title IBcorporation — ONLINE rejim
cd /d "%~dp0"
if not exist node_modules (
  echo Kutubxonalar o'rnatilmoqda...
  call npm install --no-audit --no-fund
)
if not exist cloudflared.exe (
  echo cloudflared.exe topilmadi! Uni loyiha papkasiga qo'ying.
  pause
  exit /b
)
node online.js
pause
