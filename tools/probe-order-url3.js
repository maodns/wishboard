'use strict';
// 探针 3：OFFLINE 加载工程后 getPcbOrderUrl 的真实表现，以及「OFFLINE 加载 → 切 ONLINE」能否兼顾。
//
// probe-order-url2.js 暴露的事实：ONLINE 下本地 .eprj3 **根本没加载**
// （pcb_Primitive.findPrimitives 报「指定的主题消息在对应的画布内没有相关订阅」），
// 所以 getPcbOrderUrl 返回 undefined 是「工程没加载」，不是「下单检查没过」。
//
// 但 P-01 要求本地工程必须会话级 OFFLINE 才加载，而下单又要 ONLINE 账号 —— 本探针把两条路都试：
//   A. 纯 OFFLINE：工程能加载，测 getPcbOrderUrl / getComponentsOrderUrl 返回什么
//   B. OFFLINE 加载 → 会话级切 ONLINE（mode switch 会 reload）→ 再测 URL 与工程是否仍加载
//
// 不会产生订单：getPcbOrderUrl 官方说明「编辑器不自动打开下单页面」。
//
// 用法：node tools/probe-order-url3.js [工程 .eprj3 绝对路径]

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCli } = require('../lib/client');

const cli = process.env.LCEDA_PRO_CLI || 'lceda-pro';
const repo = path.resolve(__dirname, '..');
const active = JSON.parse(fs.readFileSync(path.join(repo, 'cases/c1-minimal/artifacts/active-project.json'), 'utf8'));
const projectPath = process.argv[2] || active.eprj;

const body = `
const out = { steps: [] };
function note(k, v) { out.steps.push({ k, v: v === undefined ? '__undefined__' : v }); }

// P-02：工程树异步刷新，必须轮询，不能直接读
async function poll(fn, label) {
  for (let i = 0; i < 60; i += 1) {
    try {
      const v = await fn();
      if (Array.isArray(v) && v.length) return v;
    } catch (e) { /* 继续 */ }
    await new Promise((r) => setTimeout(r, 750));
  }
  note('pollTimeout', label);
  return [];
}

let pcbs = [];
try {
  pcbs = await poll(() => eda.dmt_Pcb.getAllPcbsInfo(), 'pcbDocs');
  note('pcbDocs', pcbs.map((p) => ({ uuid: p.uuid, name: p.name })));
  if (pcbs.length) {
    try { await eda.dmt_Editor.openDocument(pcbs[0].uuid); note('openedPcb', pcbs[0].uuid); }
    catch (e) { note('openedPcb', 'ERR ' + (e && e.message || e)); }
  }
} catch (e) { note('pcbDocs', 'ERR ' + (e && e.message || e)); }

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
const codeFile = path.join(stageDir, 'probe-order-url3.generated.js');
fs.writeFileSync(codeFile, `'use strict';\nconst __args = {};\n${body}\n`, 'utf8');

console.log('工程：', projectPath);

const openRes = runCli(cli, ['open', '--path', projectPath, '--headless', 'true'], 180000);
const sessionId = openRes && openRes.value ? openRes.value.sessionId : null;
if (!sessionId) throw new Error('打开失败：' + JSON.stringify(openRes).slice(0, 400));
console.log('session:', sessionId);

function invoke(label) {
  let res;
  try {
    res = runCli(cli, ['invoke', '--session', sessionId, '--code-file', codeFile, '--timeout', '240000'], 300000);
  } catch (e) {
    res = { ok: false, error: String(e && e.message || e) };
  }
  console.log(`--- ${label} ---`);
  console.log(JSON.stringify(res && res.value ? res.value.steps : res, null, 2));
}

try {
  const sw1 = runCli(cli, ['mode', 'switch', '--session', sessionId, '--target', 'offline'], 120000);
  console.log('switch→offline:', JSON.stringify(sw1 && sw1.value ? sw1.value : sw1));
  invoke('A. 纯 OFFLINE（工程应已加载）');

  const sw2 = runCli(cli, ['mode', 'switch', '--session', sessionId, '--target', 'online'], 120000);
  console.log('switch→online:', JSON.stringify(sw2 && sw2.value ? sw2.value : sw2));
  invoke('B. OFFLINE 加载后切 ONLINE（工程是否仍加载 + 下单 URL）');
} finally {
  try { runCli(cli, ['session', 'close', '--session', sessionId, '--destroy', 'true'], 60000); } catch (e) { /* 忽略 */ }
}
