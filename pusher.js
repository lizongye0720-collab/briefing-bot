// ============================================================
// pusher.js — 推送层
// 支持：Server酱 (serverchan) + 企业微信 Webhook (wecom)
// ============================================================

import config from './config.js';

/**
 * 发送 Markdown 消息
 */
export async function sendMarkdown(content) {
  if (config.pushChannel === 'wecom') {
    return sendWecomMarkdown(content);
  }
  return sendServerChan('📋 全球情报早报', content);
}

/**
 * 发送纯文本消息
 */
export async function sendText(content) {
  if (config.pushChannel === 'wecom') {
    return sendWecomText(content);
  }
  return sendServerChan('briefing-bot 通知', content);
}

// ========== Server酱 ==========

async function sendServerChan(title, content) {
  const key = config.serverChanKey;

  if (!key) {
    console.log('[pusher] 未配置 SERVERCHAN_SENDKEY，消息内容：');
    console.log(`[标题] ${title}`);
    console.log(content.slice(0, 500));
    return { ok: false, error: '未配置 Server酱 SendKey' };
  }

  // 内容去 Markdown 符号（Server酱 text 模式不支持）
  const cleanContent = content
    .replace(/\*\*(.*?)\*\*/g, '【$1】')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/^[#]{1,3}\s/gm, '')
    .replace(/^>\s/gm, '  ')
    .replace(/━━+/g, '──')
    .replace(/🔗\s*\[([^\]]*)\]\([^)]*\)/g, '🔗 $1');

  const body = {
    title: title.slice(0, 32),
    desp: cleanContent.slice(0, 65536),
  };

  const url = `https://sctapi.ftqq.com/${key}.send`;

  for (let i = 0; i <= 2; i++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.fetchTimeout);

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      clearTimeout(timer);
      const data = await res.json();

      if (data.code === 0) {
        return { ok: true, channel: 'serverchan' };
      }

      if (data.code === 40001 && i < 2) {
        // 限流，等待重试
        await sleep((i + 1) * 3000);
        continue;
      }

      return { ok: false, error: `Server酱 code=${data.code} ${data.message || data.info}` };

    } catch (e) {
      if (i < 2) {
        console.log(`[pusher] 网络错误，等待重试...`);
        await sleep((i + 1) * 2000);
      } else {
        return { ok: false, error: e.message };
      }
    }
  }
  return { ok: false, error: '所有重试均失败' };
}

// ========== 企业微信 Webhook ==========

async function sendWecomMarkdown(content) {
  if (!config.wecomWebhook) {
    console.log('[pusher] 未配置 WECOM_WEBHOOK_URL，消息内容：');
    console.log(content.slice(0, 500));
    return { ok: false, error: '未配置 Webhook URL' };
  }

  const chunks = splitContent(content, 4000);

  for (let i = 0; i < chunks.length; i++) {
    const prefix = chunks.length > 1 ? `(${i + 1}/${chunks.length})\n` : '';
    const body = {
      msgtype: 'markdown',
      markdown: { content: prefix + chunks[i] },
    };

    const result = await wecomPost(body);
    if (!result.ok) {
      console.error(`[pusher] 第 ${i + 1}/${chunks.length} 段失败: ${result.error}`);
      return result;
    }
  }

  return { ok: true, channel: 'wecom' };
}

async function sendWecomText(content) {
  if (!config.wecomWebhook) {
    console.log('[pusher] (TEXT) 未配置:');
    console.log(content.slice(0, 500));
    return { ok: false, error: '未配置 Webhook URL' };
  }

  const body = {
    msgtype: 'text',
    text: { content: content.slice(0, 2048) },
  };

  return await wecomPost(body);
}

async function wecomPost(body, retries = 3) {
  for (let i = 0; i <= retries; i++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.fetchTimeout);

      const res = await fetch(config.wecomWebhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      clearTimeout(timer);
      const data = await res.json();

      if (data.errcode === 0) return { ok: true };

      if (data.errcode === 45009 && i < retries) {
        await sleep((i + 1) * 3000);
        continue;
      }

      return { ok: false, error: `errcode=${data.errcode} ${data.errmsg}` };

    } catch (e) {
      if (i < retries) {
        await sleep((i + 1) * 2000);
      } else {
        return { ok: false, error: e.message };
      }
    }
  }
  return { ok: false, error: '所有重试均失败' };
}

function splitContent(content, maxLen) {
  if (content.length <= maxLen) return [content];
  const chunks = [];
  const lines = content.split('\n');
  let current = '';
  for (const line of lines) {
    if (current.length + line.length + 1 > maxLen) {
      if (current) chunks.push(current);
      current = line;
    } else {
      current += (current ? '\n' : '') + line;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
