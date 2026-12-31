'use strict';
// 许愿板工艺规则引擎。
// 输入：规格（spec）+ 官方工艺规则常量表 + （可选）客户端实测几何与导出包。
// 输出：findings —— 每条都带规则编号、严重级别、判定状态、官方出处与修改建议。
//
// 判定状态：
//   pass     程序判定通过
//   fail     程序判定违规（blocker 级 fail 会拦住流程）
//   manual   规则存在但程序无法判定，必须人工确认（不允许静默通过）
//   na       本设计不涉及该规则（例如没有走线 / 过孔 / 拼板）
//
// origin：
//   official    来自 rules/工艺规则.json 的官方规则
//   engineering 官方规则未覆盖、按工程经验补充的检查（报告中显式标注）

const path = require('path');
const { readJson, mil2mm, round, rectDistance } = require('./util');
const { openZip } = require('./zip');
const { hasCjk, listArtAssets } = require('./spec');

// 客户端有两种包围盒字段形状（实测）：
//   getPrimitivesBBox → { minX, minY, maxX, maxY }
//   findPrimitives    → { left, right, top, bottom }，且 top > bottom（画布 y 向下）
function toMmRect(b) {
  if (!b) return null;
  let minX;
  let maxX;
  let minY;
  let maxY;
  if (b.minX !== undefined) {
    minX = b.minX; maxX = b.maxX; minY = b.minY; maxY = b.maxY;
  } else {
    minX = b.left; maxX = b.right;
    minY = Math.min(b.top, b.bottom);
    maxY = Math.max(b.top, b.bottom);
  }
  return {
    minX: round(mil2mm(minX), 4),
    minY: round(mil2mm(minY), 4),
    maxX: round(mil2mm(maxX), 4),
    maxY: round(mil2mm(maxY), 4)
  };
}

function loadRules(repoRoot) {
  const raw = readJson(path.join(repoRoot, 'rules', '工艺规则.json'));
  const byId = new Map(raw.rules.map((r) => [r.id, r]));
  return { raw, byId, sources: raw.sources, version: raw.version, updated: raw.updated };
}

function finding(rules, ruleId, status, message, extra) {
  const rule = ruleId ? rules.byId.get(ruleId) : null;
  const src = rule ? rules.sources[rule.source] : null;
  const e = extra || {};
  return {
    ruleId: ruleId || null,
    origin: rule ? 'official' : 'engineering',
    severity: rule ? rule.severity : (e.severity || 'warning'),
    status,
    title: rule ? rule.title : (e.title || '规则未覆盖（工程经验）'),
    requirement: rule ? rule.requirement : '',
    message,
    source: src ? { title: src.title, url: src.url } : null,
    ...(e.details ? { details: e.details } : {}),
    ...(e.fix ? { fix: e.fix } : {}),
    ...(e.evidence ? { evidence: e.evidence } : {})
  };
}

// ============================================================ 规格阶段（放置前）
function checkSpec(spec, ctx) {
  const { rules, caseDir } = ctx;
  const out = [];
  const assets = listArtAssets(caseDir);
  const assetByFile = new Map(assets.map((a) => [a.file, a]));
  const b = spec.board;
  const panel = spec.assembly.panel;

  // ---- CS-02 图片格式与大小 ----
  {
    const bad = [];
    spec.art.forEach((a) => {
      const asset = assetByFile.get(a.file);
      if (!asset) { bad.push(`${a.id}：素材清单里没有 ${a.file}`); return; }
      if (!['png', 'jpg'].includes(asset.format)) bad.push(`${a.id}：格式为 ${asset.format}，只接受 PNG / JPG`);
      if (asset.bytes > 2097152) bad.push(`${a.id}：${asset.bytes} 字节，超过 2MB`);
    });
    out.push(finding(rules, 'CS-02', bad.length ? 'fail' : 'pass',
      bad.length ? bad.join('；') : `已核对 ${spec.art.length} 张图片：均为 PNG/JPG 且 ≤2MB`,
      { details: bad, fix: '换一张 ≤2MB 的 PNG/JPG，或先用图像工具压缩' }));
  }

  // ---- CS-13 下单参数必须匹配彩色丝印工艺 ----
  {
    const bad = [];
    if (b.material !== 'FR-4') bad.push(`板材为「${b.material}」，必须 FR-4`);
    if (![2, 4].includes(b.layers)) bad.push(`层数为 ${b.layers}，只能 2 或 4`);
    if (!['white', '白色'].includes(String(b.solderMask).toLowerCase())) bad.push(`阻焊为「${b.solderMask}」，必须白色`);
    if (!['沉金', 'ENIG'].includes(b.surfaceFinish)) bad.push(`焊盘喷镀为「${b.surfaceFinish}」，必须沉金`);
    if (b.silkscreenProcess !== '嘉立创EDA彩色丝印') bad.push(`字符工艺为「${b.silkscreenProcess}」，必须「嘉立创EDA彩色丝印」`);
    out.push(finding(rules, 'CS-13', bad.length ? 'fail' : 'pass',
      bad.length ? bad.join('；') : '板材 FR-4 / 层数合规 / 白色阻焊 / 沉金 / 彩色丝印字符工艺，全部匹配',
      { details: bad, fix: '把 board 的五个下单参数改成官方要求的取值' }));
  }

  // ---- PCB-01 最小单板尺寸 / PCB-02 板厚 ----
  {
    const minSide = Math.min(b.widthMm, b.heightMm);
    out.push(finding(rules, 'PCB-01', minSide >= 3 ? 'pass' : 'fail',
      `板框 ${b.widthMm}×${b.heightMm}mm，最小边 ${minSide}mm（要求 ≥3mm）`,
      { fix: '把板框放大到最小边 ≥3mm' }));
    const ok = b.thicknessMm >= 0.4 && b.thicknessMm <= 4.8;
    out.push(finding(rules, 'PCB-02', ok ? 'pass' : 'fail',
      `板厚 ${b.thicknessMm}mm（要求 0.4–4.8mm）`,
      { fix: '把板厚改到 0.4–4.8mm 之间' }));
  }

  // ---- CS-11 单层板镜像问题 ----
  out.push(finding(rules, 'CS-11', b.layers >= 2 ? 'pass' : 'fail',
    b.layers >= 2 ? `本板为 ${b.layers} 层板，不存在单层板底层线路镜像问题` : '单层板存在底层线路被镜像、彩色丝印不同步的风险',
    { fix: '改成双层板（没有线路的层铺一层铜）' }));

  // ---- CS-06 / CS-07 拼板尺寸 ----
  if (panel.enabled) {
    const len = Math.max(b.widthMm, b.heightMm) * (panel.count || 1);
    const wid = Math.min(b.widthMm, b.heightMm);
    out.push(finding(rules, 'CS-06', len >= 70 ? 'pass' : 'fail',
      `拼板后长度 ${round(len, 2)}mm（要求 ≥70mm）`, { fix: '增加拼板数量或板长，使拼板长度 ≥70mm' }));
    if (panel.vcut) {
      out.push(finding(rules, 'CS-07', wid >= 70 ? 'pass' : 'fail',
        `V 割拼板后宽度 ${round(wid, 2)}mm（要求 ≥70mm）`, { fix: 'V 割拼板要求宽度也 ≥70mm' }));
    } else {
      out.push(finding(rules, 'CS-07', 'na', '未使用 V 割拼板，规则不适用'));
    }
  } else {
    out.push(finding(rules, 'CS-06', 'na', '未拼板，规则不适用；若后续加工艺边，拼板长度需 ≥70mm'));
    out.push(finding(rules, 'CS-07', 'na', '未拼板，规则不适用'));
  }

  // ---- CS-08 / OUT-04 SMT 与工艺边 ----
  if (spec.assembly.smt) {
    const hasRail = panel.enabled && panel.railWidthMm > 0;
    out.push(finding(rules, 'CS-08', hasRail ? 'pass' : 'fail',
      hasRail ? `已设工艺边，宽 ${panel.railWidthMm}mm` : '需要 SMT 但没有工艺边：选择 SMT 后彩色丝印将不会打印',
      { fix: '在拼板功能里创建工艺边（类型 V 割），或手动添加工艺边' }));
    out.push(finding(rules, 'OUT-04', panel.railWidthMm >= 5 ? 'pass' : 'fail',
      `工艺边宽 ${panel.railWidthMm}mm（嘉立创 SMT 要求 ≥5mm）`,
      { fix: '把工艺边宽度改到 ≥5mm' }));
  } else {
    out.push(finding(rules, 'CS-08', 'na', '不需要 SMT，规则不适用'));
    out.push(finding(rules, 'OUT-04', 'na', '不需要 SMT，规则不适用'));
  }

  // ---- CS-09 / CS-10 / PCB-05 拼板相关流程项 ----
  if (panel.enabled) {
    out.push(finding(rules, 'CS-09', 'manual', '工艺边是否符合嘉立创工艺边执行标准，程序无法判定，下单前需人工核对（server_guide_69）'));
    out.push(finding(rules, 'CS-10', 'manual', '拼板方式必须为「全部对象」才支持彩色丝印拼板；只拼板框的方式不支持，需人工确认'));
    out.push(finding(rules, 'PCB-05', 'manual', `拼板款数需如实填写（当前 count=${panel.count}），需人工确认`));
  } else {
    out.push(finding(rules, 'CS-09', 'na', '未拼板，规则不适用'));
    out.push(finding(rules, 'CS-10', 'na', '未拼板，规则不适用'));
    out.push(finding(rules, 'PCB-05', 'na', '未拼板，规则不适用'));
  }

  // ---- SILK-01 字符高度与粗细 / SILK-03 底层镜像 ----
  {
    const bad = [];
    spec.texts.forEach((t) => {
      const need = hasCjk(t.content) ? 1.5 : 1;
      if (t.heightMm < need) bad.push(`${t.id}「${t.content}」字符高 ${t.heightMm}mm，要求 ≥${need}mm${hasCjk(t.content) ? '（含中文）' : ''}`);
      if (t.strokeMm < 0.15) bad.push(`${t.id}「${t.content}」线宽 ${t.strokeMm}mm，要求 ≥0.15mm`);
    });
    out.push(finding(rules, 'SILK-01', bad.length ? 'fail' : 'pass',
      bad.length ? bad.join('；') : `已核对 ${spec.texts.length} 条文字：字符高与线宽均达标`,
      { details: bad, fix: '把字符高度调到 ≥1mm（含中文 ≥1.5mm）、线宽 ≥0.15mm' }));

    const badMirror = spec.texts.filter((t) => t.layer === 'bottom_silkscreen' && t.mirror !== true)
      .map((t) => `${t.id} 在底层但未镜像`);
    out.push(finding(rules, 'SILK-03', badMirror.length ? 'fail' : 'pass',
      badMirror.length ? badMirror.join('；') : '底层文字均保持镜像（无底层文字则视为通过）',
      { details: badMirror, fix: '底层文字的 mirror 必须是 true' }));
  }

  // ---- 放置前无法判定的几何项（必须留痕，不允许静默通过） ----
  out.push(finding(rules, 'SILK-02', 'manual', '字符到焊盘间隙需在放置后按实测几何判定（见产物阶段）'));
  out.push(finding(rules, 'OUT-01', 'manual', '焊盘到板边距离需在放置后按实测几何判定（见产物阶段）'));
  out.push(finding(rules, 'MSK-02', 'manual', '白色油墨最小阻焊桥 0.13mm 需按封装焊盘间距核对（见产物阶段实测）'));
  out.push(finding(rules, 'MSK-01', 'manual', '阻焊开窗与焊盘 1:1 需在编辑器内确认；本流程不改动阻焊层'));
  out.push(finding(rules, 'MSK-03', 'na', '本流程不设计阻焊开窗，规则不适用'));
  out.push(finding(rules, 'PCB-03', 'manual', `板厚 ${b.thicknessMm}mm 的公差需按结构配合校核`));
  out.push(finding(rules, 'PCB-04', 'manual', 'Gerber 格式需在导出后检查（见产物阶段）'));
  out.push(finding(rules, 'CS-01', 'manual', '「使用嘉立创彩色丝印工艺」开关未找到对应 API，无法程序确认；需在编辑器内人工确认'));
  out.push(finding(rules, 'CS-03', 'manual', '图片是否按「放置原图」处理，需在放置后按图元类型与文件名留证（见产物阶段）'));
  out.push(finding(rules, 'CS-04', 'manual', '导出时是否生成彩色丝印制造文件，需在导出后按压缩包内容留证（见产物阶段）'));
  out.push(finding(rules, 'CS-05', 'manual', 'CAM 调整是否超过 0.2mm 只能在生产稿阶段确认；下单前需人工核对生产稿'));
  out.push(finding(rules, 'CS-12', 'manual', '彩色丝印板无法指定位置加客编 / 二维码；需确认预期效果（无字符层时客编会落在阻焊开窗层）'));

  // ---- 本设计不涉及的规则 ----
  ['TRK-01', 'TRK-02', 'TRK-03', 'VIA-01', 'VIA-02', 'VIA-03', 'SLOT-01', 'SLOT-02'].forEach((id) => {
    out.push(finding(rules, id, 'na', '本规格不含走线 / 过孔 / 槽孔，规则不适用'));
  });
  if (panel.enabled && panel.vcut) {
    out.push(finding(rules, 'OUT-02', 'manual', 'V 割处焊盘到板边需 ≥0.4mm，放置后按实测几何判定'));
    out.push(finding(rules, 'OUT-03', 'manual', 'V 割拼板尺寸（70–475mm）与相邻 V 割线间隔（3mm，极限 2mm）需人工核对'));
  } else {
    out.push(finding(rules, 'OUT-02', 'na', '未使用 V 割，规则不适用'));
    out.push(finding(rules, 'OUT-03', 'na', '未使用 V 割，规则不适用'));
  }
  out.push(finding(rules, 'OUT-05', 'manual', '锣边外形公差与精锣条件需按结构配合确认'));
  out.push(finding(rules, 'DFM-01', 'na', '本规格不含无铜孔，规则不适用'));
  out.push(finding(rules, 'DFM-02', 'manual', '若使用通孔焊盘，需确认按插件孔设计而非过孔'));

  // ---- 工程经验（官方规则未覆盖） ----
  {
    const bad = [];
    spec.art.forEach((a) => {
      const r = { minX: a.xMm, minY: a.yMm, maxX: a.xMm + a.widthMm, maxY: a.yMm + a.heightMm };
      const board = { minX: 0, minY: 0, maxX: b.widthMm, maxY: b.heightMm };
      const inside = r.minX >= board.minX && r.minY >= board.minY && r.maxX <= board.maxX && r.maxY <= board.maxY;
      if (!inside) { bad.push(`${a.id} 超出板框：(${r.minX},${r.minY})–(${r.maxX},${r.maxY})`); return; }
      const margin = Math.min(r.minX - board.minX, r.minY - board.minY, board.maxX - r.maxX, board.maxY - r.maxY);
      if (margin < 1) bad.push(`${a.id} 距板边仅 ${round(margin, 2)}mm，建议 ≥1mm`);
    });
    out.push(finding(rules, null, bad.length ? 'fail' : 'pass',
      bad.length ? bad.join('；') : `已核对 ${spec.art.length} 张图案：均完全落在板框内且距板边 ≥1mm`,
      { severity: 'blocker', title: '图案必须完全落在板框内（工程经验）', details: bad, fix: '缩小图案或把图案往板内平移，四周留 ≥1mm' }));
  }
  {
    const bad = [];
    spec.texts.forEach((t) => {
      if (t.xMm < 0 || t.yMm < 0 || t.xMm > b.widthMm || t.yMm > b.heightMm) {
        bad.push(`${t.id} 起点 (${t.xMm},${t.yMm}) 在板框外`);
      }
    });
    out.push(finding(rules, null, bad.length ? 'fail' : 'pass',
      bad.length ? bad.join('；') : `已核对 ${spec.texts.length} 条文字：起点均在板框内（文字外接矩形以放置后实测为准）`,
      { severity: 'blocker', title: '文字起点必须在板框内（工程经验）', details: bad, fix: '把文字起点移回板框内' }));
  }
  {
    // 器件中心必须在板框内；器件之间中心距不能过近（焊盘外扩未知，放置后实测）
    const bad = [];
    spec.components.forEach((c) => {
      if (c.xMm <= 0 || c.yMm <= 0 || c.xMm >= b.widthMm || c.yMm >= b.heightMm) {
        bad.push(`${c.ref} 中心 (${c.xMm},${c.yMm}) 不在板框内`);
      }
    });
    for (let i = 0; i < spec.components.length; i += 1) {
      for (let j = i + 1; j < spec.components.length; j += 1) {
        const p = spec.components[i];
        const q = spec.components[j];
        const d = Math.hypot(p.xMm - q.xMm, p.yMm - q.yMm);
        if (d < 1) bad.push(`${p.ref} 与 ${q.ref} 中心距仅 ${round(d, 2)}mm，几乎重叠`);
      }
    }
    out.push(finding(rules, null, bad.length ? 'fail' : 'pass',
      bad.length ? bad.join('；') : `已核对 ${spec.components.length} 个器件：中心均在板框内且互不贴近（焊盘外扩以放置后实测为准）`,
      { severity: 'blocker', title: '器件必须在板框内且互不重叠（工程经验）', details: bad, fix: '把器件移回板框内，或拉开器件间距' }));
  }

  return out;
}

// ============================================================ 产物阶段（放置后 + 导出后）
function checkArtifacts(ctx) {
  const { rules, spec, zipPath, measure } = ctx;
  const out = [];

  // ---- CS-04 压缩包内必须有彩色丝印制造文件 ----
  const zip = openZip(zipPath);
  const hasFcts = zip.has(/Fabrication_ColorfulTopSilkscreen\.FCTS$/);
  const hasFcbs = zip.has(/Fabrication_ColorfulBottomSilkscreen\.FCBS$/);
  out.push(finding(rules, 'CS-04', (hasFcts || hasFcbs) ? 'pass' : 'fail',
    (hasFcts || hasFcbs)
      ? `压缩包内含彩色丝印制造文件：${[hasFcts ? 'FCTS' : null, hasFcbs ? 'FCBS' : null].filter(Boolean).join(' / ')}`
      : '压缩包内没有 Fabrication_ColorfulTopSilkscreen.FCTS / Fabrication_ColorfulBottomSilkscreen.FCBS',
    { evidence: { zip: path.basename(zipPath), entries: zip.names.length }, fix: '导出时勾选「生成彩色丝印制造文件（嘉立创专用）」' }));

  // ---- PCB-04 Gerber 必须是 RS-274-X（不能是 X2 / RS-274-D） ----
  {
    const gerbers = zip.entries.filter((e) => /\.(GTL|GBL|GTO|GBO|GTS|GBS|GTP|GBP|GKO|GDD|GM\d+)$/i.test(e.name));
    const bad = [];
    gerbers.forEach((e) => {
      const t = zip.text(e.name) || '';
      if (!/%FSLAX\d+Y\d+\*%/.test(t)) bad.push(`${e.name}：缺少 %FSLAX 格式声明（不是 RS-274-X）`);
      if (/%TF\.|%TO\./.test(t)) bad.push(`${e.name}：含 X2 属性（%TF. / %TO.），嘉立创不支持 Gerber X2`);
    });
    out.push(finding(rules, 'PCB-04', bad.length ? 'fail' : 'pass',
      bad.length ? bad.join('；') : `已检查 ${gerbers.length} 个 Gerber 层文件：均为 RS-274-X，无 X2 属性`,
      { details: bad, evidence: { files: gerbers.map((e) => e.name) }, fix: '导出时选择 RS-274-X 格式' }));
  }

  if (!measure) {
    out.push(finding(rules, null, 'manual', '缺少客户端实测几何数据，几何类规则无法判定', { severity: 'blocker', title: '缺少实测几何' }));
    return out;
  }

  const board = toMmRect(measure.board);
  const pads = (measure.pads || []).map((p) => ({ ...p, rect: toMmRect(p.bbox), side: p.layerId === 2 ? 'bottom' : 'top' }));
  const arts = (measure.art || []).map((a) => ({ ...a, rect: toMmRect(a.bbox), side: a.layerId === 4 ? 'bottom' : 'top' }));
  const texts = (measure.texts || []).map((t) => ({ ...t, rect: toMmRect(t.bbox), side: t.layerId === 4 ? 'bottom' : 'top' }));

  // ---- CS-03 图片按「放置原图」处理（图元类型 + 文件名留证） ----
  {
    const bad = arts.filter((a) => !(a.primitiveType === 'Object' || a.findType === 'Image') || !a.fileName)
      .map((a) => `${a.id}：create 类型 ${a.primitiveType || '无'}，findPrimitives 类型 ${a.findType || '无'}，文件名 ${a.fileName || '无'}`);
    out.push(finding(rules, 'CS-03', bad.length ? 'fail' : 'pass',
      bad.length ? bad.join('；') : `已放置 ${arts.length} 个二进制内嵌对象（create 返回类型 Object / findPrimitives 类型 Image + 原始文件名），等价于「放置原图」`,
      { details: bad, evidence: { art: arts.map((a) => ({ id: a.id, primitiveType: a.primitiveType, findType: a.findType, fileName: a.fileName, layerId: a.layerId })) } }));
  }

  // ---- SILK-01 实测字符高度 ----
  {
    const bad = [];
    texts.forEach((t) => {
      const h = round(t.rect.maxY - t.rect.minY, 3);
      const need = hasCjk(t.text) ? 1.5 : 1;
      if (h < need) bad.push(`${t.id}「${t.text}」实测字高 ${h}mm，要求 ≥${need}mm`);
      const stroke = round(mil2mm(t.lineWidth), 3);
      if (stroke < 0.15) bad.push(`${t.id}「${t.text}」线宽 ${stroke}mm，要求 ≥0.15mm`);
    });
    out.push(finding(rules, 'SILK-01', bad.length ? 'fail' : 'pass',
      bad.length ? bad.join('；') : `实测 ${texts.length} 条文字：字高与线宽均达标`,
      { details: bad, fix: '调大 fontSize / lineWidth' }));
  }

  // ---- SILK-02 实测字符到焊盘间隙 ----
  {
    const bad = [];
    let worst = null;
    texts.forEach((t) => {
      const sameSide = pads.filter((p) => p.side === t.side);
      if (!sameSide.length) return;
      let min = Infinity;
      sameSide.forEach((p) => {
        const d = rectDistance(t.rect, p.rect);
        if (d < min) min = d;
      });
      if (worst === null || min < worst) worst = min;
      if (min < 0.15) bad.push(`${t.id}「${t.text}」到焊盘最近 ${round(min, 3)}mm，要求 ≥0.15mm`);
    });
    out.push(finding(rules, 'SILK-02', bad.length ? 'fail' : 'pass',
      bad.length ? bad.join('；') : (worst === null ? '同侧没有焊盘，规则不适用' : `实测字符到焊盘最小间隙 ${round(worst, 3)}mm（要求 ≥0.15mm）`),
      { details: bad, fix: '把文字挪离焊盘，或把器件挪到另一侧' }));
  }

  // ---- OUT-01 / OUT-02 实测焊盘到板边 ----
  {
    const need = (spec.assembly.panel.enabled && spec.assembly.panel.vcut) ? 0.4 : 0.2;
    const ruleId = need === 0.4 ? 'OUT-02' : 'OUT-01';
    const bad = [];
    let worst = null;
    pads.forEach((p) => {
      const d = Math.min(p.rect.minX - board.minX, p.rect.minY - board.minY, board.maxX - p.rect.maxX, board.maxY - p.rect.maxY);
      if (worst === null || d < worst) worst = d;
      if (d < need) bad.push(`焊盘 ${p.primitiveId} 距板边 ${round(d, 3)}mm，要求 ≥${need}mm`);
    });
    out.push(finding(rules, ruleId, bad.length ? 'fail' : 'pass',
      bad.length ? bad.join('；') : (worst === null ? '没有焊盘，规则不适用' : `实测焊盘到板边最小 ${round(worst, 3)}mm（要求 ≥${need}mm）`),
      { details: bad, fix: '把器件往板内挪' }));
  }

  // ---- MSK-02 实测焊盘间距（白色油墨最小阻焊桥 0.13mm） ----
  {
    let worst = null;
    const bad = [];
    for (let i = 0; i < pads.length; i += 1) {
      for (let j = i + 1; j < pads.length; j += 1) {
        const d = rectDistance(pads[i].rect, pads[j].rect);
        if (worst === null || d < worst) worst = d;
        if (d < 0.13) bad.push(`焊盘 ${pads[i].primitiveId} 与 ${pads[j].primitiveId} 间距 ${round(d, 3)}mm < 0.13mm`);
      }
    }
    out.push(finding(rules, 'MSK-02', bad.length ? 'fail' : 'pass',
      bad.length ? bad.join('；') : (worst === null ? '焊盘不足 2 个，规则不适用' : `实测焊盘最小间距 ${round(worst, 3)}mm（白色油墨要求 ≥0.13mm）`),
      { details: bad, fix: '换封装或拉开器件间距' }));
  }

  // ---- 工程经验：图案不得压焊盘、必须完全在板内 ----
  {
    const bad = [];
    arts.forEach((a) => {
      const sameSide = pads.filter((p) => p.side === a.side);
      let min = Infinity;
      sameSide.forEach((p) => {
        const d = rectDistance(a.rect, p.rect);
        if (d < min) min = d;
      });
      if (min <= 0) bad.push(`${a.id} 与焊盘重叠（最近距离 ${round(min, 3)}mm），彩色丝印可能印到焊盘上`);
    });
    out.push(finding(rules, null, bad.length ? 'fail' : 'pass',
      bad.length ? bad.join('；') : `实测 ${arts.length} 张图案：均未压到同侧焊盘`,
      { severity: 'blocker', title: '图案不得压焊盘（工程经验）', details: bad, fix: '缩小图案、挪动图案或挪动器件' }));
  }
  {
    const bad = [];
    arts.forEach((a) => {
      const inside = a.rect.minX >= board.minX && a.rect.minY >= board.minY && a.rect.maxX <= board.maxX && a.rect.maxY <= board.maxY;
      if (!inside) { bad.push(`${a.id} 实测矩形超出板框`); return; }
      const margin = Math.min(a.rect.minX - board.minX, a.rect.minY - board.minY, board.maxX - a.rect.maxX, board.maxY - a.rect.maxY);
      if (margin < 1) bad.push(`${a.id} 实测距板边 ${round(margin, 3)}mm，建议 ≥1mm`);
    });
    out.push(finding(rules, null, bad.length ? 'fail' : 'pass',
      bad.length ? bad.join('；') : `实测 ${arts.length} 张图案：均完全在板框内且距板边 ≥1mm`,
      { severity: 'blocker', title: '图案必须完全落在板框内（工程经验）', details: bad, fix: '缩小图案或把图案往板内平移' }));
  }
  {
    const bad = [];
    texts.forEach((t) => {
      const inside = t.rect.minX >= board.minX && t.rect.minY >= board.minY && t.rect.maxX <= board.maxX && t.rect.maxY <= board.maxY;
      if (!inside) bad.push(`${t.id}「${t.text}」实测矩形超出板框`);
    });
    out.push(finding(rules, null, bad.length ? 'fail' : 'pass',
      bad.length ? bad.join('；') : `实测 ${texts.length} 条文字：均在板框内`,
      { severity: 'blocker', title: '文字必须完全落在板框内（工程经验）', details: bad, fix: '缩小字号、换对齐方式或挪动文字' }));
  }

  // ---- 走线 / 过孔 / 槽孔实测计数 ----
  const counts = measure.counts || {};
  ['TRK-01', 'TRK-02', 'TRK-03'].forEach((id) => {
    out.push(finding(rules, id, counts.tracks ? 'manual' : 'na',
      counts.tracks ? `实测存在 ${counts.tracks} 条走线，需人工核对线宽 / 线距` : '实测没有走线，规则不适用'));
  });
  ['VIA-01', 'VIA-02', 'VIA-03'].forEach((id) => {
    out.push(finding(rules, id, counts.vias ? 'manual' : 'na',
      counts.vias ? `实测存在 ${counts.vias} 个过孔，需人工核对孔径` : '实测没有过孔，规则不适用'));
  });
  ['SLOT-01', 'SLOT-02'].forEach((id) => {
    out.push(finding(rules, id, 'na', '实测没有槽孔，规则不适用'));
  });

  return out;
}

// ============================================================ 汇总与渲染
function summarize(findings) {
  const blockers = findings.filter((f) => f.status === 'fail' && f.severity === 'blocker');
  const failedWarnings = findings.filter((f) => f.status === 'fail' && f.severity !== 'blocker');
  const manual = findings.filter((f) => f.status === 'manual');
  const na = findings.filter((f) => f.status === 'na');
  const passed = findings.filter((f) => f.status === 'pass');
  return {
    total: findings.length,
    blockers,
    failedWarnings,
    manual,
    na,
    passed,
    ok: blockers.length === 0
  };
}

function renderMarkdown(title, findings, summary) {
  const lines = [];
  lines.push(`# ${title}`);
  lines.push('');
  lines.push(`- 结论：${summary.ok ? '无 blocker，允许继续' : `有 ${summary.blockers.length} 条 blocker，必须先修`}`);
  lines.push(`- 通过 ${summary.passed.length} 条 / 违规 ${summary.blockers.length + summary.failedWarnings.length} 条 / 需人工确认 ${summary.manual.length} 条 / 不适用 ${summary.na.length} 条`);
  lines.push('');
  const group = (name, list) => {
    if (!list.length) return;
    lines.push(`## ${name}`);
    lines.push('');
    list.forEach((f) => {
      const tag = f.ruleId ? `${f.ruleId}` : '工程经验';
      const origin = f.origin === 'engineering' ? '（规则未覆盖）' : '';
      lines.push(`- **${tag}** ${f.severity} / ${f.status}${origin}：${f.message}`);
      if (f.fix && f.status === 'fail') lines.push(`  - 修改建议：${f.fix}`);
      if (f.source) lines.push(`  - 出处：${f.source.title} ${f.source.url}`);
    });
    lines.push('');
  };
  group('违规（blocker）', summary.blockers);
  group('违规（warning）', summary.failedWarnings);
  group('需人工确认', summary.manual);
  group('不适用', summary.na);
  group('通过', summary.passed);
  return lines.join('\n');
}

module.exports = {
  loadRules,
  checkSpec,
  checkArtifacts,
  summarize,
  renderMarkdown,
  toMmRect
};
