@echo off
cd /d "%~dp0"
if not exist "dist\index.html" (
  echo Building UI bundle...
  call npm run build
)
start "" "node_modules\.bin\electron.cmd" .
