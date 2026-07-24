# briefing-bot — 个人情报推送系统

每天早上 7:00 推送 AI 摘要早报到微信，重大事件实时预警。
**关机也能跑** — 基于 GitHub Actions + Groq 云端 AI。

## 一键部署（5 分钟）

### 1. 获取两个免费 Key

| Key | 去哪拿 | 免费额度 |
|-----|--------|----------|
| **Server酱 SendKey** | https://sct.ftqq.com/ 微信扫码 | 免费 |
| **Groq API Key** | https://console.groq.com → API Keys | 14,400次/天 |

### 2. 推送到 GitHub

```bash
git init
git add -A
git commit -m "briefing-bot v1"
git branch -M main
git remote add origin https://github.com/你的用户名/briefing-bot.git
git push -u origin main
```

### 3. 在 GitHub 设置 Secrets

仓库 → Settings → Secrets and variables → Actions → New repository secret：

| Name | Value |
|------|-------|
| `GROQ_API_KEY` | gsk_xxx（第 1 步拿到的） |
| `SERVERCHAN_SENDKEY` | SCTxxx（第 1 步拿到的） |

### 4. 测试

仓库 → Actions → Daily Briefing → Run workflow

30 秒后微信收到第一条早报。

## 本地运行

需要 Ollama 本地运行：
```bash
node morning-brief.js    # 立即推送早报
node event-monitor.js    # 检查重大事件
```
