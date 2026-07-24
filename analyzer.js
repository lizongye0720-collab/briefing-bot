// ============================================================
// analyzer.js — AI 分析层
// 双后端：Groq (云端/GitHub Actions) + Ollama (本地)
// Prompt 优化参考: prompts.chat + awesome-chatgpt-prompts-zh
// ============================================================

import config from './config.js';

// ------ 自动选择后端 ------

function usingCloudLLM() {
  return !!(process.env.LLM_API_KEY || process.env.GROQ_API_KEY || config.llmApiKey);
}

// ------ AI Chat 调用 ------

/**
 * 通用 Chat（有 Key 用云端 LLM，否则用 Ollama）
 */
async function aiChat(systemPrompt, userPrompt, maxTokens = 1024, opts = {}) {
  if (usingCloudLLM()) {
    return openaiChat(systemPrompt, userPrompt, maxTokens, opts);
  }
  return ollamaChat(systemPrompt, userPrompt, maxTokens, opts);
}

/** Ollama Chat */
async function ollamaChat(systemPrompt, userPrompt, maxTokens = 1024, opts = {}) {
  const body = {
    model: config.ollamaModel,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    stream: false,
    options: {
      temperature: opts.temperature ?? 0.3,
      num_predict: maxTokens,
    },
  };

  if (opts.jsonMode) body.format = 'json';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.ollamaTimeout);

  try {
    const res = await fetch(`${config.ollamaUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
    const data = await res.json();
    return data.message?.content || '';
  } finally {
    clearTimeout(timer);
  }
}

/** OpenAI 兼容 Chat（DeepSeek / Groq 等） */
async function openaiChat(systemPrompt, userPrompt, maxTokens = 1024, opts = {}) {
  const apiKey = process.env.LLM_API_KEY || process.env.GROQ_API_KEY || config.llmApiKey;
  const baseUrl = config.llmBaseUrl.replace(/\/$/, '');
  const model = config.llmModel;

  const body = {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature: opts.temperature ?? 0.3,
    max_tokens: maxTokens,
  };

  if (opts.jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.ollamaTimeout);

  try {
    const url = `${baseUrl}/v1/chat/completions`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const err = await res.text();
      throw new Error(`LLM HTTP ${res.status}: ${err.slice(0, 200)}`);
    }
    const data = await res.json();
    return data.choices?.[0]?.message?.content || '';
  } finally {
    clearTimeout(timer);
  }
}

/** 带重试 */
async function aiWithRetry(systemPrompt, userPrompt, maxTokens, opts = {}, retries = 2) {
  for (let i = 0; i <= retries; i++) {
    try {
      const result = await aiChat(systemPrompt, userPrompt, maxTokens, opts);
      if (result && result.length > 5) return result;
      if (i < retries) console.log(`  [analyzer] retry ${i + 1}/${retries} (too short)`);
    } catch (e) {
      if (i < retries) {
        console.log(`  [analyzer] retry ${i + 1}/${retries} (${e.message})`);
        await sleep(2000);
      } else {
        throw e;
      }
    }
  }
  return '';
}

// ------ 早报生成 ------

const BRIEF_SYSTEM_PROMPT = `You are a senior intelligence analyst at a global financial news desk. Your audience is a Chinese reader focused on technology and financial markets.

## Your Task
Write a concise Chinese morning briefing from the provided news data.

## Rules
1. ALL output in Simplified Chinese (简体中文)
2. Keep original English headlines, write summaries in Chinese
3. Each summary = ONE sentence. Be informative, not fluffy.
4. "今日焦点" must be the single most impactful story. Add genuine insight for "why it matters" — don't just restate the headline.
5. Prioritize stories with real-world impact over academic/niche content.
6. Follow the exact Markdown template below.
7. Do NOT add any preamble, commentary, or closing remarks outside the template.

## Quality Examples
Good summary: "美联储维持利率不变，但暗示9月可能降息，市场对降息概率定价升至70%"
Bad summary: "这是一条关于美联储的新闻"
Good insight: "如果9月降息落地，将是2020年以来首次，全球资本可能重新流向新兴市场"
Bad insight: "这个消息很重要"`;

export async function generateMorningBrief(data) {
  const { techArticles, financeArticles, aiArticles, crypto, trending } = data;

  const techList = techArticles.slice(0, 15).map((a, i) =>
    `${i + 1}. [${a.source}] ${a.title}`
  ).join('\n');

  const financeList = financeArticles.slice(0, 15).map((a, i) =>
    `${i + 1}. [${a.source}] ${a.title}`
  ).join('\n');

  const aiList = aiArticles.slice(0, 10).map((a, i) =>
    `${i + 1}. [${a.source}] ${a.title}`
  ).join('\n');

  const cryptoStr = crypto && !crypto.error
    ? Object.entries(crypto).map(([id, info]) =>
        `${id}: $${info.price?.toLocaleString() || 'N/A'} (24h: ${info.change24h?.toFixed(2) || 'N/A'}%)`
      ).join(', ')
    : '数据暂不可用';

  const trendingStr = trending.length > 0
    ? trending.slice(0, 5).map((r, i) =>
        `${i + 1}. ${r.name} ⭐${r.stars} — ${r.description?.slice(0, 80) || ''}`
      ).join('\n')
    : '数据暂不可用';

  const today = getTodayString();

  const userPrompt = `Date: ${today}

## Tech News
${techList || '(none)'}

## Finance News
${financeList || '(none)'}

## AI Research
${aiList || '(none)'}

## Crypto
${cryptoStr}

## GitHub Trending
${trendingStr}

Output the briefing using this EXACT template (replace {placeholders} with content):

📋 **全球情报早报** | ${today}
━━━━━━━━━━━━━━━━━━━━

🔥 **今日焦点**
> {1-2 sentences on what happened + 1 sentence on why it matters}

📡 **科技 / AI**
• **{headline}** — {one-sentence Chinese summary}
• **{headline}** — {one-sentence Chinese summary}
• **{headline}** — {one-sentence Chinese summary}
• **{headline}** — {one-sentence Chinese summary}

💹 **金融 / 经济**
• **{headline}** — {one-sentence Chinese summary}
• **{headline}** — {one-sentence Chinese summary}
• **{headline}** — {one-sentence Chinese summary}
• **{headline}** — {one-sentence Chinese summary}

📊 **市场快照**
> {brief crypto market summary}

🔬 **AI / 开源前沿**
• {1-2 top AI papers or GitHub projects}

📡 **网络安全**
{1-2 security items if any, otherwise "今日无重大安全事件"}

━━━━━━━━━━━━━━━━━━━━
🤖 World Monitor + Ollama (llama3.1:8b)
⏰ Next: tomorrow ${config.briefTime}`;

  try {
    const result = await aiWithRetry(BRIEF_SYSTEM_PROMPT, userPrompt, config.briefMaxTokens, { temperature: 0.5 });
    if (!result) throw new Error('empty response');
    return result;
  } catch (e) {
    console.error(`[analyzer] Brief failed: ${e.message}`);
    return generateFallbackBrief(data);
  }
}

function generateFallbackBrief(data) {
  const { techArticles, financeArticles, crypto } = data;
  const lines = [
    `📋 **全球情报早报** | ${getTodayString()}`,
    '━━━━━━━━━━━━━━━━━━━━',
    '',
    '⚠️ AI 摘要暂不可用，以下为原始标题汇总',
    '',
    '📡 **科技**',
    ...techArticles.slice(0, 8).map(a => `• [${a.source}] ${a.title}`),
    '',
    '💹 **金融**',
    ...financeArticles.slice(0, 8).map(a => `• [${a.source}] ${a.title}`),
    '',
  ];
  if (crypto && !crypto.error && crypto.bitcoin) {
    lines.push('📊 **市场**');
    lines.push(`> BTC: $${crypto.bitcoin.price?.toLocaleString() || 'N/A'}`);
  }
  lines.push('', '━━━━━━━━━━━━━━━━━━━━', '🤖 auto-generated (no AI)');
  return lines.join('\n');
}

// ------ 事件分级 (prompts.chat 优化版) ------

const CLASSIFY_SYSTEM_PROMPT = `You are a triage filter for a personal news alert system. Your ONLY job: decide if a news item warrants an immediate push notification to a user who tracks TECHNOLOGY and FINANCE.

## Severity Definitions

CRITICAL (push immediately):
- Active zero-day exploit or supply chain attack with confirmed impact
- Stock market circuit breaker triggered (>5% index move)
- Major exchange / bank / cloud provider outage
- Geopolitical event directly affecting global markets

HIGH (push if novel):
- CVE with known exploit + wide attack surface
- Single-day market move >2%, unexpected policy change, rate surprise
- M&A >$10B, major antitrust ruling, regulatory ban
- Significant tech company incident (data breach >1M users, massive recall)

MEDIUM (skip — digest only):
- Academic paper, research finding, new model release
- Earnings reports, analyst upgrades/downgrades
- Industry trend pieces, opinion/editorial

LOW (skip entirely):
- Routine product updates, minor version releases
- How-to articles, tutorials, listicles
- Anything tagged arXiv, arxiv.org, or preprint — unless it describes an ACTIVE in-the-wild exploit

## CRITICAL RULE
arXiv / academic papers ARE NOT alerts. They are research. Only flag them if the paper explicitly describes an active real-world attack or critical vulnerability being exploited RIGHT NOW.

## Output Format
Respond with ONLY a JSON array. No markdown, no code fences, no explanation.

[{"i":0,"s":"high","r":"简短中文理由"},{"i":1,"s":"low","r":""}]`;

export async function classifyEvents(articles) {
  if (articles.length === 0) return [];

  const input = articles.slice(0, 20).map((a, i) =>
    `${i}. [${a.source}] ${a.title}`
  ).join('\n');

  const userPrompt = `Classify these ${Math.min(articles.length, 20)} news items:\n\n${input}\n\nOutput ONLY a JSON array. Start with "[" immediately.`;

  try {
    // 不用 format:json（会强制对象而非数组），靠 prompt 保证 JSON 输出
    let raw = await aiWithRetry(CLASSIFY_SYSTEM_PROMPT, userPrompt, config.alertMaxTokens, { temperature: 0.1 });

    // 清洗响应：去除可能的 markdown 代码块和前后文字
    raw = raw.trim();
    // 去除 ```json ... ``` 包裹
    raw = raw.replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?```\s*$/i, '');
    // 提取第一个 [ 到最后一个 ] 之间的内容
    const start = raw.indexOf('[');
    const end = raw.lastIndexOf(']');
    if (start === -1 || end === -1) {
      console.log('[analyzer] No JSON array found in response');
      return [];
    }
    raw = raw.slice(start, end + 1);

    const classifications = JSON.parse(raw);
    if (!Array.isArray(classifications)) {
      console.log('[analyzer] Response is not an array');
      return [];
    }

    // Map: 'i' or 'index' field → article
    return classifications
      .filter(c => ['critical', 'high'].includes(c.s))
      .map(c => {
        const idx = c.i ?? c.index;
        if (idx === undefined || !articles[idx]) return null;
        return {
          ...articles[idx],
          severity: c.s,
          reason: c.r || c.reason || '',
        };
      })
      .filter(Boolean);

  } catch (e) {
    console.error(`[analyzer] Classification failed: ${e.message}`);
    return [];
  }
}

// ------ 预警摘要 ------

const ALERT_SYSTEM_PROMPT = `You are a breaking-news alert writer for a Chinese tech/finance audience. Write a 2-3 sentence summary in Simplified Chinese that tells the reader:
1. What happened (facts only)
2. Why it matters (impact on tech, markets, or policy)

Keep it concise and neutral. No clickbait. No speculation.`;

export async function generateAlertSummary(event) {
  const userPrompt = `Title: ${event.title}\nSource: ${event.source}\n${event.description ? 'Context: ' + event.description.slice(0, 300) : ''}`;

  try {
    const summary = await aiWithRetry(ALERT_SYSTEM_PROMPT, userPrompt, 256);
    return summary || event.title;
  } catch (e) {
    return event.title;
  }
}

// ------ 工具 ------

function getTodayString() {
  const now = new Date();
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 ${weekdays[now.getDay()]}`;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
