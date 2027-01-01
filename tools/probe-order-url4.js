'use strict';
// 探针 4：按 fabricate.js 的真实口径（dmt_EditorControl + readyState 轮询）测 getPcbOrderUrl。
//
// 前面三个探针的教训：
//   probe-order-url.js  两种模式都 undefined —— 没等工程就绪、没打开文档
//   probe-order-url2.js 没切 OFFLINE，工程根本没加载（画布无订阅）
//   probe-order-url3.js 轮询到了 PCB 文档，但用错类名（dmt_Editor 不存在，应为 dmt_EditorControl），
//                       文档没打开 → findPrimitives 仍报「画布内没有相关订阅」
//
// 本探针严格复刻 fabricate.js 的就绪流程：
//   dmt_Project.getReadyState() 轮询到 ready → dmt_Pcb.getAllPcbsInfo() 轮询
//   → dmt_EditorControl.openDocument(uuid) → waitForDocumentReady(uuid) → sleep
// 然后测 getPcbOrderUrl / getComponentsOrderUrl / getLayoutOrderUrl。
//
// 不会产生订单：getPcbOrderUrl 官方说明「编辑器不自动打开下单页面」。
//
// 用法：node tools/probe-order-url4.js [工程 .eprj3 绝对路径]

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
const out = { steps: [] };
function note(k, v) { out.steps.push({ k, v: v === undefined ? '__undefined__' : v }); }

let readyState = '';
for (let i = 0; i < 40; i += 1) {
  try { readyState = await eda.dmt_Project.getReadyState(); } catch (e) { readyState = 'error:' + String(e && e.message || e); }
  if (readyState === 'ready') break;
  await sleep(750);
}
note('readyState', readyState);

let pcbs = [];
for (let i = 0; i < 60; i += 1) {
  try {
    const v = await eda.dmt_Pcb.getAllPcbsInfo();
    if (Array.isArray(v) && v.length) { pcbs = v; break; }
  } catch (e) { /* 继续 */ }
  await sleep(750);
}
note('pcbDocs', pcbs.map((p) => ({ uuid: p.uuid, name: p.name })));

if (pcbs.length) {
  const uuid = pcbs[0].uuid;
  try {
    await eda.dmt_EditorControl.openDocument(uuid);
    await eda.dmt_EditorControl.waitForDocumentReady(uuid);
    await sleep(1500);
    note('openedPcb', uuid);
  } catch (e) { note('openedPcb', 'ERR ' + (e && e.message || e)); }
}

try {
  const prims = await eda.pcb_Primitive.findPrimitives({ limit: 5 });
  note('primitiveCount', (prims.items || []).length);
} catch (e) { note('primitiveCount', 'ERR ' + (e && e.message || e)); }

try { note('pcbOrderUrl', await eda.pcb_ManufactureData.getPcbOrderUrl()); } catch (e) { note('pcbOrderUrl', 'ERR ' + (e && e.message || e)); }
try { note('componentsOrderUrl', await eda.pcb_ManufactureData.getComponentsOrderUrl()); } catch (e) { note('componentsOrderUrl', 'ERR ' + (e && e.message || e)); }
try { note('layoutOrderUrl', await eda.pcb_ManufactureData.getLayoutOrderUrl()); } catch (e) { note('layoutOrderUrl', 'ERR ' + (e && e.message || e)); }

return out;
`;

const stageDir = path.join(process.env.SystemDrive || 'C:', 'Users', os.userInfo().username, 'AppData', 'Local', 'Temp', 'wishboard-probe');
fs.mkdirSync(stageDir, { recursive: true });
const codeFile = path.join(stageDir, 'probe-order-url4.generated.js');
fs.writeFileSync(codeFile, `'use strict';\nconst __args = {};\n${body}\n`, 'utf8');

console.log('工程：', projectPath);

const openRes = runCli(cli, ['open', '--path', projectPath, '--headless', 'true'], 180000);
const sessionId = openRes && openRes.value ? openRes.value.sessionId : null;
if (!sessionId) throw new Error('打开失败：' + JSON.stringify(openRes).slice(0, 400));

let res;
try {
  const sw = runCli(cli, ['mode', 'switch', '--session', sessionId, '--target', 'offline'], 120000);
  console.log('switch→offline:', JSON.stringify(sw && sw.value ? sw.value : sw));
  res = runCli(cli, ['invoke', '--session', sessionId, '--code-file', codeFile, '--timeout', '300000'], 360000);
} finally {
  try { runCli(cli, ['session', 'close', '--session', sessionId, '--destroy', 'true'], 60000); } catch (e) { /* 忽略 */ }
}
console.log(JSON.stringify(res && res.value ? res.value.steps : res, null, 2));
