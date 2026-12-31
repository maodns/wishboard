'use strict';
// OpenAI 兼容 Chat Completions 调用（零依赖，使用 Node 18+ 全局 fetch）。
// 所有厂商（DeepSeek / 通义千问 / GLM / MiniMax）都走同一套接口，便于"同一作品 + 同一组样例"横向实测。

class LlmError extends Error {
  constructor(message, detail) {
    super(message);
    this.name = 'LlmError';
    this.detail = detail || {};
  }
}

function extractJson(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  // 1) 直接是 JSON
  try { return JSON.parse(t); } catch (e) { /* 继续 */ }
  // 2) ```json ... ``` 代码围栏
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    try { return JSON.parse(fence[1].trim()); } catch (e) { /* 继续 */ }
  }
  // 3) 第一个 { 到最后一个 }
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { /* 放弃 */ }
  }
  return null;
}

async function chatOnce({ baseUrl, apiKey, model, messages, temperature = 0.2, maxTokens = 4096, jsonMode = true, timeoutMs = 240000, headers = {} }) {
  const url = String(baseUrl).replace(/\/+$/, '') + '/chat/completions';
  const body = { model, messages, temperature, max_tokens: maxTokens };
  if (jsonMode) body.response_format = { type: 'json_object' };

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  let res;
  let text;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + apiKey,
        ...headers
      },
      body: JSON.stringify(body),
      signal: ac.signal
    });
    text = await res.text();
  } catch (e) {
    throw new LlmError(`请求失败：${e && e.message ? e.message : e}`, { url, model });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    throw new LlmError(`模型接口返回 HTTP ${res.status}`, {
      status: res.status,
      body: String(text).slice(0, 1200),
      retryAfter: res.headers.get('retry-after') || null,
      model
    });
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new LlmError('模型接口返回的不是 JSON', { body: String(text).slice(0, 1200), model });
  }

  const choice = data.choices && data.choices[0];
  const content = choice && choice.message ? choice.message.content : '';
  if (!content) {
    throw new LlmError('模型返回内容为空', { finishReason: choice && choice.finish_reason, model });
  }

  return {
    content,
    json: extractJson(content),
    usage: data.usage || null,
    model: data.model || model,
    id: data.id || null,
    finishReason: choice.finish_reason || null
  };
}

// 429 / 5xx / 网络抖动时退避重试；4xx 语义错误不重试
// 免费档限流（429）往往要等一个窗口，这里优先按 Retry-After，没有就退避 15s 起。
async function chat(opts) {
  const attempts = opts.attempts || 5;
  let lastErr;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await chatOnce(opts);
    } catch (e) {
      lastErr = e;
      const detail = (e && e.detail) || {};
      const status = detail.status;
      const retryable = status === undefined || status === 429 || status >= 500;
      if (!retryable || i === attempts - 1) break;
      let waitMs;
      if (status === 429) {
        const ra = Number(detail.retryAfter);
        waitMs = Number.isFinite(ra) && ra > 0 ? ra * 1000 + 1000 : 15000 * (i + 1);
      } else {
        waitMs = 3000 * (i + 1);
      }
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw lastErr;
}

module.exports = { chat, chatOnce, extractJson, LlmError };
