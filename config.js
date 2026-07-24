// ============================================================
// briefing-bot 配置文件
// ============================================================

import { readFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

// 尝试读取 .env 文件（用于 Task Scheduler 无用户环境变量场景）
try {
  const envPath = join(__dirname, '.env');
  if (existsSync(envPath)) {
    const envContent = readFileSync(envPath, 'utf-8');
    for (const line of envContent.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim();
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
} catch (e) { /* ignore */ }

export default {
  // ------ 企业微信 / Server酱 ------
  // 推送通道: 'wecom' | 'serverchan'
  pushChannel: process.env.PUSH_CHANNEL || 'serverchan',

  // 企业微信 Webhook（pushChannel=wecom 时使用）
  wecomWebhook: process.env.WECOM_WEBHOOK_URL || '',

  // Server酱 SendKey（pushChannel=serverchan 时使用）
  // 免费注册: https://sct.ftqq.com/
  serverChanKey: process.env.SERVERCHAN_SENDKEY || '',

  // ------ AI 后端 ------
  // 云端 LLM API Key（OpenAI 兼容格式，DeepSeek / Groq 均可）
  // DeepSeek: https://platform.deepseek.com （国内直连）
  // Groq:    https://console.groq.com （需科学上网）
  llmApiKey: process.env.LLM_API_KEY || process.env.GROQ_API_KEY || '',
  llmBaseUrl: process.env.LLM_BASE_URL || 'https://api.deepseek.com',
  llmModel: process.env.LLM_MODEL || 'deepseek-v4-flash',
  // DeepSeek 首次注册送 500 万 token 免费额度
  // Flash: ¥1/百万token, Pro: ¥3/百万token
  ollamaUrl: process.env.OLLAMA_API_URL || 'http://localhost:11434',
  ollamaModel: process.env.OLLAMA_MODEL || 'llama3.1:8b',

  // ------ 推送控制 ------
  // 每天早报推送时间 (仅用于日志显示，实际调度靠 Windows Task Scheduler)
  briefTime: '07:00',

  // 事件监控间隔（分钟）
  alertIntervalMinutes: 20,

  // 每天最大预警条数
  maxAlertsPerDay: 3,

  // 早报去重窗口（小时）
  briefDedupHours: 24,

  // 事件去重窗口（天）
  alertDedupDays: 7,

  // ------ 数据源 ------
  // RSS 订阅源（直接请求，Node.js 无 CORS 限制）
  rssFeeds: {
    tech: [
      { name: 'Hacker News', url: 'https://hnrss.org/frontpage' },
      { name: 'TechCrunch', url: 'https://techcrunch.com/feed/' },
      { name: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/index' },
      { name: 'The Verge', url: 'https://www.theverge.com/rss/index.xml' },
      { name: 'Wired', url: 'https://www.wired.com/feed/rss' },
    ],
    finance: [
      { name: 'CNBC Top News', url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114' },
      { name: 'Reuters Business', url: 'https://www.reutersagency.com/feed/?taxonomy=best-sectors&post_type=best&best-sectors=business-finance' },
      { name: 'MarketWatch Top', url: 'https://feeds.content.dowjones.io/public/rss/mw_topstories' },
      { name: 'Bloomberg Markets', url: 'https://feeds.bloomberg.com/markets/news.rss' },
    ],
    ai: [
      { name: 'arXiv cs.AI', url: 'https://rss.arxiv.org/rss/cs.AI' },
      { name: 'OpenAI Blog', url: 'https://openai.com/blog/rss.xml' },
      { name: 'Anthropic Blog', url: 'https://www.anthropic.com/blog/rss.xml' },
      { name: 'Google AI Blog', url: 'https://blog.research.google/feeds/posts/default?alt=rss' },
    ],
    security: [
      { name: 'Krebs on Security', url: 'https://krebsonsecurity.com/feed/' },
      { name: 'The Hacker News', url: 'https://feeds.feedburner.com/TheHackersNews' },
    ],
  },

  // 加密货币 ID（CoinGecko）
  cryptoIds: ['bitcoin', 'ethereum', 'solana'],

  // ------ AI 分析 ------
  // Ollama 请求超时（毫秒）
  ollamaTimeout: 180000,

  // 早报摘要最大 token 数
  briefMaxTokens: 2048,

  // 事件分级最大 token 数
  alertMaxTokens: 512,

  // ------ 请求控制 ------
  // 外部请求超时（毫秒）
  fetchTimeout: 15000,

  // 请求间隔（避免被限流）
  fetchDelay: 500,

  // ------ 文件路径 ------
  stateFile: join(__dirname, 'state.json'),
  logDir: join(__dirname, 'logs'),
};
