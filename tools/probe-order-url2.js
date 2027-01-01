'use strict';
// 探针 2：区分「getPcbOrderUrl 不可用」与「下单检查未通过」。
//
// probe-order-url.js 两种模式都拿到 undefined。undefined 的官方含义是
// 「未通过下单检查或未达成下单条件」，但也可能是文档没激活 / 工程没真正加载。
// 本探针逐项确认前置条件，并试 placePcbOrder(false, true) 看返回值与耗时。
//
// 仍然不会产生订单：placePcbOrder 的 interactive=false 走静默检查；
// 若真返回 true 会打开下单页面（文档未说明不打开），所以只在最后一步调用一次。
//
// 用法：node tools/probe-order-url2.js [工程 .eprj3 绝对路径] [--place]

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCli } = require('../lib/client');

const cli = process.env.LCEDA_PRO_CLI || 'lceda-pro';
const repo = path.resolve(__dirname, '..');
const active = JSON.parse(fs.readFileSync(path.join(repo, 'cases/c1-minimal/artifacts/active-project.json'), 'utf8'));
const projectPath = process.argv[2] || active.eprj;
const doPlace = process.argv.includes('--place');

const body = `
const out = { steps: [] };
function note(k, v) { out.steps.push({ k, v: v === undefined ? '__undefined__' : v }); }

try { note('runMode', await eda.sys_Environment.getCurrentRunMode()); } catch (e) { note('runMode', 'ERR ' + (e && e.message || e)); }
try { note('pcbDocs', (await eda.dmt_Pcb.getAllPcbsInfo()).map((p) => ({ uuid: p.uuid, name: p.name }))); } catch (e) { note('pcbDocs', 'ERR ' + (e && e.message || e)); }
try { note('currentDoc', await eda.dmt_Editor.getCurrentDocument?.()); } catch (e) { note('currentDoc', 'ERR ' + (e && e.message || e)); }

// 激活 PCB 文档后再试
try {
  const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
  if (pcbs.length) { await eda.dmt_Editor.openDocument(pcbs[0].uuid); note('openedPcb', pcbs[0].uuid); }
} catch (e) { note('openedPcb', 'ERR ' + (e && e.message || e)); }

try {
  const prims = await eda.pcb_Primitive.findPrimitives({ limit: 5 });
  note('primitiveCount', (prims.items || []).length);
} catch (e) { note('primitiveCount', 'ERR ' + (e && e.message || e)); }

try { note('pcbOrderUrl', await eda.pcb_ManufactureData.getPcbOrderUrl()); } catch (e) { note('pcbOrderUrl', 'ERR ' + (e && e.message || e)); }
try { note('layoutOrderUrl', await eda.pcb_ManufactureData.getLayoutOrderUrl()); } catch (e) { note('layoutOrderUrl', 'ERR ' + (e && e.message || e)); }

if (__args.doPlace) {
  try {
    const t0 = Date.now();
    const r = await eda.pcb_ManufactureData.placePcbOrder(false, true);
    note('placePcbOrder', { returned: r === undefined ? '__undefined__' : r, ms: Date.now() - t0 });
  } catch (e) { note('placePcbOrder', 'ERR ' + (e && e.message || e)); }
}

return out;
`;

const stageDir = path.join(process.env.SystemDrive || 'C:', 'Users', os.userInfo().username, 'AppData', 'Local', 'Temp', 'wishboard-probe');
fs.mkdirSync(stageDir, { recursive: true });
const codeFile = path.join(stageDir, 'probe-order-url2.generated.js');
fs.writeFileSync(codeFile, `'use strict';\nconst __args = ${JSON.stringify({ doPlace })};\n${body}\n`, 'utf8');

console.log('工程：', projectPath, '| doPlace =', doPlace);

const openRes = runCli(cli, ['open', '--path', projectPath, '--headless', 'true'], 180000);
const sessionId = openRes && openRes.value ? openRes.value.sessionId : null;
if (!sessionId) throw new Error('打开失败：' + JSON.stringify(openRes).slice(0, 400));
let res;
try {
  res = runCli(cli, ['invoke', '--session', sessionId, '--code-file', codeFile, '--timeout', '240000'], 300000);
} finally {
  try { runCli(cli, ['session', 'close', '--session', sessionId, '--destroy', 'true'], 60000); } catch (e) { /* 忽略 */ }
}
console.log(JSON.stringify(res, null, 2));
