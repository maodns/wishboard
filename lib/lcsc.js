'use strict';
// 立创商城（lcsc.com 国际站）公开商品页解析 —— 「可采购性」的数据来源。
//
// 为什么用公开商品页而不是 OpenAPI / MCP：
//   立创商城 OpenAPI 需要申请密钥（本机未配置 LCSC_API_KEY）；
//   官方 Agent MCP https://agent.szlcsc.com/mcp 需要授权（未授权时返回 401）。
//   两者都不通时，退而求其次：商品页 HTML 内嵌了完整的结构化商品 JSON
//   （品牌、封装、库存、阶梯价、起订量、数据手册链接），只读抓取即可核对「有没有货、多少钱、起订多少」。
//
// 拿到的东西一律带 fetchedAt；缓存写到 data/lcsc-cache.json，离线也能复现。

const fs = require('fs');
const path = require('path');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PRODUCT_URL = (code) => `https://www.lcsc.com/product-detail/${code}.html`;

function cacheFile(repoRoot) {
  return path.join(repoRoot, 'data', 'lcsc-cache.json');
}

function readCache(repoRoot) {
  const f = cacheFile(repoRoot);
  if (!fs.existsSync(f)) return { note: '立创商城公开商品页抓取缓存', items: {} };
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return { note: '缓存损坏，已忽略', items: {} }; }
}

function writeCache(repoRoot, cache) {
  const f = cacheFile(repoRoot);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(cache, null, 2) + '\n', 'utf8');
}

function num(s) {
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// 从商品页 HTML 里抠出需要的字段（只读，字段缺失就留 null）
function parseProductHtml(html, code) {
  const pick = (re) => {
    const m = html.match(re);
    return m ? m[1] : null;
  };
  const out = {
    lcsc: code,
    codeOnPage: pick(/"productCode":"(C\d+)"/),
    productModel: pick(/"productModel":"([^"]*)"/),
    name: pick(/"productNameEn":"([^"]*)"/),
    brand: pick(/"brandNameEn":"([^"]*)"/),
    package: pick(/"encapStandard":"([^"]*)"/),
    stock: num(pick(/"stockNumber":(\d+)/)),
    minBuy: num(pick(/"minBuyNumber":(\d+)/)),
    isPreSale: /"isPreSale":true/.test(html),
    datasheet: pick(/"pdfUrl":"([^"]+)"/),
    priceLadders: []
  };

  const start = html.indexOf('"productPriceList":[');
  if (start >= 0) {
    const from = html.indexOf('[', start);
    let depth = 0;
    let end = -1;
    for (let i = from; i < html.length; i += 1) {
      const c = html[i];
      if (c === '[') depth += 1;
      else if (c === ']') { depth -= 1; if (depth === 0) { end = i; break; } }
    }
    if (end > from) {
      const arrText = html.slice(from + 1, end);
      const re = /\{"ladder":(\d+)[^{}]*?"usdPrice":([\d.]+)[^{}]*?"currencySymbol":"([^"]*)"/g;
      let m;
      while ((m = re.exec(arrText)) !== null) {
        out.priceLadders.push({ ladder: Number(m[1]), usdPrice: Number(m[2]), currencySymbol: m[3] });
      }
    }
  }
  return out;
}

async function fetchProduct(code, opts = {}) {
  const timeoutMs = opts.timeoutMs || 25000;
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(PRODUCT_URL(code), {
        headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8' },
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!res.ok) { lastErr = new Error(`HTTP ${res.status}`); }
      else {
        const html = await res.text();
        const parsed = parseProductHtml(html, code);
        // 关键校验：不存在的编号页面同样返回 200，且 HTML 里带着「相关商品」的 productModel，
        // 不核对 productCode 就会把别人的型号当成这个编号的货。只认页面主商品编号与请求一致的情况。
        if (parsed.codeOnPage !== code) {
          return {
            ok: false,
            notFound: true,
            fetchedAt: new Date().toISOString(),
            url: PRODUCT_URL(code),
            error: parsed.codeOnPage
              ? `立创商城页面主商品编号是 ${parsed.codeOnPage}，不是 ${code}（查无此编号）`
              : `立创商城页面没有商品编号 ${code}（查无此编号）`
          };
        }
        if (!parsed.productModel && !parsed.name) { lastErr = new Error('页面里没有商品数据（可能是不存在的编号）'); }
        else {
          return { ok: true, fetchedAt: new Date().toISOString(), url: PRODUCT_URL(code), currency: 'USD', ...parsed };
        }
      }
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 1500 * attempt));
  }
  return { ok: false, error: String(lastErr && lastErr.message ? lastErr.message : lastErr), url: PRODUCT_URL(code) };
}

/**
 * 可采购性结论：只看能核实的事实，不猜。
 */
function procurementVerdict(item) {
  if (!item || !item.ok) {
    if (item && item.notFound) {
      return { status: 'not_found', conclusion: '查无此编号', reason: item.error || '立创商城页面没有这个编号的商品' };
    }
    return { status: 'unknown', conclusion: '无法核实（没有拿到立创商城数据）', reason: item && item.error ? item.error : '无数据' };
  }
  if (item.isPreSale) return { status: 'presale', conclusion: '预售', reason: `库存 ${item.stock}` };
  if (item.stock === 0) return { status: 'out_of_stock', conclusion: '缺货', reason: '库存 0' };
  if (item.stock > 0) {
    return {
      status: 'available',
      conclusion: '可采购',
      reason: `库存 ${item.stock}（起订 ${item.minBuy === null ? '未知' : item.minBuy} 起）`
    };
  }
  return { status: 'unknown', conclusion: '无法核实', reason: '页面没有库存字段' };
}

async function resolvePartLcsc(code, ctx) {
  const repoRoot = ctx.repoRoot;
  const cache = readCache(repoRoot);
  const hit = cache.items[code];
  if (hit && (hit.ok || hit.notFound) && !ctx.forceRefresh) {
    return { ...hit, fromCache: true, ...procurementVerdict(hit) };
  }
  const live = await fetchProduct(code);
  cache.items[code] = live;
  try { writeCache(repoRoot, cache); } catch (e) { /* 写缓存失败不影响主流程 */ }
  return { ...live, fromCache: false, ...procurementVerdict(live) };
}

module.exports = { fetchProduct, parseProductHtml, resolvePartLcsc, procurementVerdict, readCache, PRODUCT_URL };
