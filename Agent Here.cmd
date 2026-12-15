@echo off
setlocal
cd /d "%~dp0"
if not defined PORT set PORT=4317
if not exist "node_modules\zod\package.json" (
  echo Run npm ci in the Agent Here directory first.
  pause
  exit /b 1
)
echo Agent Here - http://127.0.0.1:%PORT%/
echo Keep this window open. Press Ctrl+C to stop.
node src/http.js
if errorlevel 1 pause

