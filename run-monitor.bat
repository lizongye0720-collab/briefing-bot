@echo off
chcp 65001 >nul
cd /d "%~dp0"
node event-monitor.js >> "%~dp0logs\monitor.log" 2>&1
