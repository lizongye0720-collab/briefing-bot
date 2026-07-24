// ============================================================
// fetcher.js — 数据抓取层
// 零依赖：仅使用 Node.js 内置 fetch 和 fs
// ============================================================

import config from './config.js';

// ------ 工具函数 ------

/** 简易 XML RSS 解析（无依赖，正则提取） */
function parseRSS(xml) {
  const items = [];
  // 匹配 <item>...</item> 块
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    const title = extractTag(block, 'title');
    const link = extractTag(block, 'link');
    const description = extractTag(block, 'description');
    const pubDate = extractTag(block, 'pubDate');
    const creator = extractTag(block, 'dc:creator');
    if (title && link) {
      items.push({
        title: cleanCDATA(title),
        link: cleanCDATA(link),
        description: cleanCDATA(stripHTML(description || '')),
        pubDate: pubDate ? new Date(cleanCDATA(pubDate)).toISOString() : null,
        creator: cleanCDATA(creator || ''),
      });
    }
  }
  return items;
}

/** 简易 Atom feed 解析 */
function parseAtom(xml) {
  const items = [];
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
  let match;
  while ((match = entryRegex.exec(xml)) !== null) {
    const block = match[1];
    const title = extractTag(block, 'title');
    const linkBlock = block.match(/<link[^>]*href="([^"]*)"[^>]*\/?>/);
    const link = linkBlock ? linkBlock[1] : extractTag(block, 'link');
    const summary = extractTag(block, 'summary') || extractTag(block, 'content');
    const published = extractTag(block, 'published') || extractTag(block, 'updated');
    if (title && link) {
      items.push({
        title: cleanCDATA(title),
        link: cleanCDATA(link),
        description: cleanCDATA(stripHTML(summary || '')),
        pubDate: published ? new Date(cleanCDATA(published)).toISOString() : null,
        creator: '',
      });
    }
  }
  return items;
}

function extractTag(block, tag) {
  const regex = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = block.match(regex);
  return m ? m[1] : '';
}

function cleanCDATA(str) {
  return str.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
}

function stripHTML(str) {
  return str.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 生成简单哈希用于去重 */
export function hashTitle(title) {
  let hash = 0;
  const s = title.toLowerCase().replace(/[^a-z0-9一-鿿]/g, '');
  for (let i = 0; i < s.length; i++) {
    hash = ((hash << 5) - hash) + s.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash).toString(16);
}

// ------ 数据源抓取 ------

/** 带超时的 fetch */
async function fetchWithTimeout(url, timeout = config.fetchTimeout) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; BriefingBot/1.0)',
        'Accept': 'application/rss+xml, application/xml, text/xml, application/atom+xml, */*',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/** 抓取单个 RSS 源 */
async function fetchRSSFeed(name, url) {
  try {
    const xml = await fetchWithTimeout(url);
    if (!xml || xml.length < 50) return { name, items: [], error: 'Empty response' };

    // 判断 RSS 还是 Atom
    let items;
    if (xml.includes('<entry>') && xml.includes('<feed')) {
      items = parseAtom(xml);
    } else {
      items = parseRSS(xml);
    }

    // 过滤：只要最近 24 小时的文章
    const cutoff = Date.now() - 24 * 3600 * 1000;
    const recent = items.filter(i => {
      if (!i.pubDate) return true;
      return new Date(i.pubDate).getTime() > cutoff;
    });

    // 限制每个源最多 20 条
    const top = recent.slice(0, 20).map(i => ({
      ...i,
      source: name,
      dedupHash: hashTitle(i.title),
    }));

    return { name, items: top, count: top.length };
  } catch (e) {
    return { name, items: [], error: e.message };
  }
}

/** 抓取所有 RSS 源 */
export async function fetchAllRSS(categories) {
  const feeds = [];
  for (const cat of categories) {
    const sources = config.rssFeeds[cat] || [];
    for (const src of sources) {
      feeds.push({ ...src, category: cat });
    }
  }

  // 串行抓取避免被限流
  const results = [];
  for (const feed of feeds) {
    const result = await fetchRSSFeed(feed.name, feed.url);
    result.category = feed.category;
    results.push(result);
    // 请求间隔
    await sleep(config.fetchDelay);
  }

  // 合并所有文章，按时间排序
  const allArticles = [];
  for (const r of results) {
    for (const item of r.items) {
      allArticles.push({ ...item, category: r.category });
    }
  }

  // 去重（按 dedupHash）
  const seen = new Set();
  const unique = allArticles.filter(a => {
    if (seen.has(a.dedupHash)) return false;
    seen.add(a.dedupHash);
    return true;
  });

  // 按发布时间倒序
  unique.sort((a, b) => {
    const da = a.pubDate ? new Date(a.pubDate).getTime() : 0;
    const db = b.pubDate ? new Date(b.pubDate).getTime() : 0;
    return db - da;
  });

  return {
    articles: unique,
    sources: results.map(r => ({ name: r.name, category: r.category, count: r.count, error: r.error })),
    totalCount: unique.length,
  };
}

/** 抓取加密货币价格（多源回退） */
export async function fetchCryptoPrices() {
  const ids = config.cryptoIds.join(',');

  // 源 1: CoinGecko
  try {
    const url = `https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true`;
    const data = await fetchWithTimeout(url, 15000);
    const json = JSON.parse(data);
    const result = {};
    for (const [id, info] of Object.entries(json)) {
      result[id] = {
        price: info.usd,
        change24h: info.usd_24h_change || 0,
      };
    }
    if (Object.keys(result).length > 0) return result;
  } catch (e) { /* fall through */ }

  // 源 2: Binance (USDT 永续合约价格)
  try {
    const symbols = { bitcoin: 'BTCUSDT', ethereum: 'ETHUSDT', solana: 'SOLUSDT' };
    const result = {};
    for (const [id, symbol] of Object.entries(symbols)) {
      if (!config.cryptoIds.includes(id)) continue;
      try {
        const url = `https://api.binance.com/api/v3/ticker/24hr?symbol=${symbol}`;
        const data = await fetchWithTimeout(url, 10000);
        const json = JSON.parse(data);
        result[id] = {
          price: parseFloat(json.lastPrice),
          change24h: parseFloat(json.priceChangePercent),
        };
      } catch (e) { /* skip */ }
    }
    if (Object.keys(result).length > 0) return result;
  } catch (e) { /* fall through */ }

  return { error: '所有数据源均不可用' };
}

/** 抓取 GitHub Trending（非官方方法） */
export async function fetchGithubTrending() {
  try {
    const url = 'https://github.com/trending';
    const html = await fetchWithTimeout(url, 10000);
    const repos = [];

    // 解析 GitHub Trending 页面
    const articleRegex = /<article[^>]*class="Box-row"[^>]*>([\s\S]*?)<\/article>/gi;
    let match;
    let count = 0;
    while ((match = articleRegex.exec(html)) !== null && count < 10) {
      const block = match[1];
      const h2Match = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]*)"[^>]*>[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/i);
      const descMatch = block.match(/<p[^>]*class="[^"]*col-9[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
      const starsMatch = block.match(/([\d,]+)\s*stars/);
      const langMatch = block.match(/itemprop="programmingLanguage"[^>]*>([^<]+)</);

      if (h2Match) {
        const [_, repoPath, repoName] = h2Match;
        repos.push({
          name: (repoName || repoPath).trim().replace(/\s+/g, ' '),
          url: `https://github.com${repoPath}`,
          description: descMatch ? descMatch[1].trim().replace(/\s+/g, ' ') : '',
          stars: starsMatch ? parseInt(starsMatch[1].replace(/,/g, '')) : 0,
          language: langMatch ? langMatch[1].trim() : '',
        });
        count++;
      }
    }
    return repos;
  } catch (e) {
    return [];
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
