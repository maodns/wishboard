'use strict';
// 嘉立创 EDA 专业版客户端运行器（零依赖）。
//
// 只做四件事：打开无头会话 → 会话级切离线 → invoke 执行一段客户端脚本 → 关闭自己开的会话。
// 绝不关闭 / 中止 origin=user 的会话（用户自己打开的窗口）。
//
// 三个实测约束（详见 docs/踩坑记录.md）：
//   P-01 本地 .eprj3 工程在 ONLINE / HALF_OFFLINE 下不加载，必须会话级切 OFFLINE；
//   P-03 sys_FileSystem 的读写接口对含中文的路径静默失败，所以输入输出都暂存到纯 ASCII 的临时目录；
//   P-16 「纯 ASCII」不够：客户端 readFileFromFileSystem 只认**真实用户临时目录**，
//        在被重定向的沙箱 TEMP（WorkBuddy 多开 / CI 容器）里 exists=true 但 read 返回 undefined，
//        而 saveFileToFileSystem 却能写成功（读写不对称）。所以这里用「候选根 + 客户端探针」自动选根。

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const PROBE_NAME = '__wishboard_stage_probe.txt';
const PROBE_CODE = '__wishboard_probe.generated.js';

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
 * 候选暂存根目录，按优先级排列。
 *   1) 环境变量 WISHBOARD_STAGE_DIR（显式指定，最高优先）
 *   2) os.tmpdir()（常规环境一次命中）
 *   3) Windows 真实用户临时目录 <SystemDrive>\Users\<用户名>\AppData\Local\Temp
 *      （TEMP/TMP 被沙箱重定向时的兜底，见 P-16）
 */
function stageRootCandidates() {
  const list = [];
  if (process.env.WISHBOARD_STAGE_DIR) list.push(process.env.WISHBOARD_STAGE_DIR);
  list.push(os.tmpdir());
  if (process.platform === 'win32') {
    const drive = process.env.SystemDrive || 'C:';
    const user = (os.userInfo() && os.userInfo().username) || process.env.USERNAME;
    if (user) list.push(path.join(drive + path.sep, 'Users', user, 'AppData', 'Local', 'Temp'));
  }
  const seen = new Set();
  const out = [];
  for (const p of list) {
    if (!p) continue;
    const r = path.resolve(p);
    const k = r.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

/** 把输入图片暂存到指定根，并生成主脚本文件。 */
function stageInto(root, tag, artSrc, args, outName, body) {
  const stageRoot = path.join(root, 'wishboard', tag);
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

  const argsObj = { ...args, art: artArgs, outDir: stageOutDir.replace(/\\/g, '/') + '/', outName };
  const codeFile = path.join(stageOutDir, 'fabricate.generated.js');
  fs.writeFileSync(codeFile, `'use strict';\nconst __args = ${JSON.stringify(argsObj)};\n${body}\n`, 'utf8');

  return { stageRoot, stageArtDir, stageOutDir, staged, argsObj, codeFile };
}

/** 客户端探针脚本：逐个读暂存图片 + 往 outDir 写一个 16 字节文件，验证该根可读可写。 */
const PROBE_BODY = `
const out = { reads: [], write: null };
for (const p of __args.paths) {
  const r = { path: p, ok: false, size: null };
  try {
    const f = await eda.sys_FileSystem.readFileFromFileSystem(p);
    r.ok = !!f;
    r.size = f ? f.size : null;
  } catch (e) { r.err = String(e && e.message || e); }
  out.reads.push(r);
}
try {
  const payload = 'wishboard-probe';
  const file = typeof File === 'function'
    ? new File([payload], __args.probeName, { type: 'text/plain' })
    : new Blob([payload], { type: 'text/plain' });
  const saved = await eda.sys_FileSystem.saveFileToFileSystem(__args.outDir, file, __args.probeName);
  const exists = await eda.sys_FileSystem.existsPathInFileSystem(__args.outDir + __args.probeName);
  out.write = { savedReturn: saved === undefined ? '__undefined__' : saved, exists: !!exists };
} catch (e) { out.write = { err: String(e && e.message || e) }; }
return out;
`;

function probeRoot(cli, sessionId, st) {
  const probeFile = path.join(st.stageOutDir, PROBE_CODE);
  const probeArgs = {
    paths: st.staged,
    outDir: st.stageOutDir.replace(/\\/g, '/') + '/',
    probeName: PROBE_NAME
  };
  fs.writeFileSync(probeFile, `'use strict';\nconst __args = ${JSON.stringify(probeArgs)};\n${PROBE_BODY}\n`, 'utf8');
  const res = runCli(cli, ['invoke', '--session', sessionId, '--code-file', probeFile, '--timeout', '120000'], 180000);
  if (!res || res.ok === false) {
    return { ok: false, error: (res && res.error) || res };
  }
  const v = res.value || {};
  const readsOk = (v.reads || []).every((r) => r && r.ok);
  const writeOk = !!(v.write && v.write.exists);
  return { ok: readsOk && writeOk, reads: v.reads || [], write: v.write || null };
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

  const tag = `${path.basename(backDir || path.dirname(projectPath))}-${process.pid}`;
  const log = { cli, mode, projectPath, outName, stageAttempts: [] };

  const openRes = runCli(cli, ['open', '--path', projectPath, '--headless', 'true'], 180000);
  const sessionId = openRes && openRes.value ? openRes.value.sessionId : null;
  if (!sessionId) throw new Error('打开工程失败：' + JSON.stringify(openRes).slice(0, 600));
  log.sessionId = sessionId;

  let res = null;
  let chosen = null;
  try {
    if (mode && String(mode).toLowerCase() !== 'none') {
      const sw = runCli(cli, ['mode', 'switch', '--session', sessionId, '--target', mode], 120000);
      log.modeSwitch = sw && sw.value ? sw.value : sw;
    }

    // 逐个候选根试：暂存 → 客户端探针（读图 + 写文件）→ 通过才跑主脚本
    const roots = stageRootCandidates();
    let lastProbe = null;
    for (const root of roots) {
      const st = stageInto(root, tag, artSrc, args, outName, body);
      let probe;
      try {
        probe = probeRoot(cli, sessionId, st);
      } catch (e) {
        probe = { ok: false, error: String(e && e.message || e) };
      }
      log.stageAttempts.push({ root: st.stageRoot, probeOk: probe.ok, probe });
      lastProbe = probe;
      if (!probe.ok) continue;

      chosen = st;
      log.stageRoot = st.stageRoot;
      log.staged = st.staged;
      res = runCli(cli, ['invoke', '--session', sessionId, '--code-file', st.codeFile, '--timeout', String(timeoutMs)], timeoutMs + 60000);
      break;
    }

    if (!chosen) {
      return {
        ok: false,
        log,
        error: {
          code: 'STAGE_UNREADABLE',
          message: '所有候选暂存目录客户端都读不到（exists=true 但 readFileFromFileSystem 返回 undefined）。'
            + '请用 WISHBOARD_STAGE_DIR 指定一个纯 ASCII 且客户端可读的目录。',
          candidates: roots,
          lastProbe
        }
      };
    }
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
    for (const f of fs.readdirSync(chosen.stageOutDir)) {
      if (f === 'fabricate.generated.js' || f === PROBE_CODE || f === PROBE_NAME) continue;
      const from = path.join(chosen.stageOutDir, f);
      if (!fs.statSync(from).isFile()) continue;
      fs.copyFileSync(from, path.join(backDir, f));
      copied.push(f);
    }
  }
  log.copied = copied;

  return { ok: true, value: res.value, log };
}

module.exports = { runCli, runInClient, preflight, parseEnvelope, stageRootCandidates };
