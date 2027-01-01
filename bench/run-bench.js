'use strict';
// 多模型横向评测：同一作品版本 + 同一组测试样例，逐家厂商跑 `wish spec`。
//
// 用法：
//   node bench/run-bench.js                 # 跑 agent/models.json 里的全部厂商 × 全部样例
//   node bench/run-bench.js --vendor glm    # 只跑某一家
//   node bench/run-bench.js --case c2-birthday-card
//
// 约定：
//   - 样例目录 bench/samples/<case>/ 只放 wish.md 和 art/（输入），每次评测复制到 bench/runs/<vendor>/<case>/ 里跑，互不污染。
//   - 评测结果写 bench/results/<vendor>-<case>.json（含模型名、耗时、轮数、schema 错误数、blocker 数、openQuestions 数）。
//   - 失败（余额不足 / 鉴权失败 / 超时）也如实记一笔，不把失败算成通过。

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; };

const models = JSON.parse(fs.readFileSync(path.join(repoRoot, 'agent', 'models.json'), 'utf8')).vendors;
const vendorFilter = opt('vendor');
const caseFilter = opt('case');

const vendors = Object.keys(models).filter((v) => !vendorFilter || v === vendorFilter);
const samplesDir = path.join(repoRoot, 'bench', 'samples');
const cases = fs.readdirSync(samplesDir).filter((d) => fs.statSync(path.join(samplesDir, d)).isDirectory()).filter((d) => !caseFilter || d === caseFilter);

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}

const resultsDir = path.join(repoRoot, 'bench', 'results');
fs.mkdirSync(resultsDir, { recursive: true });
const rec0Ok = (out) => !!(out && out.ok === true);

const rows = [];
for (const vendor of vendors) {
  const v = models[vendor];
  for (const c of cases) {
    const runDir = path.join(repoRoot, 'bench', 'runs', vendor, c);
    fs.rmSync(runDir, { recursive: true, force: true });
    copyDir(path.join(samplesDir, c), runDir);
    const started = Date.now();
    const TIMEOUT_MS = 600000;
    const r = spawnSync(process.execPath, [path.join(repoRoot, 'bin', 'wish.js'), 'spec', '--case', runDir, '--model', vendor], { encoding: 'utf8', timeout: TIMEOUT_MS });
    const ms = Date.now() - started;
    let out = null;
    try {
      const s = (r.stdout || '').trim();
      const a = s.indexOf('{');
      const b = s.lastIndexOf('}');
      if (a >= 0 && b > a) out = JSON.parse(s.slice(a, b + 1));
    } catch (e) { /* 非 JSON 输出 */ }

    // 失败原因必须写清楚：超时被杀时 stdout/stderr 都是空的，原来会记成 error:""（等于没记）。
    // spawnSync 超时返回 r.error.code === 'ETIMEDOUT'（或 signal 为 SIGTERM）。
    let errorText = null;
    if (!rec0Ok(out)) {
      if (out && out.error) {
        errorText = out.error;
      } else if (r.error && (r.error.code === 'ETIMEDOUT' || /timed out/i.test(String(r.error.message)))) {
        errorText = `超时：单样例超过 ${TIMEOUT_MS / 1000}s 被终止（模型接口限流退避或无响应），未取得结果`;
      } else if (r.signal) {
        errorText = `子进程被信号 ${r.signal} 终止`;
      } else {
        const tail = String(r.stderr || r.stdout || '').trim().slice(0, 400);
        errorText = tail || `子进程退出码 ${r.status}，无输出`;
      }
    }

    const rec = {
      vendor,
      vendorName: v.vendor,
      model: v.model,
      sample: c,
      ok: !!(out && out.ok === true),
      ms,
      attempts: out ? out.attempts : null,
      schemaErrors: out ? out.schemaErrors : null,
      blockers: out ? out.blockers : null,
      manual: out ? out.manual : null,
      error: errorText,
      at: new Date().toISOString()
    };
    const runSpecPath = path.join(runDir, 'spec.json');
    if (fs.existsSync(runSpecPath)) {
      try {
        const spec = JSON.parse(fs.readFileSync(runSpecPath, 'utf8'));
        rec.openQuestions = Array.isArray(spec.openQuestions) ? spec.openQuestions.length : 0;
        rec.board = spec.board ? `${spec.board.widthMm}x${spec.board.heightMm}mm` : null;
      } catch (e) { /* 忽略 */ }
    }
    fs.writeFileSync(path.join(resultsDir, `${vendor}-${c}.json`), JSON.stringify(rec, null, 2) + '\n', 'utf8');
    rows.push(rec);
    console.log(`${vendor.padEnd(9)} ${c.padEnd(20)} ${rec.ok ? '通过' : '未通过'} ${(ms / 1000).toFixed(1)}s  ${rec.error ? rec.error.replace(/\s+/g, ' ').slice(0, 140) : `attempts=${rec.attempts} schemaErrors=${rec.schemaErrors} blockers=${rec.blockers} openQ=${rec.openQuestions}`}`);
  }
}

// 汇总 markdown
// 注意：不能只汇总本次 rows —— 单跑一家（--vendor）时会把其他家的历史结果从 SUMMARY.md 里抹掉。
// 正确做法：以 bench/results/ 目录下**所有**结果文件为准，本次跑完的覆盖同名旧文件。
const allRecs = [];
for (const f of fs.readdirSync(resultsDir)) {
  if (!/^[a-z0-9-]+-[a-z0-9-]+\.json$/i.test(f)) continue;
  try {
    const rec = JSON.parse(fs.readFileSync(path.join(resultsDir, f), 'utf8'));
    if (rec && rec.vendor && rec.sample) allRecs.push(rec);
  } catch (e) { /* 坏文件跳过 */ }
}
const vendorOrder = Object.keys(models);
allRecs.sort((a, b) => {
  const dv = vendorOrder.indexOf(a.vendor) - vendorOrder.indexOf(b.vendor);
  if (dv !== 0) return dv;
  return String(a.sample).localeCompare(String(b.sample));
});

const md = ['# 多模型实测结果（自动生成）', '', `生成时间：${new Date().toISOString()}`, '', '> 口径：同一作品版本 + 同一组测试样例，只计实测通过；失败（余额不足 / 限流 / 超时）如实记录，不算通过。', '> 本表汇总 `bench/results/` 下全部结果文件；单跑某一家不会抹掉其他家的历史记录。', '', '| 厂商 | 模型 | 样例 | 结果 | 耗时 | 自修复轮数 | schema 错 | blocker | openQuestions | 备注 |', '|---|---|---|---|---|---|---|---|---|---|'];
for (const r of allRecs) md.push(`| ${r.vendorName} | ${r.model} | ${r.sample} | ${r.ok ? '通过' : '未通过'} | ${((r.ms || 0) / 1000).toFixed(1)}s | ${r.attempts ?? '-'} | ${r.schemaErrors ?? '-'} | ${r.blockers ?? '-'} | ${r.openQuestions ?? '-'} | ${r.error ? r.error.replace(/\|/g, '/').replace(/\s+/g, ' ').slice(0, 120) : ''} |`);

// 厂商级统计：按厂商去重（同一厂商多个模型算一家）
// 口径：必须**该厂商的全部样例都通过**才算「实测通过」；只过部分样例的单独列为「部分通过」。
// （旧逻辑 v.pass > 0 会把 1/2 通过的厂商也算进通过数，与表头「只计实测通过」矛盾。）
const byVendor = new Map();
for (const r of allRecs) {
  const key = r.vendorName || r.vendor;
  if (!byVendor.has(key)) byVendor.set(key, { vendor: key, models: new Set(), pass: 0, total: 0 });
  const v = byVendor.get(key);
  v.models.add(r.model);
  v.total += 1;
  if (r.ok) v.pass += 1;
}
const passedVendors = [...byVendor.values()].filter((v) => v.total > 0 && v.pass === v.total);
const partialVendors = [...byVendor.values()].filter((v) => v.pass > 0 && v.pass < v.total);
const failedVendors = [...byVendor.values()].filter((v) => v.pass === 0);
md.push('', '## 厂商级汇总', '', `- 参测厂商 ${byVendor.size} 家，其中**全部样例实测通过 ${passedVendors.length} 家**：${passedVendors.map((v) => v.vendor).join('、') || '无'}`);
md.push(`- 全部通过的厂商使用的模型：${passedVendors.map((v) => `${v.vendor}（${[...v.models].join(' / ')}）`).join('；') || '无'}`);
if (partialVendors.length) {
  md.push(`- **部分通过（不计入通过数）**：${partialVendors.map((v) => `${v.vendor} ${v.pass}/${v.total}`).join('、')}`);
}
md.push(`- 未通过厂商：${failedVendors.map((v) => `${v.vendor}（${v.total} 次全败）`).join('、') || '无'}`);

fs.writeFileSync(path.join(resultsDir, 'SUMMARY.md'), md.join('\n') + '\n', 'utf8');
console.log('\n已写 bench/results/SUMMARY.md');
