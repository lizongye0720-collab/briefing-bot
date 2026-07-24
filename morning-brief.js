// ============================================================
// morning-brief.js — 早报入口
// 每天早上触发一次，抓取新闻 → AI 分析 → 推送到企业微信
// ============================================================

import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from 'fs';
import { fetchAllRSS, fetchCryptoPrices, fetchGithubTrending } from './fetcher.js';
import { generateMorningBrief } from './analyzer.js';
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
    console.error('[brief] 无法保存状态:', e.message);
  }
}

function ensureLogDir() {
  if (!existsSync(config.logDir)) {
    mkdirSync(config.logDir, { recursive: true });
  }
}

function log(msg) {
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const line = `[${ts}] [brief] ${msg}`;
  console.log(line);
  try {
    ensureLogDir();
    appendFileSync(config.logDir + 'brief.log', line + '\n', 'utf-8');
  } catch (e) { /* ignore */ }
}

// ------ 主流程 ------

async function main() {
  log('========== 早报任务启动 ==========');

  const state = loadState();

  // 检查今天是否已经推送
  const today = new Date().toISOString().slice(0, 10);
  if (state.lastBriefDate === today) {
    log(`今天(${today})已推送过，跳过`);
    return;
  }

  log('开始抓取新闻数据...');

  // 并行抓取（但内部 RSS 是串行的）
  const [rssData, crypto, trending] = await Promise.allSettled([
    fetchAllRSS(['tech', 'finance', 'ai', 'security']),
    fetchCryptoPrices(),
    fetchGithubTrending(),
  ]);

  const data = {
    techArticles: rssData.status === 'fulfilled'
      ? rssData.value.articles.filter(a => a.category === 'tech')
      : [],
    financeArticles: rssData.status === 'fulfilled'
      ? rssData.value.articles.filter(a => a.category === 'finance')
      : [],
    aiArticles: rssData.status === 'fulfilled'
      ? rssData.value.articles.filter(a => a.category === 'ai')
      : [],
    securityArticles: rssData.status === 'fulfilled'
      ? rssData.value.articles.filter(a => a.category === 'security')
      : [],
    crypto: crypto.status === 'fulfilled' ? crypto.value : { error: '抓取失败' },
    trending: trending.status === 'fulfilled' ? trending.value : [],
    sourcesCount: rssData.status === 'fulfilled' ? rssData.value.sources : [],
  };

  const totalArticles = data.techArticles.length + data.financeArticles.length
    + data.aiArticles.length + data.securityArticles.length;

  log(`数据抓取完成: ${totalArticles} 篇文章 (科技${data.techArticles.length} 金融${data.financeArticles.length} AI${data.aiArticles.length} 安全${data.securityArticles.length})`);

  if (data.crypto && !data.crypto.error) {
    const btc = data.crypto.bitcoin;
    if (btc) log(`BTC: $${btc.price?.toLocaleString()} (24h: ${btc.change24h?.toFixed(2)}%)`);
  }

  if (data.trending.length > 0) {
    log(`GitHub Trending: ${data.trending.length} 个项目`);
  }

  if (totalArticles === 0) {
    log('⚠️ 未抓取到任何文章，跳过推送');
    return;
  }

  log('调用 Ollama 生成早报摘要...');
  const briefing = await generateMorningBrief(data);
  log(`早报生成完成 (${briefing.length} 字符)`);

  log('推送到企业微信...');
  const result = await sendMarkdown(briefing);

  if (result.ok) {
    log('✅ 早报推送成功！');
  } else {
    log(`❌ 推送失败: ${result.error}`);
  }

  // 无论推送成功与否，都标记已处理（避免反复重试）
  state.lastBriefDate = today;
  const allArticles = [...data.techArticles, ...data.financeArticles, ...data.aiArticles, ...data.securityArticles];
  const cutoff = Date.now() - config.briefDedupHours * 3600 * 1000;
  for (const a of allArticles) {
    state.briefHistory[a.dedupHash] = Date.now();
  }
  // 清理过期历史
  for (const [hash, ts] of Object.entries(state.briefHistory)) {
    if (ts < cutoff) delete state.briefHistory[hash];
  }
  saveState(state);

  log('========== 早报任务结束 ==========');
}

main().catch(e => {
  console.error('[brief] 严重错误:', e);
  process.exit(1);
});
