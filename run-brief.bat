@echo off
chcp 65001 >nul
cd /d "%~dp0"
node morning-brief.js >> "%~dp0logs\brief.log" 2>&1
