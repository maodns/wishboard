'use strict';
// 许愿板规格（spec）校验、素材/器件清单、以及 spec → 构建器 design.json 的转换。
// 规格单位一律 mm；构建器（vendor/easyeda-eprj3-skill）用 mil。

const fs = require('fs');
const path = require('path');
const { mm2mil, round, imageInfo } = require('./util');

const SCHEMA_VERSION = 'wishboard/spec@1';

// 丝印层：EPCB_LayerId.TOP_SILKSCREEN = 3，BOTTOM_SILKSCREEN = 4
const SILK_LAYERS = { top_silkscreen: 3, bottom_silkscreen: 4 };
const ALIGNS = {
  left_top: 1,
  left_middle: 2,
  left_bottom: 3,
  center_top: 4,
  center: 5,
  center_bottom: 6,
  right_top: 7,
  right_middle: 8,
  right_bottom: 9
};

// 构建器模板库里的预设器件（vendor/easyeda-eprj3-skill/templates/library）
const PART_PRESETS = [
  { symbol: 'RES', footprints: ['R0603', 'R0402'], note: '电阻（两脚；也常当挂绳焊盘 / 焊接位用）' },
  { symbol: 'CAP', footprints: ['C0603', 'C0402'], note: '电容' },
  { symbol: 'LED', footprints: ['LED0603'], note: '发光二极管（正负极见构建器极性检查）' },
  { symbol: 'DIODE', footprints: ['SMA'], note: '二极管' },
  { symbol: 'IND', footprints: ['L0603', 'L0402'], note: '电感' }
];

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function hasCjk(s) {
  return /[\u3400-\u9fff\uf900-\ufaff]/.test(String(s));
}

// ---------------------------------------------------------------- 校验
function validateSpec(spec) {
  const errors = [];
  const err = (p, m) => errors.push({ path: p, message: m });

  if (!spec || typeof spec !== 'object') {
    return [{ path: '$', message: '规格必须是 JSON 对象' }];
  }
  if (spec.schemaVersion !== SCHEMA_VERSION) err('schemaVersion', `必须为 "${SCHEMA_VERSION}"`);
  if (typeof spec.wish !== 'string' || !spec.wish.trim()) err('wish', '必须是非空字符串');
  if (typeof spec.summary !== 'string' || !spec.summary.trim()) err('summary', '必须是非空字符串');

  if (!Array.isArray(spec.openQuestions)) {
    err('openQuestions', '必须是数组');
  } else {
    spec.openQuestions.forEach((q, i) => {
      if (!q || typeof q.question !== 'string' || !q.question.trim()) err(`openQuestions[${i}].question`, '必须是非空字符串');
      if (!q || typeof q.why !== 'string') err(`openQuestions[${i}].why`, '必须是字符串');
      if (!q || typeof q.assumeIfUnanswered !== 'string') err(`openQuestions[${i}].assumeIfUnanswered`, '必须是字符串');
    });
  }

  const b = spec.board;
  if (!b || typeof b !== 'object') {
    err('board', '必须是对象');
  } else {
    ['widthMm', 'heightMm', 'thicknessMm'].forEach((k) => {
      if (!isNum(b[k]) || b[k] <= 0) err(`board.${k}`, '必须是大于 0 的数字');
    });
    if (![2, 4].includes(b.layers)) err('board.layers', '只能是 2 或 4（彩色丝印下单只支持双层 / 四层）');
    ['material', 'solderMask', 'surfaceFinish', 'silkscreenProcess'].forEach((k) => {
      if (typeof b[k] !== 'string' || !b[k].trim()) err(`board.${k}`, '必须是非空字符串');
    });
  }

  const ids = new Set();
  if (!Array.isArray(spec.art)) {
    err('art', '必须是数组');
  } else {
    spec.art.forEach((a, i) => {
      const p = `art[${i}]`;
      if (!a || typeof a !== 'object') { err(p, '必须是对象'); return; }
      if (typeof a.id !== 'string' || !a.id.trim()) err(`${p}.id`, '必须是非空字符串');
      else if (ids.has(a.id)) err(`${p}.id`, `id 重复：${a.id}`);
      else ids.add(a.id);
      if (typeof a.file !== 'string' || !a.file.trim()) err(`${p}.file`, '必须是非空字符串');
      if (!Object.prototype.hasOwnProperty.call(SILK_LAYERS, a.layer)) err(`${p}.layer`, '只能是 top_silkscreen / bottom_silkscreen');
      ['xMm', 'yMm', 'widthMm', 'heightMm'].forEach((k) => {
        if (!isNum(a[k])) err(`${p}.${k}`, '必须是数字');
      });
      if (isNum(a.widthMm) && a.widthMm <= 0) err(`${p}.widthMm`, '必须大于 0');
      if (isNum(a.heightMm) && a.heightMm <= 0) err(`${p}.heightMm`, '必须大于 0');
    });
  }

  if (!Array.isArray(spec.texts)) {
    err('texts', '必须是数组');
  } else {
    spec.texts.forEach((t, i) => {
      const p = `texts[${i}]`;
      if (!t || typeof t !== 'object') { err(p, '必须是对象'); return; }
      if (typeof t.id !== 'string' || !t.id.trim()) err(`${p}.id`, '必须是非空字符串');
      else if (ids.has(t.id)) err(`${p}.id`, `id 重复：${t.id}`);
      else ids.add(t.id);
      if (typeof t.content !== 'string' || !t.content.trim()) err(`${p}.content`, '必须是非空字符串');
      if (!Object.prototype.hasOwnProperty.call(SILK_LAYERS, t.layer)) err(`${p}.layer`, '只能是 top_silkscreen / bottom_silkscreen');
      ['xMm', 'yMm', 'heightMm', 'strokeMm'].forEach((k) => {
        if (!isNum(t[k])) err(`${p}.${k}`, '必须是数字');
      });
      if (isNum(t.heightMm) && t.heightMm <= 0) err(`${p}.heightMm`, '必须大于 0');
      if (isNum(t.strokeMm) && t.strokeMm <= 0) err(`${p}.strokeMm`, '必须大于 0');
      if (typeof t.mirror !== 'boolean') err(`${p}.mirror`, '必须是布尔值');
      if (!Object.prototype.hasOwnProperty.call(ALIGNS, t.align)) err(`${p}.align`, '取值不合法');
    });
  }

  const refs = new Set();
  if (!Array.isArray(spec.components) || spec.components.length === 0) {
    err('components', '必须是非空数组（工程格式要求至少 1 个器件）');
  } else {
    spec.components.forEach((c, i) => {
      const p = `components[${i}]`;
      if (!c || typeof c !== 'object') { err(p, '必须是对象'); return; }
      if (typeof c.ref !== 'string' || !/^[A-Za-z]+[0-9]+$/.test(c.ref)) err(`${p}.ref`, '必须是位号（如 R1 / J1）');
      else if (refs.has(c.ref)) err(`${p}.ref`, `位号重复：${c.ref}`);
      else refs.add(c.ref);
      const okSym = typeof c.symbol === 'string' ? c.symbol.trim() : (c.symbol && typeof c.symbol === 'object');
      const okFp = typeof c.footprint === 'string' ? c.footprint.trim() : (c.footprint && typeof c.footprint === 'object');
      if (!okSym) err(`${p}.symbol`, '必须是预设名或内联符号对象');
      if (!okFp) err(`${p}.footprint`, '必须是预设名或内联封装对象');
      if (!c.pins || typeof c.pins !== 'object' || Array.isArray(c.pins)) err(`${p}.pins`, '必须是 { 引脚号: 网络 } 对象');
      ['xMm', 'yMm'].forEach((k) => {
        if (!isNum(c[k])) err(`${p}.${k}`, '必须是数字');
      });
      if (![0, 90, 180, 270].includes(c.rotationDeg)) err(`${p}.rotationDeg`, '只能是 0 / 90 / 180 / 270');
      if (c.lcsc !== null && c.lcsc !== undefined && typeof c.lcsc !== 'string') err(`${p}.lcsc`, '必须是字符串或 null');
    });
  }

  const asm = spec.assembly;
  if (!asm || typeof asm !== 'object') {
    err('assembly', '必须是对象');
  } else {
    if (typeof asm.smt !== 'boolean') err('assembly.smt', '必须是布尔值');
    const pn = asm.panel;
    if (!pn || typeof pn !== 'object') {
      err('assembly.panel', '必须是对象');
    } else {
      if (typeof pn.enabled !== 'boolean') err('assembly.panel.enabled', '必须是布尔值');
      if (typeof pn.vcut !== 'boolean') err('assembly.panel.vcut', '必须是布尔值');
      if (!isNum(pn.railWidthMm) || pn.railWidthMm < 0) err('assembly.panel.railWidthMm', '必须是不小于 0 的数字');
      if (!Number.isInteger(pn.count) || pn.count < 1) err('assembly.panel.count', '必须是不小于 1 的整数');
    }
  }

  const od = spec.order;
  if (!od || typeof od !== 'object') {
    err('order', '必须是对象');
  } else {
    if (!Number.isInteger(od.quantity) || od.quantity < 1) err('order.quantity', '必须是不小于 1 的整数');
    if (typeof od.useFreeSampleCoupon !== 'boolean') err('order.useFreeSampleCoupon', '必须是布尔值');
  }

  if (!Array.isArray(spec.notes)) {
    err('notes', '必须是数组');
  } else {
    spec.notes.forEach((n, i) => {
      if (typeof n !== 'string') err(`notes[${i}]`, '必须是字符串');
    });
  }

  return errors;
}

// ---------------------------------------------------------------- 素材与器件清单
function listArtAssets(caseDir) {
  const artDir = path.join(caseDir, 'art');
  if (!fs.existsSync(artDir)) return [];
  return fs.readdirSync(artDir)
    .filter((f) => /\.(png|jpe?g)$/i.test(f))
    .sort()
    .map((f) => {
      const full = path.join(artDir, f);
      const buf = fs.readFileSync(full);
      const info = imageInfo(buf);
      return {
        file: `art/${f}`,
        bytes: buf.length,
        format: info.format,
        widthPx: info.width,
        heightPx: info.height
      };
    });
}

function artAssetsDigest(assets) {
  if (!assets.length) return '（本案例没有可用图片素材；art 数组必须为空）';
  return assets.map((a) => `- ${a.file}：${a.format.toUpperCase()} ${a.widthPx}×${a.heightPx} 像素，${a.bytes} 字节`).join('\n');
}

function partsDigest() {
  return PART_PRESETS.map((p) => `- symbol=${p.symbol}，footprint 可选 ${p.footprints.join(' / ')}：${p.note}`).join('\n');
}

function ruleDigest(rules) {
  // 只把「程序能自动判定」的规则交给模型，避免把人工流程项塞进提示词
  return rules.rules
    .filter((r) => r.check && (r.check.type === 'metric' || r.check.type === 'range'))
    .map((r) => `- ${r.id}（${r.severity}）：${r.requirement}`)
    .join('\n');
}

// ---------------------------------------------------------------- spec → design.json
function specToDesign(spec, opts) {
  const name = (opts && opts.name) || 'wishboard';
  const boardW = round(mm2mil(spec.board.widthMm), 3);
  const boardH = round(mm2mil(spec.board.heightMm), 3);

  const parts = spec.components.map((c) => {
    const part = { id: c.ref, symbol: c.symbol, footprint: c.footprint, pins: c.pins };
    if (c.value !== undefined && c.value !== null) part.value = c.value;
    return part;
  });

  // 原理图符号自动排成一行（sheet 单位 = 10 mil）
  const schPlace = {};
  spec.components.forEach((c, i) => {
    const col = i % 4;
    const row = Math.floor(i / 4);
    schPlace[c.ref] = [100 + col * 300, 100 + row * 300, 0];
  });

  const pcbPlace = {};
  spec.components.forEach((c) => {
    pcbPlace[c.ref] = [round(mm2mil(c.xMm), 3), round(mm2mil(c.yMm), 3), c.rotationDeg || 0];
  });

  return {
    name,
    sheet: 'Schematic1',
    board: { width: boardW, height: boardH, layers: spec.board.layers },
    parts,
    sch: { place: schPlace, wires: [] },
    pcb: { mode: 'routed', place: pcbPlace, tracks: [], vias: [] }
  };
}

module.exports = {
  SCHEMA_VERSION,
  SILK_LAYERS,
  ALIGNS,
  PART_PRESETS,
  hasCjk,
  validateSpec,
  listArtAssets,
  artAssetsDigest,
  partsDigest,
  ruleDigest,
  specToDesign
};
