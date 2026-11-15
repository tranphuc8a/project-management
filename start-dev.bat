@echo off
REM Double-click this file to start both the backend and frontend dev servers,
REM each in its own console window so you can see their logs separately.
cd /d "%~dp0"

start "Developer Workspace Portal - Backend" cmd /k "cd backend && npm run dev"
start "Developer Workspace Portal - Frontend" cmd /k "cd frontend && npm run dev"
