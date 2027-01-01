'use strict';
// 探针：getPcbOrderUrl / getComponentsOrderUrl 在本地 .eprj3 工程上能否返回下单页 URL。
//
// 背景（A9 真实闭环）：CLI 没有 order 命令，但 eda.pcb_ManufactureData 有
//   getPcbOrderUrl()      静默生成下单资料，返回下单页 URL（ADD since EDA v4.1.115）
//   placePcbOrder()       旧接口，交互式弹窗，入参暂无作用
// 官方文档明确「编辑器不自动打开下单页面」，所以本探针**不会产生订单**，只取 URL。
//
// 关键矛盾：本地 .eprj3 必须会话级切 OFFLINE 才加载（P-01），但下单需要 ONLINE 账号。
// 所以两种模式都要试。
//
// 用法：node tools/probe-order-url.js [工程 .eprj3 绝对路径]

const fs = require('fs');
const path = require('path');
const { runCli } = require('../lib/client');

const cli = process.env.LCEDA_PRO_CLI || 'lceda-pro';
const repo = path.resolve(__dirname, '..');
const active = JSON.parse(fs.readFileSync(path.join(repo, 'cases/c1-minimal/artifacts/active-project.json'), 'utf8'));
const projectPath = process.argv[2] || active.eprj;

const body = `
const out = { mode: null, pcb: {}, components: {} };
try { out.mode = await eda.sys_Environment.getCurrentRunMode?.(); } catch (e) { out.mode = 'ERR ' + (e && e.message || e); }
try {
  const url = await eda.pcb_ManufactureData.getPcbOrderUrl();
  out.pcb.url = url === undefined ? '__undefined__' : url;
} catch (e) { out.pcb.err = String(e && e.message || e); }
try {
  const url = await eda.pcb_ManufactureData.getComponentsOrderUrl();
  out.components.url = url === undefined ? '__undefined__' : url;
} catch (e) { out.components.err = String(e && e.message || e); }
return out;
`;

const stageDir = path.join(process.env.SystemDrive || 'C:', 'Users', require('os').userInfo().username, 'AppData', 'Local', 'Temp', 'wishboard-probe');
fs.mkdirSync(stageDir, { recursive: true });
const codeFile = path.join(stageDir, 'probe-order-url.generated.js');
fs.writeFileSync(codeFile, `'use strict';\nconst __args = {};\n${body}\n`, 'utf8');

console.log('工程：', projectPath);

for (const mode of ['offline', 'online']) {
  const openRes = runCli(cli, ['open', '--path', projectPath, '--headless', 'true'], 180000);
  const sessionId = openRes && openRes.value ? openRes.value.sessionId : null;
  if (!sessionId) { console.log(mode, '打开失败：', JSON.stringify(openRes).slice(0, 300)); continue; }
  let res;
  try {
    if (mode === 'offline') {
      runCli(cli, ['mode', 'switch', '--session', sessionId, '--target', 'offline'], 120000);
    }
    res = runCli(cli, ['invoke', '--session', sessionId, '--code-file', codeFile, '--timeout', '180000'], 240000);
  } catch (e) {
    res = { ok: false, error: String(e && e.message || e) };
  } finally {
    try { runCli(cli, ['session', 'close', '--session', sessionId, '--destroy', 'true'], 60000); } catch (e) { /* 忽略 */ }
  }
  console.log(`--- mode=${mode} ---`);
  console.log(JSON.stringify(res, null, 2));
}
