'use strict';
// 嘉立创 EDA 专业版客户端运行器（零依赖）。
//
// 只做四件事：打开无头会话 → 会话级切离线 → invoke 执行一段客户端脚本 → 关闭自己开的会话。
// 绝不关闭 / 中止 origin=user 的会话（用户自己打开的窗口）。
//
// 两个实测约束（详见 docs/踩坑记录.md）：
//   P-01 本地 .eprj3 工程在 ONLINE / HALF_OFFLINE 下不加载，必须会话级切 OFFLINE；
//   P-03 sys_FileSystem 的读写接口对含中文的路径静默失败，所以输入输出都暂存到纯 ASCII 的临时目录。

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

function parseEnvelope(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch (e) { /* 继续 */ }
  for (const line of t.split(/\r?\n/)) {
    const s = line.trim();
    if (!s.startsWith('{')) continue;
    try { return JSON.parse(s); } catch (e) { /* 继续 */ }
  }
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { /* 放弃 */ }
  }
  return null;
}

function runCli(cli, args, timeoutMs) {
  const r = spawnSync(cli, args, {
    encoding: 'utf8',
    timeout: timeoutMs || 120000,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true
  });
  if (r.error) throw new Error(`执行 ${cli} ${args.join(' ')} 失败：${r.error.message}`);
  const env = parseEnvelope(r.stdout);
  if (!env) {
    throw new Error(`无法解析 ${cli} 输出：${String(r.stdout || '').slice(0, 400)} | stderr: ${String(r.stderr || '').slice(0, 400)}`);
  }
  return env;
}

function preflight(cli) {
  const c = cli || process.env.LCEDA_PRO_CLI || 'lceda-pro';
  const doctor = runCli(c, ['doctor'], 60000);
  const auth = runCli(c, ['auth', 'status'], 60000);
  return { cli: c, doctor, auth };
}

/**
 * 在客户端内执行一段脚本。
 * @param {object} opts
 * @param {string} opts.projectPath  .eprj3 工程文件绝对路径
 * @param {string} opts.body         客户端脚本正文（可使用顶层 await / return）
 * @param {object} opts.args         注入的 __args；其中 args.art[i].path 会被替换成暂存路径
 * @param {string[]} opts.artSrc     需要暂存的图片绝对路径，顺序与 args.art 对应
 * @param {string} opts.outName      导出文件名
 * @param {string} [opts.mode]       offline / none
 * @param {string} [opts.backDir]    产物拷回目录
 */
function runInClient(opts) {
  const cli = opts.cli || process.env.LCEDA_PRO_CLI || 'lceda-pro';
  const { projectPath, body, args = {}, artSrc = [], outName, mode = 'offline', timeoutMs = 900000, backDir } = opts;

  if (!fs.existsSync(projectPath)) throw new Error('找不到工程文件：' + projectPath);

  const stageRoot = path.join(os.tmpdir(), 'wishboard', `${path.basename(backDir || path.dirname(projectPath))}-${process.pid}`);
  const stageArtDir = path.join(stageRoot, 'art');
  const stageOutDir = path.join(stageRoot, 'out');
  fs.rmSync(stageRoot, { recursive: true, force: true });
  fs.mkdirSync(stageArtDir, { recursive: true });
  fs.mkdirSync(stageOutDir, { recursive: true });

  const staged = artSrc.map((src) => {
    if (!fs.existsSync(src)) throw new Error('找不到图片：' + src);
    const dst = path.join(stageArtDir, path.basename(src));
    fs.copyFileSync(src, dst);
    return dst.replace(/\\/g, '/');
  });

  const artArgs = (args.art || []).map((a, i) => ({ ...a, path: staged[i] }));
  if (artArgs.length !== staged.length) throw new Error('artSrc 与 args.art 数量不一致');

  const argsObj = {
    ...args,
    art: artArgs,
    outDir: stageOutDir.replace(/\\/g, '/') + '/',
    outName
  };

  const codeFile = path.join(stageOutDir, 'fabricate.generated.js');
  fs.writeFileSync(codeFile, `'use strict';\nconst __args = ${JSON.stringify(argsObj)};\n${body}\n`, 'utf8');

  const log = { cli, mode, projectPath, stageRoot, staged, outName };

  const openRes = runCli(cli, ['open', '--path', projectPath, '--headless', 'true'], 180000);
  const sessionId = openRes && openRes.value ? openRes.value.sessionId : null;
  if (!sessionId) throw new Error('打开工程失败：' + JSON.stringify(openRes).slice(0, 600));
  log.sessionId = sessionId;

  let res;
  try {
    if (mode && String(mode).toLowerCase() !== 'none') {
      const sw = runCli(cli, ['mode', 'switch', '--session', sessionId, '--target', mode], 120000);
      log.modeSwitch = sw && sw.value ? sw.value : sw;
    }
    res = runCli(cli, ['invoke', '--session', sessionId, '--code-file', codeFile, '--timeout', String(timeoutMs)], timeoutMs + 60000);
  } finally {
    // 只关自己开的会话
    try { runCli(cli, ['session', 'close', '--session', sessionId, '--destroy', 'true'], 60000); } catch (e) { /* 忽略 */ }
  }

  if (!res || res.ok === false) {
    return { ok: false, error: (res && res.error) || res, log };
  }

  const copied = [];
  if (backDir) {
    fs.mkdirSync(backDir, { recursive: true });
    for (const f of fs.readdirSync(stageOutDir)) {
      if (f === 'fabricate.generated.js') continue;
      const from = path.join(stageOutDir, f);
      if (!fs.statSync(from).isFile()) continue;
      fs.copyFileSync(from, path.join(backDir, f));
      copied.push(f);
    }
  }
  log.copied = copied;

  return { ok: true, value: res.value, log };
}

module.exports = { runCli, runInClient, preflight, parseEnvelope };
