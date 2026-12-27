@echo off
echo ============================================
echo   My Business Doctor v6.11 - Setup
echo ============================================
echo.
rem Node.js 22.12 or newer is required (Electron 45, electron-builder 26)
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)"
if errorlevel 1 (
  echo [ERROR] Node.js 22.12 or newer is required. Current version:
  node -v
  echo Please install the LTS version from https://nodejs.org and run this again.
  pause
  exit /b 1
)
echo Installing dependencies...
call npm install
echo.
echo Setup complete! Run: npm start
pause
