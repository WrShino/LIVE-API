@echo off
cd /d "%~dp0"
if not exist node_modules call npm install
set DEV_LOGIN=1
set OPEN=1
call npm start
pause
