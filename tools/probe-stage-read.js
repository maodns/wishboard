'use strict';
// 探针：EDA 客户端到底能读哪些目录里的文件？
//
// 背景：WorkBuddy 多开环境下 TEMP/TMP 被重定向到沙箱目录（.../WorkBuddyMulti/home-2/...），
// Node 侧 fs.copyFileSync 成功，但客户端 sys_FileSystem.readFileFromFileSystem 读不到。
// 本探针把同一张 PNG 放到三个位置，逐一测 exists / read，给出可复现的结论。
//
// 用法：node tools/probe-stage-read.js [工程 .eprj3 绝对路径]

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCli } = require('../lib/client');

const cli = process.env.LCEDA_PRO_CLI || 'lceda-pro';
const repo = path.resolve(__dirname, '..');
const active = JSON.parse(fs.readFileSync(path.join(repo, 'cases/c1-minimal/artifacts/active-project.json'), 'utf8'));
const projectPath = process.argv[2] || active.eprj;
const src = path.join(repo, 'cases/c1-minimal/art/badge.png');

const realTemp = path.join(process.env.SystemDrive || 'C:', 'Users', os.userInfo().username, 'AppData', 'Local', 'Temp');
const dirs = {
  sandboxTmp: path.join(os.tmpdir(), 'wishboard-probe'),
  realTmp: path.join(realTemp, 'wishboard-probe')
};

const probePaths = {};
for (const [k, d] of Object.entries(dirs)) {
  fs.mkdirSync(path.join(d, 'art'), { recursive: true });
  const dst = path.join(d, 'art', 'badge.png');
  fs.copyFileSync(src, dst);
  probePaths[k] = dst.replace(/\\/g, '/');
}
probePaths.repoCn = src.replace(/\\/g, '/');

const body = `
const out = { paths: __args.paths, results: {} };
for (const [label, p] of Object.entries(__args.paths)) {
  const r = { exists: '__ERR__', read: '__ERR__' };
  try { r.exists = await eda.sys_FileSystem.existsPathInFileSystem(p); } catch (e) { r.exists = 'ERR ' + (e && e.message || e); }
  try {
    const f = await eda.sys_FileSystem.readFileFromFileSystem(p);
    r.read = f ? { name: f.name, size: f.size, type: f.type } : '__undefined__';
  } catch (e) { r.read = 'ERR ' + (e && e.message || e); }
  out.results[label] = r;
}
return out;
`;

const codeDir = path.join(realTemp, 'wishboard-probe');
fs.mkdirSync(codeDir, { recursive: true });
const codeFile = path.join(codeDir, 'probe-stage-read.generated.js');
fs.writeFileSync(codeFile, `'use strict';\nconst __args = ${JSON.stringify({ paths: probePaths })};\n${body}\n`, 'utf8');

console.log('工程：', projectPath);
console.log('沙箱 tmpdir：', os.tmpdir());
console.log('真实 temp：', realTemp);

const openRes = runCli(cli, ['open', '--path', projectPath, '--headless', 'true'], 180000);
const sessionId = openRes && openRes.value ? openRes.value.sessionId : null;
if (!sessionId) throw new Error('打开工程失败：' + JSON.stringify(openRes).slice(0, 600));

let res;
try {
  runCli(cli, ['mode', 'switch', '--session', sessionId, '--target', 'offline'], 120000);
  res = runCli(cli, ['invoke', '--session', sessionId, '--code-file', codeFile, '--timeout', '120000'], 180000);
} finally {
  try { runCli(cli, ['session', 'close', '--session', sessionId, '--destroy', 'true'], 60000); } catch (e) { /* 忽略 */ }
}

console.log(JSON.stringify(res, null, 2));
