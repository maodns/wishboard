#!/usr/bin/env node
'use strict';
// 许愿板命令行入口。
//
//   node bin/wish.js spec       --case cases/<name> [--model deepseek] [--max-repair 2]
//   node bin/wish.js art        --case cases/<name> [--max-colors 8] [--min-line-mm 0.15] [--apply]
//   node bin/wish.js dfm        --case cases/<name>
//   node bin/wish.js build      --case cases/<name>
//   node bin/wish.js fabricate  --case cases/<name>
//   node bin/wish.js verify     --case cases/<name>
//   node bin/wish.js cost       --case cases/<name>
//   node bin/wish.js all        --case cases/<name> [--model deepseek] [--reuse-spec]
//
// 流程：许愿 →（模型）规格 → 图案规整 → 工艺规则自检 → 工程 → 客户端放置/实测/导出 → 产物校验 → 成本与可采购性。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const { parseArgs, readJson, writeJson, mm2mil, round } = require('../lib/util');
const specLib = require('../lib/spec');
const dfm = require('../lib/dfm');
const client = require('../lib/client');
const llm = require('../lib/llm');
const costLib = require('../lib/cost');
const artwork = require('../lib/artwork');

const repoRoot = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const cmd = argv[0];
const args = parseArgs(argv.slice(1));

// `wish.js --help` / `-h` 时 cmd 本身就是 '--help'，parseArgs 只看 argv.slice(1) 会漏掉
const wantsHelp = !cmd || cmd === 'help' || cmd === '--help' || cmd === '-h'
  || args.help === true || args.h === true
  || argv.includes('--help') || argv.includes('-h');

if (wantsHelp) {
  console.log(`许愿板 wishboard

用法：
  node bin/wish.js <命令> --case <案例目录> [选项]

命令：
  spec       调模型把许愿变成规格，并做规格级工艺自检（必要时让模型自修复）
  art        图案规整：限色 / 去细碎纹理 / 限最小线宽，产出规整图与前后对比图
  dfm        只对已有 spec.json 重跑规格级工艺自检
  build      规格 → design.json → 嘉立创 EDA 工程（调用 vendor/easyeda-eprj3-skill）
  fabricate  客户端内放置图案/文字、实测几何、导出带彩色丝印制造文件的 Gerber
  verify     产物级校验（压缩包内容 + Gerber 格式 + 实测几何规则）
  manufacture 导出 BOM + 网表 + 坐标文件，并比对原理图 ↔ PCB 网表一致性
  cost       成本与可采购性报告
  order      打下单提交包（Gerber + BOM + 坐标文件）并生成 CS-13 下单参数核对清单（不会自动下单）
  all        以上全部（默认重新生成规格；加 --reuse-spec 则沿用已有 spec.json）

选项：
  --model <key>     agent/models.json 里的厂商键（deepseek / qwen / glm / minimax / nvidia / ...）
  --max-repair <n>  模型自修复轮数上限（默认 2）
  --reuse-spec      all 模式下沿用已有 spec.json，不调模型
  --cli <path>      lceda-pro 可执行文件（默认走 PATH 或 LCEDA_PRO_CLI）
  --order           all 模式下额外打下单提交包与 CS-13 核对清单（不会下单）

art 专用：
  --max-colors <n>    颜色数上限（默认 8；工程经验值，官方未规定）
  --min-line-mm <x>   最小线宽 mm（默认 0.15；工程经验值，参考 SILK-01 字符粗细口径）
  --apply             把 spec.json 里的 art[].file 改成规整后的图（默认只产出，不改规格）
`);
  process.exit(0);
}

if (!args.case) {
  console.error('缺少 --case <案例目录>');
  process.exit(2);
}

const caseDir = path.resolve(String(args.case));
const artifactsDir = path.join(caseDir, 'artifacts');
const projectDir = path.join(caseDir, 'project');
const rules = dfm.loadRules(repoRoot);
const maxRepair = args['max-repair'] === undefined ? 2 : Number(args['max-repair']);

const p = (...rest) => path.join(caseDir, ...rest);
const exists = (f) => fs.existsSync(f);

function fail(msg, code = 1) {
  console.error(msg);
  process.exit(code);
}

function projectName() {
  return path.basename(caseDir).replace(/[^A-Za-z0-9_-]/g, '-');
}

function loadSpec() {
  const f = p('spec.json');
  if (!exists(f)) fail(`找不到 ${f}，先运行 spec（或手写 spec.json）`);
  const spec = readJson(f);
  const errors = specLib.validateSpec(spec);
  if (errors.length) {
    console.error('spec.json 不合法：');
    errors.forEach((e) => console.error(`  - ${e.path}: ${e.message}`));
    process.exit(1);
  }
  return spec;
}

function loadMeasure() {
  const f = path.join(artifactsDir, 'measure.json');
  return exists(f) ? readJson(f) : null;
}

// ============================================================ spec：模型出规格 + 自检 + 自修复
function fillTemplate(tpl, vars) {
  return tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
}

function violationsForRepair(schemaErrors, findings) {
  const list = [];
  schemaErrors.forEach((e) => list.push({ kind: 'schema', path: e.path, message: e.message }));
  const sum = dfm.summarize(findings);
  sum.blockers.forEach((f) => list.push({
    kind: 'dfm',
    ruleId: f.ruleId,
    severity: f.severity,
    message: f.message,
    fix: f.fix || null
  }));
  return list;
}

async function callModel(modelKey, messages) {
  const models = readJson(path.join(repoRoot, 'agent', 'models.json')).vendors;
  const v = models[modelKey];
  if (!v) fail(`agent/models.json 里没有厂商键「${modelKey}」，可选：${Object.keys(models).join(' / ')}`, 2);
  const apiKey = process.env[v.apiKeyEnv];
  if (!apiKey) fail(`缺少环境变量 ${v.apiKeyEnv}（${v.vendor} 的接口密钥）`, 2);

  const base = {
    baseUrl: v.baseUrl,
    apiKey,
    model: v.model,
    messages,
    temperature: 0.2,
    maxTokens: 12000   // 推理型模型（如 GLM 免费档）会先输出思考过程，4096 会被截断成半截 JSON
  };
  try {
    return await llm.chat({ ...base, jsonMode: true });
  } catch (e) {
    const body = e && e.detail && e.detail.body ? String(e.detail.body) : '';
    const status = e && e.detail ? e.detail.status : undefined;
    if ((status === 400 || status === 422) && /response_format|json_object/i.test(body)) {
      // 个别模型不支持 response_format，退回纯文本 + JSON 抽取
      return await llm.chat({ ...base, jsonMode: false });
    }
    throw e;
  }
}

async function runSpec() {
  const modelKey = String(args.model || 'deepseek');
  const wishFile = p('wish.md');
  if (!exists(wishFile)) fail(`找不到 ${wishFile}（许愿原文 + 素材说明）`);
  const wish = fs.readFileSync(wishFile, 'utf8');

  const assets = specLib.listArtAssets(caseDir);
  const systemTpl = fs.readFileSync(path.join(repoRoot, 'agent', 'system-prompt.md'), 'utf8');
  const repairTpl = fs.readFileSync(path.join(repoRoot, 'agent', 'repair-prompt.md'), 'utf8');

  const systemPrompt = fillTemplate(systemTpl, {
    RULE_DIGEST: specLib.ruleDigest(rules.raw),
    ART_ASSETS: specLib.artAssetsDigest(assets),
    PARTS: specLib.partsDigest(),
    WISH: wish
  });

  const attempts = [];
  let messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: '请根据上面的许愿输出规格 JSON。' }
  ];
  let spec = null;
  let findings = [];
  let schemaErrors = [];

  for (let round = 0; round <= maxRepair; round += 1) {
    const kind = round === 0 ? 'initial' : 'repair';
    const res = await callModel(modelKey, messages);
    const parsed = res.json;
    const rec = {
      round,
      kind,
      model: res.model,
      finishReason: res.finishReason,
      usage: res.usage,
      contentBytes: Buffer.byteLength(res.content || '', 'utf8'),
      jsonParsed: !!parsed
    };

    if (!parsed) {
      rec.error = '模型输出不是可解析的 JSON';
      attempts.push(rec);
      schemaErrors = [{ path: '$', message: '上一次输出不是合法 JSON，请只输出一个 JSON 对象' }];
      findings = [];
      if (round === maxRepair) break;
      messages = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: '上一次输出不是合法 JSON。请重新输出一个 JSON 对象，不要任何解释文字。' }
      ];
      continue;
    }

    spec = parsed;
    schemaErrors = specLib.validateSpec(spec);
    findings = schemaErrors.length ? [] : dfm.checkSpec(spec, { rules, caseDir });
    const sum = dfm.summarize(findings);
    rec.schemaErrors = schemaErrors.length;
    rec.dfmBlockers = sum.blockers.length;
    rec.dfmManual = sum.manual.length;
    attempts.push(rec);

    if (!schemaErrors.length && !sum.blockers.length) break;
    if (round === maxRepair) break;

    const violations = violationsForRepair(schemaErrors, findings);
    const repairPrompt = fillTemplate(repairTpl, {
      VIOLATIONS: JSON.stringify(violations, null, 2),
      SPEC: JSON.stringify(spec, null, 2)
    });
    messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: repairPrompt }
    ];
  }

  const meta = {
    generatedAt: new Date().toISOString(),
    vendorKey: modelKey,
    vendor: readJson(path.join(repoRoot, 'agent', 'models.json')).vendors[modelKey].vendor,
    model: readJson(path.join(repoRoot, 'agent', 'models.json')).vendors[modelKey].model,
    promptSha256: crypto.createHash('sha256').update(systemPrompt, 'utf8').digest('hex'),
    artAssets: assets,
    maxRepair,
    attempts,
    finalOk: !!spec && !schemaErrors.length && dfm.summarize(findings).blockers.length === 0
  };

  if (spec) writeJson(p('spec.json'), spec);
  writeJson(p('spec.meta.json'), meta);
  if (spec) {
    writeJson(path.join(artifactsDir, 'dfm.spec.json'), { findings, summary: stripFindings(dfm.summarize(findings)) });
    fs.writeFileSync(path.join(artifactsDir, 'dfm.spec.md'), dfm.renderMarkdown('规格阶段工艺自检', findings, dfm.summarize(findings)), 'utf8');
  }

  const sum = dfm.summarize(findings);
  console.log(JSON.stringify({
    stage: 'spec',
    ok: meta.finalOk,
    attempts: attempts.length,
    schemaErrors: schemaErrors.length,
    blockers: sum.blockers.length,
    manual: sum.manual.length,
    spec: p('spec.json'),
    meta: p('spec.meta.json')
  }, null, 2));

  if (!spec) fail('模型没有产出可解析的规格');
  if (schemaErrors.length) {
    console.error('规格仍不合法：');
    schemaErrors.forEach((e) => console.error(`  - ${e.path}: ${e.message}`));
    process.exit(1);
  }
  if (sum.blockers.length) {
    console.error('规格仍有 blocker，未通过工艺自检（详见 artifacts/dfm.spec.md）：');
    sum.blockers.forEach((f) => console.error(`  - ${f.ruleId || '工程经验'}：${f.message}`));
    process.exit(1);
  }
  return spec;
}

function stripFindings(sum) {
  return {
    total: sum.total,
    ok: sum.ok,
    blockers: sum.blockers.length,
    failedWarnings: sum.failedWarnings.length,
    manual: sum.manual.length,
    na: sum.na.length,
    passed: sum.passed.length
  };
}

// ============================================================ art：图案规整（A2）
// 产出：artifacts/art/<id>.reg.png（规整图）、artifacts/art/<id>.compare.png（前后对比）
//       artifacts/art.report.json + artifacts/art.report.md
// 默认**不改动 spec.json**：规整是可选步骤，是否采用由人决定；加 --apply 才把 art[].file 指向规整图。
function runArt() {
  const spec = loadSpec();
  fs.mkdirSync(path.join(artifactsDir, 'art'), { recursive: true });

  const maxColors = args['max-colors'] === undefined ? undefined : Number(args['max-colors']);
  const minLineMm = args['min-line-mm'] === undefined ? undefined : Number(args['min-line-mm']);
  const apply = !!args.apply;

  const items = [];
  const manual = [];

  spec.art.forEach((a) => {
    const src = p(a.file);
    if (!exists(src)) {
      manual.push({ id: a.id, file: a.file, reason: '素材文件不存在' });
      return;
    }
    let r;
    try {
      r = artwork.regularize(src, {
        widthMm: a.widthMm,
        heightMm: a.heightMm,
        ...(maxColors !== undefined ? { maxColors } : {}),
        ...(minLineMm !== undefined ? { minLineMm } : {})
      });
    } catch (e) {
      manual.push({ id: a.id, file: a.file, reason: `规整失败：${e && e.message ? e.message : e}` });
      return;
    }
    if (!r.ok) {
      manual.push({ id: a.id, file: a.file, reason: r.reason });
      return;
    }

    const base = path.basename(a.file).replace(/\.[^.]+$/, '');
    const regRel = path.join('artifacts', 'art', `${base}.reg.png`);
    const cmpRel = path.join('artifacts', 'art', `${base}.compare.png`);
    fs.writeFileSync(p(regRel), r.output.buffer);
    fs.writeFileSync(p(cmpRel), artwork.encodePng(r.compare.image));

    items.push({
      id: a.id,
      source: a.file,
      regularized: regRel.replace(/\\/g, '/'),
      compare: cmpRel.replace(/\\/g, '/'),
      params: r.params,
      palette: r.palette,
      steps: r.steps,
      before: r.before,
      after: r.after,
      thinCompare: r.thinCompare,
      thinResidual: r.thinResidual
    });

    if (apply) a.file = regRel.replace(/\\/g, '/');
  });

  const report = {
    generatedAt: new Date().toISOString(),
    origin: 'engineering',
    originNote: '官方规则表未规定彩色丝印图案的颜色数上限与最小线宽；本报告所有阈值均为工程经验默认值，minLineMm 参考 SILK-01 字符粗细口径（0.15mm），不能当作官方图案要求。',
    applied: apply,
    items,
    manual
  };
  writeJson(path.join(artifactsDir, 'art.report.json'), report);

  const md = [];
  md.push('# 图案规整报告（A2）');
  md.push('');
  md.push(`- 生成时间：${report.generatedAt}`);
  md.push(`- 口径：**工程经验**。官方规则表未规定彩色丝印图案的颜色数上限与最小线宽；阈值参考 SILK-01 字符粗细口径（0.15mm），不能当作官方图案要求。`);
  md.push(`- 是否已写回 spec.json：${apply ? '是（art[].file 已指向规整图）' : '否（只产出，未改规格）'}`);
  md.push('');
  if (manual.length) {
    md.push('## 需人工处理');
    md.push('');
    manual.forEach((m) => md.push(`- **${m.id}**（${m.file}）：${m.reason}`));
    md.push('');
  }
  items.forEach((it) => {
    md.push(`## ${it.id}`);
    md.push('');
    md.push(`- 输入：${it.source} → 规整图：\`${it.regularized}\`；前后对比：\`${it.compare}\``);
    md.push(`- 参数：最多 ${it.params.maxColors} 色、最小线宽 ${it.params.minLineMm}mm、alpha 阈值 ${it.params.alphaCutoff}`);
    if (it.params.mmPerPx) {
      md.push(`- 换算：放置 ${it.params.widthMm}×${it.params.heightMm}mm / ${it.before.widthPx}×${it.before.heightPx}px = ${it.params.mmPerPx} mm/px → 最小线宽 ${it.params.minLinePx}px、最小色块 ${it.params.minAreaPx}px²`);
    } else {
      md.push('- ⚠️ 规格里没有图案放置尺寸，无法把 mm 阈值换算成像素；细线与细碎纹理两步已跳过');
    }
    md.push(`- 颜色数：${it.before.colors} → **${it.after.colors}**（调色板：${it.palette.map((c) => c.hex).join(' ')}）`);
    md.push(`- 文件大小：${it.before.bytes} → ${it.after.bytes} 字节`);
    if (it.thinCompare) {
      md.push(`- 细线（限色去碎后）：${it.thinCompare.beforeThicken} → **${it.thinCompare.afterThicken}** 像素（减少 ${it.thinCompare.reducedPct}%）`);
    }
    md.push(`- 残留细线：${it.thinResidual.pixels} 像素（占不透明像素 ${it.thinResidual.pctOfOpaque}%）——${it.thinResidual.note}`);
    md.push('- 步骤：');
    it.steps.forEach((s) => md.push(`  - ${JSON.stringify(s)}`));
    md.push('');
  });
  fs.writeFileSync(path.join(artifactsDir, 'art.report.md'), md.join('\n') + '\n', 'utf8');

  if (apply) {
    writeJson(p('spec.json'), spec);
  }

  console.log(JSON.stringify({
    stage: 'art',
    ok: manual.length === 0,
    regularized: items.length,
    manual: manual.length,
    applied: apply,
    report: path.join(artifactsDir, 'art.report.md')
  }, null, 2));

  if (manual.length) {
    manual.forEach((m) => console.error(`  - ${m.id}：${m.reason}`));
    process.exit(1);
  }
  return spec;
}

// ============================================================ dfm：只重跑规格级自检
function runDfm() {
  const spec = loadSpec();
  const findings = dfm.checkSpec(spec, { rules, caseDir });
  const sum = dfm.summarize(findings);
  fs.mkdirSync(artifactsDir, { recursive: true });
  writeJson(path.join(artifactsDir, 'dfm.spec.json'), { findings, summary: stripFindings(sum) });
  fs.writeFileSync(path.join(artifactsDir, 'dfm.spec.md'), dfm.renderMarkdown('规格阶段工艺自检', findings, sum), 'utf8');
  console.log(JSON.stringify({ stage: 'dfm', ok: sum.ok, blockers: sum.blockers.length, manual: sum.manual.length, report: path.join(artifactsDir, 'dfm.spec.md') }, null, 2));
  if (!sum.ok) {
    sum.blockers.forEach((f) => console.error(`  - ${f.ruleId || '工程经验'}：${f.message}`));
    process.exit(1);
  }
  return spec;
}

// ============================================================ build：规格 → 工程
// 注意：工程目录一旦被客户端打开过，Windows 下会被句柄占住，删不掉（实测：icacls 报 Access is denied，
// 目录进入 delete-pending 状态）。所以每次构建都写到一个**全新的** out/project-<时间戳> 目录，
// 再把当前生效的工程路径记到 artifacts/active-project.json，fabricate 阶段按它打开。
function stamp() {
  const d = new Date();
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
}

function activeProjectFile() {
  return path.join(artifactsDir, 'active-project.json');
}

function runBuild() {
  const spec = loadSpec();
  const name = projectName();
  const design = specLib.specToDesign(spec, { name });
  writeJson(p('design.json'), design);

  const builder = path.join(repoRoot, 'vendor', 'easyeda-eprj3-skill', 'scripts', 'build.js');
  if (!exists(builder)) {
    fail('找不到构建器 vendor/easyeda-eprj3-skill（子模块未初始化？运行：git submodule update --init --recursive）');
  }

  const outRoot = p('out');
  fs.mkdirSync(outRoot, { recursive: true });
  const buildDir = path.join(outRoot, `project-${stamp()}`);
  fs.mkdirSync(buildDir, { recursive: true });

  const r = spawnSync(process.execPath, [
    builder,
    '--design', p('design.json'),
    '--dir', buildDir,
    '--report', p('build.json'),
    '--force'
  ], { encoding: 'utf8', timeout: 300000, maxBuffer: 32 * 1024 * 1024 });

  const out = String(r.stdout || '') + String(r.stderr || '');
  if (r.status !== 0) {
    console.error(out.slice(-4000));
    fail('构建工程失败');
  }
  const report = exists(p('build.json')) ? readJson(p('build.json')) : null;
  const eprj = fs.readdirSync(buildDir).find((f) => /\.eprj3$/i.test(f));
  if (!eprj) fail('构建完成但没有找到 .eprj3 工程文件');

  fs.mkdirSync(artifactsDir, { recursive: true });
  writeJson(activeProjectFile(), {
    builtAt: new Date().toISOString(),
    dir: buildDir,
    eprj: path.join(buildDir, eprj),
    design: p('design.json'),
    report: p('build.json')
  });
  // 新工程里没有上一次的图元，旧的清理清单作废
  try { fs.rmSync(path.join(artifactsDir, 'placed.json'), { force: true }); } catch (e) { /* 忽略 */ }

  // 顺手清理旧的构建目录（被句柄占住的会失败，忽略即可）
  try {
    fs.readdirSync(outRoot)
      .filter((d) => /^project-/.test(d) && path.join(outRoot, d) !== buildDir)
      .forEach((d) => {
        try { fs.rmSync(path.join(outRoot, d), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch (e) { /* 被占用，留着 */ }
      });
  } catch (e) { /* 忽略 */ }

  console.log(JSON.stringify({
    stage: 'build',
    ok: true,
    project: path.join(buildDir, eprj),
    lint: report && report.lint ? report.lint.score : null,
    drc: report && report.drc ? report.drc.score : null,
    netcheck: report && report.netcheck ? report.netcheck.match : null,
    issues: report && report.issues ? report.issues.length : null
  }, null, 2));
  return spec;
}

// ============================================================ fabricate：客户端放置 + 实测 + 导出
function runFabricate() {
  const spec = loadSpec();
  const actFile = activeProjectFile();
  if (!exists(actFile)) fail('找不到构建记录 artifacts/active-project.json，先运行 build');
  const active = readJson(actFile);
  const projectPath = active.eprj;
  if (!projectPath || !exists(projectPath)) fail('构建记录里的工程文件不存在：' + projectPath + '，请重新运行 build');

  const cli = args.cli ? String(args.cli) : undefined;
  const pre = client.preflight(cli);
  const doctorOk = pre.doctor && pre.doctor.value ? pre.doctor.value.connected !== false : true;
  if (!doctorOk) {
    console.error(JSON.stringify(pre.doctor, null, 2));
    fail('lceda-pro doctor 未通过：客户端没连上');
  }

  const art = spec.art.map((a) => ({
    id: a.id,
    layerId: specLib.SILK_LAYERS[a.layer],
    xMil: round(mm2mil(a.xMm), 3),
    yMil: round(mm2mil(a.yMm), 3),
    widthMil: round(mm2mil(a.widthMm), 3),
    heightMil: round(mm2mil(a.heightMm), 3),
    fileName: path.basename(a.file)
  }));
  const texts = spec.texts.map((t) => ({
    id: t.id,
    content: t.content,
    layerId: specLib.SILK_LAYERS[t.layer],
    xMil: round(mm2mil(t.xMm), 3),
    yMil: round(mm2mil(t.yMm), 3),
    heightMil: round(mm2mil(t.heightMm), 3),
    fontSizeMil: round(mm2mil(t.heightMm), 3),
    lineWidthMil: round(mm2mil(t.strokeMm), 3),
    mirror: !!t.mirror
  }));
  const artSrc = spec.art.map((a) => p(a.file));

  let cleanup = { objects: [], strings: [] };
  const placedFile = path.join(artifactsDir, 'placed.json');
  if (exists(placedFile)) {
    try { cleanup = readJson(placedFile); } catch (e) { /* 忽略 */ }
  }

  const body = fs.readFileSync(path.join(repoRoot, 'client', 'fabricate.js'), 'utf8');
  const outName = `${projectName()}_Gerber.zip`;

  const res = client.runInClient({
    cli,
    projectPath,
    body,
    args: { art, texts, cleanup, gerberName: outName.replace(/\.zip$/i, ''), colorSilkscreen: true },
    artSrc,
    outName,
    mode: 'offline',
    backDir: artifactsDir
  });

  writeJson(path.join(artifactsDir, 'fabricate.log.json'), { ok: res.ok, log: res.log, error: res.error || null });

  if (!res.ok) {
    console.error('客户端执行失败：' + JSON.stringify(res.error || res).slice(0, 1500));
    process.exit(1);
  }

  const v = res.value;
  writeJson(path.join(artifactsDir, 'measure.json'), v);
  writeJson(placedFile, {
    objects: (v.art || []).map((a) => a.primitiveId),
    strings: (v.texts || []).map((t) => t.primitiveId)
  });

  console.log(JSON.stringify({
    stage: 'fabricate',
    ok: true,
    gerber: path.join(artifactsDir, outName),
    bytes: v.gerber ? v.gerber.size : null,
    art: (v.art || []).length,
    texts: (v.texts || []).length,
    pads: (v.pads || []).length,
    warnings: v.warnings || []
  }, null, 2));
  return spec;
}

// ============================================================ verify：产物级校验
function runVerify() {
  const spec = loadSpec();
  const outName = `${projectName()}_Gerber.zip`;
  const zipPath = path.join(artifactsDir, outName);
  if (!exists(zipPath)) fail(`找不到 ${zipPath}，先运行 fabricate`);
  const measure = loadMeasure();

  const findings = dfm.checkArtifacts({ rules, spec, zipPath, measure });
  const sum = dfm.summarize(findings);
  writeJson(path.join(artifactsDir, 'dfm.artifact.json'), { findings, summary: stripFindings(sum) });
  fs.writeFileSync(path.join(artifactsDir, 'dfm.artifact.md'), dfm.renderMarkdown('产物阶段工艺校验', findings, sum), 'utf8');

  console.log(JSON.stringify({
    stage: 'verify',
    ok: sum.ok,
    blockers: sum.blockers.length,
    manual: sum.manual.length,
    passed: sum.passed.length,
    report: path.join(artifactsDir, 'dfm.artifact.md')
  }, null, 2));

  if (!sum.ok) {
    sum.blockers.forEach((f) => console.error(`  - ${f.ruleId || '工程经验'}：${f.message}`));
    process.exit(1);
  }
  return spec;
}

// ============================================================ manufacture：BOM + 网表 + 一致性比对（A8）
function runManufacture() {
  const spec = loadSpec();
  const actFile = activeProjectFile();
  if (!exists(actFile)) fail('找不到构建记录 artifacts/active-project.json，先运行 build');
  const active = readJson(actFile);
  const projectPath = active.eprj;
  if (!projectPath || !exists(projectPath)) fail('构建记录里的工程文件不存在：' + projectPath + '，请重新运行 build');

  const cli = args.cli ? String(args.cli) : undefined;
  const pre = client.preflight(cli);
  const doctorOk = pre.doctor && pre.doctor.value ? pre.doctor.value.connected !== false : true;
  if (!doctorOk) {
    console.error(JSON.stringify(pre.doctor, null, 2));
    fail('lceda-pro doctor 未通过：客户端没连上');
  }

  const name = projectName();
  const body = fs.readFileSync(path.join(repoRoot, 'client', 'manufacture.js'), 'utf8');
  const res = client.runInClient({
    cli,
    projectPath,
    body,
    args: { caseName: name },
    artSrc: [],
    outName: `${name}_manufacture.zip`,
    mode: 'offline',
    backDir: artifactsDir
  });

  writeJson(path.join(artifactsDir, 'manufacture.log.json'), { ok: res.ok, log: res.log, error: res.error || null });
  if (!res.ok) {
    console.error('客户端执行失败：' + JSON.stringify(res.error || res).slice(0, 1500));
    process.exit(1);
  }

  const v = res.value;
  const files = v.files || {};
  const cmp = v.comparison || {};
  const missing = Object.entries(files).filter(([, f]) => !f || !f.exists).map(([k]) => k);

  const report = {
    generatedAt: new Date().toISOString(),
    case: name,
    docs: v.docs,
    consistent: v.consistent,
    files,
    comparison: cmp,
    bom: { sch: v.bom ? v.bom.sch : null, pcb: v.bom ? v.bom.pcb : null },
    pickAndPlace: v.pickAndPlace || null,
    warnings: v.warnings || [],
    ok: missing.length === 0 && cmp.ok === true
  };
  writeJson(path.join(artifactsDir, 'manufacture.json'), report);

  const md = [];
  md.push('# 制造资料导出报告（A8）');
  md.push('');
  md.push(`- 生成时间：${report.generatedAt}`);
  md.push(`- 结论：${report.ok ? 'BOM / 网表齐全，且原理图与 PCB 网表一致' : '有缺失或网表不一致，见下'}`);
  md.push(`- 画布一致性屏障：${v.consistent ? (v.consistent.ok ? '通过' : `未通过（timeout=${v.consistent.timeout}）`) : '未执行'}`);
  md.push('');
  md.push('## 文件');
  md.push('');
  md.push('| 文件 | 大小 | 落盘二次确认 |');
  md.push('|---|---|---|');
  const label = {
    bomSch: '原理图 BOM',
    netlistSch: '原理图网表',
    bomPcb: 'PCB BOM',
    netlistPcb: 'PCB 网表',
    pickAndPlace: '坐标文件（PickAndPlace）'
  };
  ['bomSch', 'netlistSch', 'bomPcb', 'netlistPcb', 'pickAndPlace'].forEach((k) => {
    const f = files[k];
    md.push(`| ${label[k]}（${f ? f.outName : '缺失'}） | ${f ? f.size + ' 字节' : '-'} | ${f && f.exists ? '已确认存在' : '**未确认**'} |`);
  });
  md.push('');
  md.push('> 官方下单指引要求上传 **Gerber 压缩包 + BOM + 坐标文件** 三件，本报告覆盖后两件与网表；Gerber 由 `fabricate` 导出。');
  md.push('');
  md.push('## 网表一致性');
  md.push('');
  if (cmp.error) {
    md.push(`- ❌ 比对失败：${cmp.error}`);
  } else {
    md.push(`- 原理图文档 uuid \`${v.docs ? v.docs.schematicUuid : '?'}\` ↔ PCB \`${v.docs && v.docs.pcb ? v.docs.pcb.uuid : '?'}\``);
    md.push(`- 差异条数：**${cmp.diffCount}**（0 = 完全一致）`);
    if (cmp.diffs && cmp.diffs.length) {
      md.push('- 差异明细：');
      cmp.diffs.forEach((d) => md.push(`  - ${d.type} / ${d.object}：网表1=${JSON.stringify(d.netlist1Name)}，网表2=${JSON.stringify(d.netlist2Name)}`));
    }
  }
  md.push('');
  md.push('## BOM 内容');
  md.push('');
  md.push('### 原理图 BOM');
  md.push('```');
  md.push(String(report.bom.sch || '（空）').trim());
  md.push('```');
  md.push('');
  md.push('### PCB BOM');
  md.push('```');
  md.push(String(report.bom.pcb || '（空）').trim());
  md.push('```');
  md.push('');
  md.push('### 坐标文件（PickAndPlace，单位 mm）');
  md.push('```');
  md.push(String(report.pickAndPlace || '（空）').trim());
  md.push('```');
  md.push('');
  if (report.warnings.length) {
    md.push('## 警告');
    md.push('');
    report.warnings.forEach((w) => md.push(`- ${w}`));
    md.push('');
  }
  md.push('## 口径说明');
  md.push('');
  md.push('- BOM csv 为带 BOM 的 UTF-16LE 制表符分隔文本（实测），不能按后缀当逗号分隔读。');
  md.push('- 网表类型必须传枚举 value（`JLCEDA`），传枚举名返回 undefined（实测）。');
  md.push('- 网表对比入参是**原理图文档 uuid**（图页的 `parentSchematicUuid`），传图页 uuid 会报「未找到文档」（实测）。');
  fs.writeFileSync(path.join(artifactsDir, 'manufacture.md'), md.join('\n') + '\n', 'utf8');

  console.log(JSON.stringify({
    stage: 'manufacture',
    ok: report.ok,
    files: Object.keys(files).filter((k) => files[k] && files[k].exists).length,
    missing,
    netlistDiff: cmp.diffCount === undefined ? null : cmp.diffCount,
    warnings: report.warnings,
    report: path.join(artifactsDir, 'manufacture.md')
  }, null, 2));

  if (!report.ok) {
    if (missing.length) console.error(`  缺失文件：${missing.join('、')}`);
    if (cmp.ok !== true) console.error(`  网表不一致或比对失败：${cmp.error || `差异 ${cmp.diffCount} 条`}`);
    process.exit(1);
  }
  return spec;
}

// ============================================================ cost：成本与可采购性
async function runCost() {
  const spec = loadSpec();
  const report = await costLib.estimateCost(spec, { repoRoot, measure: loadMeasure() });
  writeJson(path.join(artifactsDir, 'cost.json'), report);
  console.log(JSON.stringify({
    stage: 'cost',
    ok: true,
    totalCny: report.totalCny,
    totalCnyReason: report.totalCnyReason,
    componentsSubtotalUsd: report.componentsSubtotalUsd,
    report: path.join(artifactsDir, 'cost.json')
  }, null, 2));
  return spec;
}

// ============================================================ order：打提交包 + 下单核对清单
// A9 真实闭环的「程序侧」：官方下单需要人工上传并付款，这里只做三件能自动的事——
//   1) 校验下单所需文件齐全（Gerber zip + BOM + 坐标文件 + 网表），缺一律报错
//   2) 按 CS-13 生成下单参数逐项核对清单（板材/层数/阻焊/喷镀/字符工艺）+ 需人工确认项
//   3) 打成一个 zip 并写 order.json / order.md，明确标注「下单本身需人工完成」
// 绝不自动下单：涉及真实付款，且官方 CLI 无 order 命令（见 docs/踩坑记录.md P-17）。
function runOrder() {
  const spec = loadSpec();
  const name = projectName();
  const b = spec.board || {};
  const ord = spec.order || {};

  // ---- 1) 必需文件
  const required = [
    { key: 'gerber', file: path.join(artifactsDir, `${name}_Gerber.zip`), label: 'Gerber 压缩包（含彩色丝印制造文件）' },
    { key: 'bomPcb', file: path.join(artifactsDir, `${name}_BOM_pcb.csv`), label: 'PCB BOM' },
    { key: 'pickAndPlace', file: path.join(artifactsDir, `${name}_PickAndPlace.csv`), label: '坐标文件（PickAndPlace）' },
    { key: 'netlistPcb', file: path.join(artifactsDir, `${name}_Netlist_pcb.enet`), label: 'PCB 网表' }
  ];
  const files = required.map((r) => ({
    ...r,
    exists: exists(r.file),
    size: exists(r.file) ? fs.statSync(r.file).size : 0
  }));
  const missing = files.filter((f) => !f.exists).map((f) => f.label);
  if (missing.length) {
    fail(`下单所需文件不齐，缺：${missing.join('、')}。先运行 fabricate 与 manufacture。`);
  }

  // ---- 2) CS-13 下单参数核对清单
  const checks = [
    { item: '板材', want: 'FR-4', got: b.material, ok: b.material === 'FR-4' },
    { item: '层数', want: '2 或 4', got: b.layers, ok: [2, 4].includes(b.layers) },
    { item: '阻焊颜色', want: '白色', got: b.solderMask, ok: ['white', '白色'].includes(String(b.solderMask).toLowerCase()) },
    { item: '焊盘喷镀', want: '沉金', got: b.surfaceFinish, ok: ['沉金', 'ENIG'].includes(b.surfaceFinish) },
    { item: '字符工艺', want: '嘉立创EDA彩色丝印', got: b.silkscreenProcess, ok: b.silkscreenProcess === '嘉立创EDA彩色丝印' }
  ];
  const badChecks = checks.filter((c) => !c.ok);

  // ---- 3) 需人工确认项（程序无法判定，必须在编辑器/下单页确认）
  const manual = [
    { rule: 'CS-01', text: '在 EDA 客户端开启彩色丝印开关：设置 → 系统 → PCB/封装 → 通用设置，最下方勾选「使用嘉立创彩色丝印工艺」（无 API 可查，必须人工确认）' },
    { rule: '券', text: '彩色丝印必须沉金 → 需领「2-4 层沉金 EDA 专用券」，而**该券需先完成嘉立创答题考试**才能领取；每月可免费领 2 张（领券中心 → 免费券领取）' },
    { rule: 'CS-05', text: '下单页生成生产稿后，确认 CAM 调整未超过 0.2mm（只能在生产稿阶段确认；超差则不会生成彩色丝印生产文件）' },
    { rule: 'CS-09', text: '若使用工艺边，按嘉立创工艺边执行标准核对（program 无法判定）；拼板后长度需 ≥70mm' },
    { rule: '—', text: '确认 Gerber 压缩包内的彩色丝印文件（FCTS/FCBS/FCBM/FCBO）在下单页被识别为彩色丝印' },
    { rule: '—', text: '板厚建议 0.8–1.6mm，超出可能无法免费打样需额外收费' },
    { rule: '—', text: '付款前确认贴片器件有货（官方下单指引要求）' }
  ];

  // ---- 4) 打提交包（用系统 tar 的 zip? 不可靠；这里用 PowerShell Compress-Archive）
  const bundleName = `${name}_order_bundle.zip`;
  const bundlePath = path.join(artifactsDir, bundleName);
  if (exists(bundlePath)) fs.rmSync(bundlePath);
  const ps = 'Compress-Archive -Path ' + files.map((f) => `'${f.file.replace(/'/g, "''")}'`).join(',')
    + ` -DestinationPath '${bundlePath.replace(/'/g, "''")}' -Force`;
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0 || !exists(bundlePath)) {
    fail(`打提交包失败：${String(r.stderr || r.stdout || '').slice(0, 400)}`);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    case: name,
    bundle: { file: bundlePath, bytes: fs.statSync(bundlePath).size },
    files: files.map((f) => ({ key: f.key, label: f.label, file: f.file, bytes: f.size })),
    board: b,
    quantity: ord.quantity === undefined ? null : ord.quantity,
    useFreeSampleCoupon: ord.useFreeSampleCoupon === undefined ? null : !!ord.useFreeSampleCoupon,
    orderParams: checks,
    orderParamsOk: badChecks.length === 0,
    manualConfirm: manual,
    note: '本命令只准备提交物与核对清单，**不会下单**。真实下单需在立创下单页人工上传并付款。'
  };
  writeJson(path.join(artifactsDir, 'order.json'), report);

  const md = [];
  md.push('# 下单提交包与核对清单（A9）');
  md.push('');
  md.push(`- 生成时间：${report.generatedAt}`);
  md.push(`- 提交包：\`${bundleName}\`（${report.bundle.bytes} 字节）`);
  md.push(`- 数量：${report.quantity === null ? '未指定' : report.quantity} 片｜使用免费打样券：${report.useFreeSampleCoupon === null ? '未指定' : report.useFreeSampleCoupon ? '是' : '否'}`);
  md.push('');
  md.push('> ⚠️ 本命令**不会下单**。真实下单需在立创下单页人工上传 Gerber / BOM / 坐标文件并付款。');
  md.push('');
  md.push('## 提交物（官方下单要求：Gerber 压缩包 + BOM + 坐标文件）');
  md.push('');
  md.push('| 文件 | 大小 |');
  md.push('|---|---|');
  files.forEach((f) => md.push(`| ${f.label}（\`${path.basename(f.file)}\`） | ${f.size} 字节 |`));
  md.push('');
  md.push('## 下单参数核对（CS-13，必须全部匹配彩色丝印工艺）');
  md.push('');
  md.push('| 项 | 官方要求 | 当前规格 | 结论 |');
  md.push('|---|---|---|---|');
  checks.forEach((c) => md.push(`| ${c.item} | ${c.want} | ${c.got} | ${c.ok ? '✅ 匹配' : '❌ 不匹配'} |`));
  md.push('');
  md.push('## 需人工确认（程序无法判定，下单前逐项确认）');
  md.push('');
  manual.forEach((m) => md.push(`- [ ] **${m.rule}**：${m.text}`));
  md.push('');
  md.push('## 口径说明');
  md.push('');
  md.push('- 官方下单指引要求上传 Gerber 压缩包、BOM 和坐标文件，付款前确认贴片器件有货。');
  md.push('- 官方 CLI 无 order 命令；`eda.pcb_ManufactureData.getPcbOrderUrl()` 需云端工程，本地 `.eprj3` + OFFLINE 下会永久挂起（实测，见踩坑记录 P-17）。');
  fs.writeFileSync(path.join(artifactsDir, 'order.md'), md.join('\n') + '\n', 'utf8');

  console.log(JSON.stringify({
    stage: 'order',
    ok: report.orderParamsOk,
    bundle: bundlePath,
    bytes: report.bundle.bytes,
    files: files.length,
    orderParamsOk: report.orderParamsOk,
    badParams: badChecks.map((c) => c.item),
    manualConfirm: manual.length,
    report: path.join(artifactsDir, 'order.md'),
    note: '不会自动下单；请在立创下单页人工上传并付款'
  }, null, 2));

  if (!report.orderParamsOk) {
    console.error(`  下单参数与彩色丝印工艺不匹配：${badChecks.map((c) => `${c.item}=${c.got}`).join('、')}`);
    process.exit(1);
  }
  return spec;
}

// ============================================================ 主流程
(async () => {
  if (cmd === 'spec') {
    await runSpec();
  } else if (cmd === 'art') {
    runArt();
  } else if (cmd === 'dfm') {
    runDfm();
  } else if (cmd === 'build') {
    runBuild();
  } else if (cmd === 'fabricate') {
    runFabricate();
  } else if (cmd === 'verify') {
    runVerify();
  } else if (cmd === 'manufacture') {
    runManufacture();
  } else if (cmd === 'cost') {
    await runCost();
  } else if (cmd === 'order') {
    runOrder();
  } else if (cmd === 'all') {
    const reuse = !!args['reuse-spec'];
    if (reuse) {
      loadSpec();
      runDfm();
    } else {
      await runSpec();
      runDfm();
    }
    // 图案规整放在 build 之前：规整只产出图与报告，默认不改 spec.json（要采用需显式跑 art --apply）
    if (args.art === true || args['with-art'] === true) runArt();
    runBuild();
    runFabricate();
    runVerify();
    runManufacture();
    await runCost();
    // order 只打提交包与核对清单，不会下单；需要时加 --order
    if (args.order === true) runOrder();
    console.log('全部阶段完成。');
  } else {
    fail(`未知命令：${cmd}`, 2);
  }
})().catch((e) => {
  console.error(String(e && e.stack ? e.stack : e));
  process.exit(1);
});
