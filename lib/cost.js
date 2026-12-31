'use strict';
// 许愿板「可采购性 / 成本内核」。
//
// 原则：**不编造价格**。每个金额都必须带来源与日期；拿不到数据就写 null 并说明原因，
// 绝不用估算值冒充实测值。数据源按优先级依次尝试：
//   1) 离线快照 data/lcsc-snapshot.json（人工抓取，标注抓取日期与来源链接）
//   2) 立创商城 OpenAPI（需要 LCSC_API_KEY）
//   3) 立创商城官方 Agent MCP（需要 SZLCSC_MCP_TOKEN；未授权时返回 401 属正常）
//   4) 都没有 → status = "unknown"，并写明缺什么
//
// PCB 板材与工艺报价：优先 data/jlc-pcb-quote.json（离线）或嘉立创开放平台（需要 JLC_OPEN_API_TOKEN）；
// 都没有时 subtotal = null，并提示以下单系统实时报价为准。

const fs = require('fs');
const path = require('path');
const { round } = require('./util');
const lcsc = require('./lcsc');

// 官方文档中的 SMT 计价结构（示例值，非承诺价）
const SMT_MODEL = {
  engineeringFeePerSide: 150,
  stencilPerSide: 50,
  solderJointPerPoint: 0.01,
  feederFeePerPartType: 8,
  xrayPerBoardPerSide: 3,
  source: {
    title: '嘉立创 SMT 计价说明（文档示例值）',
    urls: [
      'https://www.jlc.com/portal/server_guide_4018.html',
      'https://www.jlc.com/portal/server_guide_4104.html'
    ]
  },
  note: '以上为官方文档中的示例值，实际以下单系统报价为准。'
};

const COUPON = {
  title: '嘉立创免费打样券',
  rule: '每月 2 张，每次 5 片，30 天有效',
  source: 'https://wiki.lceda.cn/zh-hans/course-projects/microcontroller/ch32-multimeter/free-pcb.html',
  caveat: '彩色丝印 / 沉金等特殊工艺是否在免费打样范围内，需在下单时确认。'
};

function readJsonIfExists(p) {
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return { __error: String(e && e.message || e) }; }
}

async function lcscLive(part) {
  const key = process.env.LCSC_API_KEY;
  if (!key) return { status: 'unknown', reason: '未配置 LCSC_API_KEY（立创商城 OpenAPI 需要密钥）' };
  try {
    const url = `https://wmsc.lcsc.com/ftps/wm/search/global?keyword=${encodeURIComponent(part)}`;
    const res = await fetch(url, { headers: { Authorization: key, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) return { status: 'unknown', reason: `立创商城 OpenAPI 返回 HTTP ${res.status}` };
    const data = await res.json();
    return { status: 'unknown', reason: 'OpenAPI 响应结构待核对，暂不自动解析', raw: data };
  } catch (e) {
    return { status: 'unknown', reason: `立创商城 OpenAPI 请求失败：${e && e.message ? e.message : e}` };
  }
}

async function szlcscMcp(part) {
  const token = process.env.SZLCSC_MCP_TOKEN;
  if (!token) return { status: 'unknown', reason: '未配置 SZLCSC_MCP_TOKEN（立创商城官方 Agent MCP 需要授权）' };
  try {
    const res = await fetch('https://agent.szlcsc.com/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'search_product', arguments: { keyword: part } }
      }),
      signal: AbortSignal.timeout(30000)
    });
    if (!res.ok) return { status: 'unknown', reason: `立创商城 Agent MCP 返回 HTTP ${res.status}` };
    const data = await res.json();
    return { status: 'unknown', reason: 'MCP 响应结构待核对，暂不自动解析', raw: data };
  } catch (e) {
    return { status: 'unknown', reason: `立创商城 Agent MCP 请求失败：${e && e.message ? e.message : e}` };
  }
}

function lookupSnapshot(snapshot, part) {
  if (!snapshot || !snapshot.parts) return null;
  const hit = snapshot.parts.find((p) => p.lcsc === part);
  if (!hit) return null;
  return {
    status: hit.status || 'available',
    unitPriceCny: hit.unitPriceCny === undefined ? null : hit.unitPriceCny,
    stock: hit.stock === undefined ? null : hit.stock,
    brand: hit.brand || null,
    package: hit.package || null,
    source: { title: snapshot.title || '离线快照', url: hit.url || null, fetchedAt: hit.fetchedAt || snapshot.fetchedAt || null }
  };
}

async function resolvePart(part, snapshot, ctx) {
  const snap = lookupSnapshot(snapshot, part);
  if (snap) return { lcsc: part, provider: 'offline-snapshot', ...snap };

  // 公开商品页（只读）：拿品牌、封装、库存、阶梯价、起订量
  const page = await lcsc.resolvePartLcsc(part, { repoRoot: ctx.repoRoot, forceRefresh: ctx.forceRefresh });
  if (page && page.notFound) {
    return {
      lcsc: part,
      provider: 'lcsc-product-page',
      status: 'not_found',
      conclusion: '查无此编号',
      reason: page.error || '立创商城页面没有这个编号的商品',
      productModel: null, name: null, brand: null, package: null,
      stock: null, minBuy: null, isPreSale: false, datasheet: null, currency: null, priceLadders: [],
      source: { title: '立创商城商品页', url: page.url, fetchedAt: page.fetchedAt, fromCache: !!page.fromCache }
    };
  }
  if (page && page.ok) {
    return {
      lcsc: part,
      provider: 'lcsc-product-page',
      status: page.status,
      conclusion: page.conclusion,
      reason: page.reason,
      productModel: page.productModel,
      name: page.name,
      brand: page.brand,
      package: page.package,
      stock: page.stock,
      minBuy: page.minBuy,
      isPreSale: page.isPreSale,
      datasheet: page.datasheet,
      currency: page.currency,
      priceLadders: page.priceLadders,
      source: { title: '立创商城商品页', url: page.url, fetchedAt: page.fetchedAt, fromCache: !!page.fromCache }
    };
  }

  const live = await lcscLive(part);
  if (live.status !== 'unknown' || !live.reason.startsWith('未配置')) return { lcsc: part, provider: 'lcsc-openapi', ...live };

  const mcp = await szlcscMcp(part);
  if (mcp.status !== 'unknown' || !mcp.reason.startsWith('未配置')) return { lcsc: part, provider: 'szlcsc-mcp', ...mcp };

  return {
    lcsc: part,
    provider: 'none',
    status: 'unknown',
    conclusion: '无法核实',
    reason: `商品页抓取失败（${page && page.error ? page.error : '未知'}）；${live.reason}；${mcp.reason}`
  };
}

// 按需要的数量落到对应的阶梯价（没有更低档位就用最低一档）
function pickLadder(ladders, qty) {
  if (!Array.isArray(ladders) || !ladders.length) return null;
  const sorted = [...ladders].sort((a, b) => a.ladder - b.ladder);
  let pick = sorted[0];
  for (const l of sorted) if (qty >= l.ladder) pick = l;
  return pick;
}

/**
 * @param {object} spec
 * @param {object} ctx  { repoRoot, measure }
 */
async function estimateCost(spec, ctx) {
  const repoRoot = ctx.repoRoot;
  const measure = ctx.measure || null;
  const dataDir = path.join(repoRoot, 'data');
  const snapshot = readJsonIfExists(path.join(dataDir, 'lcsc-snapshot.json'));
  const pcbQuote = readJsonIfExists(path.join(dataDir, 'jlc-pcb-quote.json'));

  const boards = spec.order.quantity;
  const areaCm2 = round((spec.board.widthMm * spec.board.heightMm) / 100, 2);

  // ---------------- PCB 板材与工艺 ----------------
  const pcbItems = [
    { name: `板材与工艺（${spec.board.material} / ${spec.board.layers} 层 / ${spec.board.solderMask} 阻焊 / ${spec.board.surfaceFinish} / ${spec.board.silkscreenProcess}）`, amount: null, source: null },
    { name: `板框 ${spec.board.widthMm}×${spec.board.heightMm}mm（单片 ${areaCm2} cm²）× ${boards} 片`, amount: null, source: null }
  ];
  let pcb = { available: false, items: pcbItems, subtotal: null, reason: '', dataSource: null };
  if (pcbQuote && !pcbQuote.__error) {
    pcb = {
      available: true,
      items: pcbItems,
      subtotal: pcbQuote.subtotal === undefined ? null : pcbQuote.subtotal,
      dataSource: { title: pcbQuote.title, url: pcbQuote.url, fetchedAt: pcbQuote.fetchedAt },
      reason: ''
    };
  } else if (process.env.JLC_OPEN_API_TOKEN) {
    pcb.reason = '已配置 JLC_OPEN_API_TOKEN，但在线计价接口尚未接入；以下单系统实时报价为准。';
  } else {
    pcb.reason = '未接入报价数据源（缺 data/jlc-pcb-quote.json 与 JLC_OPEN_API_TOKEN）；以下单系统实时报价为准。';
  }

  // ---------------- 器件 ----------------
  const compItems = [];
  for (const c of spec.components) {
    if (!c.lcsc) {
      compItems.push({ ref: c.ref, lcsc: null, status: 'unknown', conclusion: '无法核实', reason: '规格里没有立创商城编号（lcsc），无法核对可采购性' });
      continue;
    }
    const r = await resolvePart(c.lcsc, snapshot, { repoRoot, forceRefresh: !!ctx.forceRefresh });
    const need = Math.max(boards, r.minBuy || 0);
    const ladder = pickLadder(r.priceLadders, need);
    compItems.push({
      ref: c.ref,
      value: c.value || null,
      footprint: typeof c.footprint === 'string' ? c.footprint : null,
      ...r,
      needQty: need,
      unitUsd: ladder ? ladder.usdPrice : null,
      lineUsd: ladder ? round(ladder.usdPrice * need, 4) : null,
      ladderApplied: ladder ? ladder.ladder : null
    });
  }
  const priced = compItems.filter((i) => typeof i.lineUsd === 'number');
  const allPriced = priced.length === compItems.length && compItems.length > 0;
  const components = {
    currency: 'USD',
    items: compItems,
    subtotal: allPriced ? round(priced.reduce((s, i) => s + i.lineUsd, 0), 4) : null,
    reason: allPriced
      ? '按立创商城商品页阶梯价（USD）计价；数量取「打样片数」与「起订量」的较大值。'
      : '部分器件缺少立创商城数据（编号缺失或抓取失败），合计不可计算',
    priceNote: 'lcsc.com 国际站标价币种为 USD；如需人民币价以下单时立创商城结算页为准。'
  };

  // ---------------- SMT ----------------
  let smt;
  if (!spec.assembly.smt) {
    smt = { enabled: false, items: [], subtotal: 0, model: SMT_MODEL };
  } else {
    const sides = 1;
    const partTypes = spec.components.length;
    const padsPerBoard = measure && measure.pads ? measure.pads.length : null;
    const items = [
      { name: `工程费 ${SMT_MODEL.engineeringFeePerSide} 元/面 × ${sides} 面`, amount: SMT_MODEL.engineeringFeePerSide * sides },
      { name: `钢网 ${SMT_MODEL.stencilPerSide} 元/面 × ${sides} 面`, amount: SMT_MODEL.stencilPerSide * sides },
      { name: `上料费 ${SMT_MODEL.feederFeePerPartType} 元/种 × ${partTypes} 种`, amount: SMT_MODEL.feederFeePerPartType * partTypes },
      { name: `X-Ray ${SMT_MODEL.xrayPerBoardPerSide} 元/片/面 × ${boards} 片 × ${sides} 面`, amount: SMT_MODEL.xrayPerBoardPerSide * boards * sides }
    ];
    if (padsPerBoard !== null) {
      items.push({ name: `焊点 ${SMT_MODEL.solderJointPerPoint} 元/点 × ${padsPerBoard} 点 × ${boards} 片`, amount: round(SMT_MODEL.solderJointPerPoint * padsPerBoard * boards, 2) });
    } else {
      items.push({ name: '焊点费（缺少实测焊盘数）', amount: null });
    }
    const allKnown = items.every((i) => typeof i.amount === 'number');
    smt = {
      enabled: true,
      items,
      subtotal: allKnown ? round(items.reduce((s, i) => s + i.amount, 0), 2) : null,
      model: SMT_MODEL
    };
  }

  // ---------------- 合计 ----------------
  // 注意币种：PCB 与 SMT 是人民币（国内下单），器件阶梯价来自 lcsc.com 国际站（USD）。
  // 两种币种没有同源汇率就不相加 —— 宁可分列，也不编一个合计。
  const cnyParts = [pcb.subtotal, smt.subtotal];
  const totalCny = cnyParts.every((v) => typeof v === 'number') ? round(cnyParts.reduce((s, v) => s + v, 0), 2) : null;

  return {
    generatedAt: new Date().toISOString(),
    currency: 'CNY（PCB / SMT） + USD（器件）',
    boards,
    pcb,
    components,
    smt,
    coupon: {
      used: !!spec.order.useFreeSampleCoupon,
      ...COUPON
    },
    totalCny,
    totalCnyReason: totalCny === null ? 'PCB 报价缺数据源（缺 data/jlc-pcb-quote.json 与 JLC_OPEN_API_TOKEN），人民币合计不可计算' : '仅含 PCB + SMT，不含器件（器件为 USD 分列）',
    componentsSubtotalUsd: components.subtotal,
    dataSources: [
      snapshot ? { name: 'lcsc-snapshot', title: snapshot.title, fetchedAt: snapshot.fetchedAt, url: snapshot.url } : { name: 'lcsc-snapshot', available: false },
      { name: 'lcsc-product-page', available: true, url: 'https://www.lcsc.com/', note: '公开商品页只读抓取，缓存 data/lcsc-cache.json' },
      { name: 'lcsc-openapi', available: !!process.env.LCSC_API_KEY, url: 'https://www.lcsc.com/docs/openapi/index.html' },
      { name: 'szlcsc-mcp', available: !!process.env.SZLCSC_MCP_TOKEN, url: 'https://www.szlcsc.com/news/16982.html' },
      { name: 'jlc-open-api', available: !!process.env.JLC_OPEN_API_TOKEN, url: 'https://open.jlc.com/index' }
    ],
    disclaimer: '本报告只汇总可核实的成本结构与数据来源；拿不到数据的项一律留空并说明原因，不做估算。'
  };
}

module.exports = { estimateCost, SMT_MODEL, COUPON };
