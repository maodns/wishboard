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
    const r = spawnSync(process.execPath, [path.join(repoRoot, 'bin', 'wish.js'), 'spec', '--case', runDir, '--model', vendor], { encoding: 'utf8', timeout: 600000 });
    const ms = Date.now() - started;
    let out = null;
    try {
      const s = (r.stdout || '').trim();
      const a = s.indexOf('{');
      const b = s.lastIndexOf('}');
      if (a >= 0 && b > a) out = JSON.parse(s.slice(a, b + 1));
    } catch (e) { /* 非 JSON 输出 */ }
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
      error: rec0Ok(out) ? null : (out && out.error) ? out.error : (r.status === 0 ? null : String(r.stderr || r.stdout || '').trim().slice(0, 400)),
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
const md = ['# 多模型实测结果（自动生成）', '', `生成时间：${new Date().toISOString()}`, '', '| 厂商 | 模型 | 样例 | 结果 | 耗时 | 自修复轮数 | schema 错 | blocker | openQuestions | 备注 |', '|---|---|---|---|---|---|---|---|---|---|'];
for (const r of rows) md.push(`| ${r.vendorName} | ${r.model} | ${r.sample} | ${r.ok ? '通过' : '未通过'} | ${(r.ms / 1000).toFixed(1)}s | ${r.attempts ?? '-'} | ${r.schemaErrors ?? '-'} | ${r.blockers ?? '-'} | ${r.openQuestions ?? '-'} | ${r.error ? r.error.replace(/\|/g, '/').slice(0, 120) : ''} |`);
fs.writeFileSync(path.join(resultsDir, 'SUMMARY.md'), md.join('\n') + '\n', 'utf8');
console.log('\n已写 bench/results/SUMMARY.md');
