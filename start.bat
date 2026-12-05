@echo off
setlocal
chcp 65001 >nul
title Developer Workspace Portal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [loi] Khong tim thay Node.js ^(can ^>= 22.13^). Cai tai https://nodejs.org roi chay lai.
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo [setup] Chua co node_modules - dang chay npm install ^(chi lan dau^)...
  call npm install
  if errorlevel 1 (
    echo [loi] npm install that bai.
    pause
    exit /b 1
  )
)

call npm run start -- %*
set "CODE=%errorlevel%"
echo.
echo Da dung ^(ma thoat %CODE%^). Nhan phim bat ky de dong cua so.
pause >nul
exit /b %CODE%
