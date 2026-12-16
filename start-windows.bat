@echo off
REM Aegis CRM - one-click local launcher for Windows. Requires Node.js 22.5 or newer (https://nodejs.org).
setlocal
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Install the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODEMAJOR=%%v
if %NODEMAJOR% LSS 22 (echo Node.js 22.5 or newer is required. You have: & node -v & pause & exit /b 1)
if not exist node_modules (echo Installing dependencies... & call npm install || (pause & exit /b 1))
if not exist web\dist\index.html (echo Building the web app... & call npm run build || (pause & exit /b 1))
echo.
echo Aegis CRM is starting at http://localhost:8080
echo   Client app:       workspace margalla / sara@margalla.demo / Demo#2026pass
echo   Provider console: admin@aegis-crm.dev / Provider#2026
echo Close this window to stop the server.
echo.
start "" http://localhost:8080
node --no-warnings server/index.js
pause
