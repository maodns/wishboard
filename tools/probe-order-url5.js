'use strict';
// 探针 5：定位 probe-order-url4 超时是哪个调用挂起。
//
// 做法：把每一步的结果**即时**写进一个全局可读的地方（用 sys_FileSystem 落盘一行），
// 这样即使某个 await 永久挂起，也能从已落盘的内容看出卡在哪一步。
// 同时把 getPcbOrderUrl 等下单接口放在最后，且各自单独 try。
//
// 用法：node tools/probe-order-url5.js [工程 .eprj3 绝对路径]

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCli } = require('../lib/client');

const cli = process.env.LCEDA_PRO_CLI || 'lceda-pro';
const repo = path.resolve(__dirname, '..');
const active = JSON.parse(fs.readFileSync(path.join(repo, 'cases/c1-minimal/artifacts/active-project.json'), 'utf8'));
const projectPath = process.argv[2] || active.eprj;

const body = `
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = [];
async function mark(k, v) {
  const s = k + ' = ' + (v === undefined ? '__undefined__' : JSON.stringify(v));
  lines.push(s);
  try {
    const f = new File([lines.join('\\n') + '\\n'], 'trace.txt', { type: 'text/plain' });
    await eda.sys_FileSystem.saveFileToFileSystem(__args.outDir, f, 'trace.txt');
  } catch (e) { /* 落盘失败不影响主流程 */ }
  return s;
}

await mark('start', new Date().toISOString());

let readyState = '';
for (let i = 0; i < 40; i += 1) {
  try { readyState = await eda.dmt_Project.getReadyState(); } catch (e) { readyState = 'error:' + String(e && e.message || e); }
  if (readyState === 'ready') break;
  await sleep(750);
}
await mark('readyState', readyState);

let pcbs = [];
for (let i = 0; i < 60; i += 1) {
  try {
    const v = await eda.dmt_Pcb.getAllPcbsInfo();
    if (Array.isArray(v) && v.length) { pcbs = v; break; }
  } catch (e) { /* 继续 */ }
  await sleep(750);
}
await mark('pcbDocs', pcbs.map((p) => p.uuid));

if (pcbs.length) {
  const uuid = pcbs[0].uuid;
  try {
    await eda.dmt_EditorControl.openDocument(uuid);
    await mark('openDocument', 'returned');
    await eda.dmt_EditorControl.waitForDocumentReady(uuid);
    await mark('waitForDocumentReady', 'returned');
    await sleep(1500);
  } catch (e) { await mark('openErr', String(e && e.message || e)); }
}

try {
  const prims = await eda.pcb_Primitive.findPrimitives({ limit: 5 });
  await mark('primitiveCount', (prims.items || []).length);
} catch (e) { await mark('primitiveErr', String(e && e.message || e)); }

await mark('before-pcbOrderUrl', new Date().toISOString());
try { await mark('pcbOrderUrl', await eda.pcb_ManufactureData.getPcbOrderUrl()); }
catch (e) { await mark('pcbOrderUrlErr', String(e && e.message || e)); }

await mark('before-componentsOrderUrl', new Date().toISOString());
try { await mark('componentsOrderUrl', await eda.pcb_ManufactureData.getComponentsOrderUrl()); }
catch (e) { await mark('componentsOrderUrlErr', String(e && e.message || e)); }

await mark('done', new Date().toISOString());
return { lines };
`;

const stageDir = path.join(process.env.SystemDrive || 'C:', 'Users', os.userInfo().username, 'AppData', 'Local', 'Temp', 'wishboard-probe5');
fs.rmSync(stageDir, { recursive: true, force: true });
fs.mkdirSync(stageDir, { recursive: true });
const codeFile = path.join(stageDir, 'probe-order-url5.generated.js');
const outDir = path.join(stageDir, 'out');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(codeFile, `'use strict';\nconst __args = ${JSON.stringify({ outDir: outDir.replace(/\\/g, '/') + '/' })};\n${body}\n`, 'utf8');

console.log('工程：', projectPath);
console.log('trace 文件：', path.join(outDir, 'trace.txt'));

const openRes = runCli(cli, ['open', '--path', projectPath, '--headless', 'true'], 180000);
const sessionId = openRes && openRes.value ? openRes.value.sessionId : null;
if (!sessionId) throw new Error('打开失败：' + JSON.stringify(openRes).slice(0, 400));

let res;
try {
  runCli(cli, ['mode', 'switch', '--session', sessionId, '--target', 'offline'], 120000);
  res = runCli(cli, ['invoke', '--session', sessionId, '--code-file', codeFile, '--timeout', '150000'], 180000);
} finally {
  try { runCli(cli, ['session', 'close', '--session', sessionId, '--destroy', 'true'], 60000); } catch (e) { /* 忽略 */ }
}

console.log('--- invoke 结果 ---');
console.log(JSON.stringify(res, null, 2).slice(0, 1500));
console.log('--- trace.txt（客户端侧逐步落盘）---');
try { console.log(fs.readFileSync(path.join(outDir, 'trace.txt'), 'utf8')); }
catch (e) { console.log('（读不到 trace.txt：' + e.message + '）'); }
