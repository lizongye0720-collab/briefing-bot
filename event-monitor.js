// ============================================================
// event-monitor.js — 事件监控入口
// 每 20 分钟触发一次，抓取新闻 → AI 分级 → 重大事件推送
// ============================================================

import { readFileSync, writeFileSync } from 'fs';
import { fetchAllRSS } from './fetcher.js';
import { classifyEvents, generateAlertSummary } from './analyzer.js';
import { sendMarkdown } from './pusher.js';
import config from './config.js';

// ------ 状态管理 ------

function loadState() {
  try {
    const raw = readFileSync(config.stateFile, 'utf-8');
    return JSON.parse(raw);
  } catch (e) {
    return { version: 1, lastBriefDate: null, briefHistory: {}, seenAlerts: {}, alertCountToday: 0, alertDate: null };
  }
}

function saveState(state) {
  try {
    writeFileSync(config.stateFile, JSON.stringify(state, null, 2), 'utf-8');
  } catch (e) {
    console.error('[monitor] 无法保存状态:', e.message);
  }
}

function log(msg) {
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  console.log(`[${ts}] [monitor] ${msg}`);
}

// ------ 关键词语法匹配（作为 Ollama 的补充/降级） ------

const CRITICAL_KEYWORDS = [
  'critical vulnerability', 'zero-day', 'zero day', 'ransomware attack',
  'market crash', 'stock market crash', 'circuit breaker',
  'cyber attack on', 'supply chain attack', 'nation-state attack',
  'data breach', 'billions stolen', 'bank run',
  'emergency patch', 'actively exploited',
];

const HIGH_KEYWORDS = [
  'security vulnerability', 'cve-', 'exploit released',
  'market selloff', 'market plunge', 'dow drops', 'nasdaq drops',
  'rate hike', 'rate cut', 'recession', 'inflation surge',
  'major outage', 'global outage', 'aws outage', 'cloudflare outage',
  'sanctions', 'trade war', 'export controls',
  'acquisition', 'merger', 'bankruptcy',
  'recall', 'investigation', 'fine', 'lawsuit',
];

function keywordMatch(article) {
  // arXiv 论文不用关键词匹配（由 AI 判断）
  if (article.source && article.source.toLowerCase().includes('arxiv')) return null;

  const text = `${article.title} ${article.description}`.toLowerCase();
  for (const kw of CRITICAL_KEYWORDS) {
    if (text.includes(kw)) return 'critical';
  }
  for (const kw of HIGH_KEYWORDS) {
    if (text.includes(kw)) return 'high';
  }
  return null;
}

// ------ 主流程 ------

async function main() {
  log('========== 事件监控 ==========');

  const state = loadState();
  const today = new Date().toISOString().slice(0, 10);

  // 重置每日计数
  if (state.alertDate !== today) {
    state.alertDate = today;
    state.alertCountToday = 0;
  }

  // 每日预警上限
  if (state.alertCountToday >= config.maxAlertsPerDay) {
    log(`今日预警已达上限 (${config.maxAlertsPerDay}条)，跳过`);
    return;
  }

  log('抓取最新新闻...');
  const rssData = await fetchAllRSS(['tech', 'finance', 'security', 'ai']);

  if (rssData.articles.length === 0) {
    log('未抓取到新闻，跳过');
    return;
  }

  log(`获取 ${rssData.articles.length} 篇文章`);

  // 过滤已处理的文章（去重）
  const fresh = rssData.articles.filter(a => {
    const seen = state.seenAlerts[a.dedupHash];
    if (!seen) return true;
    const cutoff = Date.now() - config.alertDedupDays * 86400 * 1000;
    return seen < cutoff;
  });

  if (fresh.length === 0) {
    log('没有新文章，跳过');
    return;
  }

  log(`其中 ${fresh.length} 篇未见过`);

  // 先用关键词快速筛选
  const keywordAlerts = fresh.filter(a => keywordMatch(a) !== null);
  if (keywordAlerts.length > 0) {
    log(`关键词匹配到 ${keywordAlerts.length} 条潜在预警`);
  }

  // 用 AI 分类（取最新的前 15 条）
  const toClassify = fresh.slice(0, 15);
  let aiAlerts = [];

  try {
    log('调用 Ollama 进行事件分级...');
    aiAlerts = await classifyEvents(toClassify);
    log(`AI 判定 ${aiAlerts.length} 条需要预警`);
  } catch (e) {
    log(`AI 分级失败: ${e.message}，使用关键词结果`);
  }

  // 合并 AI 和关键词结果（去重）
  const allAlerts = [...aiAlerts];
  const aiTitles = new Set(aiAlerts.map(a => a.dedupHash));
  for (const a of keywordAlerts) {
    if (!aiTitles.has(a.dedupHash)) {
      allAlerts.push({ ...a, severity: keywordMatch(a), reason: '关键词匹配' });
    }
  }

  if (allAlerts.length === 0) {
    log('无预警事件');
    // 更新 seenAlerts（标记已处理）
    for (const a of fresh.slice(0, 15)) {
      state.seenAlerts[a.dedupHash] = Date.now();
    }
    saveState(state);
    log('========== 监控结束 ==========');
    return;
  }

  // 限制推送数量
  const remaining = config.maxAlertsPerDay - state.alertCountToday;
  const toPush = allAlerts
    .sort((a, b) => {
      const order = { critical: 0, high: 1, medium: 2, low: 3 };
      return (order[a.severity] || 9) - (order[b.severity] || 9);
    })
    .slice(0, remaining);

  log(`准备推送 ${toPush.length} 条预警`);

  for (const event of toPush) {
    const summary = await generateAlertSummary(event);
    const emoji = event.severity === 'critical' ? '🔴' : '🟠';
    const levelLabel = event.severity === 'critical' ? '严重' : '重要';

    const message = [
      `${emoji} **重大事件预警**`,
      '━━━━━━━━━━━━━━━━━━━━',
      `**${event.source}** | ${levelLabel}预警`,
      '',
      `📝 ${summary}`,
      '',
      `🔗 [查看原文](${event.link})`,
      event.reason ? `💡 ${event.reason}` : '',
      '━━━━━━━━━━━━━━━━━━━━',
      `⏰ ${new Date().toLocaleString('zh-CN')}`,
      `📊 今日第 ${state.alertCountToday + 1}/${config.maxAlertsPerDay} 条`,
    ].filter(Boolean).join('\n');

    log(`推送: [${event.severity}] ${event.title?.slice(0, 50)}...`);
    const result = await sendMarkdown(message);

    if (result.ok) {
      state.alertCountToday++;
      log(`✅ 推送成功 (今日累计: ${state.alertCountToday})`);
    } else {
      log(`❌ 推送失败: ${result.error}`);
    }

    // 标记已处理
    state.seenAlerts[event.dedupHash] = Date.now();
  }

  // 标记所有已处理文章
  for (const a of fresh.slice(0, 15)) {
    state.seenAlerts[a.dedupHash] = Date.now();
  }

  // 清理过期记录
  const cutoff = Date.now() - config.alertDedupDays * 86400 * 1000;
  for (const [hash, ts] of Object.entries(state.seenAlerts)) {
    if (ts < cutoff) delete state.seenAlerts[hash];
  }

  saveState(state);
  log('========== 监控结束 ==========');
}

main().catch(e => {
  console.error('[monitor] 严重错误:', e);
  process.exit(1);
});
