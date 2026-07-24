@echo off
chcp 65001 >nul
echo 删除 briefing-bot 计划任务...
schtasks /delete /tn "BriefingBot-Morning" /f 2>nul && echo [OK] 已删除早报任务 || echo [跳过] 早报任务不存在
schtasks /delete /tn "BriefingBot-Monitor" /f 2>nul && echo [OK] 已删除监控任务 || echo [跳过] 监控任务不存在
echo 完成。
pause
