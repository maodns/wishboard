#!/usr/bin/env node
'use strict';
// 许愿板 C1 最小闭环：一张图 -> 彩色丝印 -> 带彩色丝印制造文件的 Gerber
//
// 用法：node run.js [--image art/badge.png] [--width 2000] [--height 2000] [--layer 3] [--out out]
//                  [--project project] [--name WishBoard_C1_Gerber.zip] [--mode offline] [--cli lceda-pro]
//
// 依赖：嘉立创 EDA 专业版桌面客户端（V4.1.94+，实测 4.1.148）+ lceda-pro CLI，零 npm 依赖。
//
// 为什么默认切 OFFLINE：本地 .eprj3 工程在 ONLINE / HALF_OFFLINE 模式下不加载
// （dmt_Project.getReadyState() = notLoaded），OFFLINE 下才 ready。
// 模式切换是**会话级**的，只影响本次 CLI 打开的无头会话，不影响用户自己打开的窗口。

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
};

const caseDir = __dirname;
const projectDir = path.resolve(caseDir, opt('project', 'project'));
const imagePath = path.resolve(caseDir, opt('image', 'art/badge.png'));
const widthMil = Number(opt('width', 2000));
const heightMil = Number(opt('height', 2000));
const layer = Number(opt('layer', 3));
const outDir = path.resolve(caseDir, opt('out', 'out'));
const outName = opt('name', 'WishBoard_C1_Gerber.zip');
const cli = opt('cli', process.env.LCEDA_PRO_CLI || 'lceda-pro');
const mode = String(opt('mode', 'offline'));
const timeoutMs = Number(opt('timeout', 600000));

function parseEnvelope(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch (e) { /* 继续尝试 */ }
  for (const line of t.split(/\r?\n/)) {
    const s = line.trim();
    if (!s.startsWith('{')) continue;
    try { return JSON.parse(s); } catch (e) { /* 继续尝试 */ }
  }
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { /* 放弃 */ }
  }
  return null;
}

function runCli(args, timeout) {
  const r = spawnSync(cli, args, {
    encoding: 'utf8',
    timeout: timeout || 120000,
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

// ---- 前置检查 ----
if (!fs.existsSync(imagePath)) {
  console.error('找不到图片：' + imagePath);
  process.exit(2);
}
const imageBytes = fs.statSync(imagePath).size;
if (imageBytes > 2 * 1024 * 1024) {
  console.error(`图片 ${imageBytes} 字节，超过彩色丝印导入限制 2MB（规则 CS-02）`);
  process.exit(2);
}
if (!fs.existsSync(projectDir)) {
  console.error('找不到工程目录：' + projectDir + '（先运行 build.js 生成工程）');
  process.exit(2);
}
const eprjName = fs.readdirSync(projectDir).find((f) => /\.eprj3$/i.test(f));
if (!eprjName) {
  console.error('工程目录内没有 .eprj3 文件：' + projectDir);
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });

const log = { cli, mode, project: path.join(projectDir, eprjName), image: imagePath, imageBytes };

// ---- 暂存：客户端文件系统接口不认非 ASCII 路径 ----
// 实测（4.1.148）：readFileFromFileSystem 对含中文的路径返回 undefined，
// 而 existsPathInFileSystem / listFilesOfFileSystem 正常；纯 ASCII 路径可正常读取。
// 因此输入图片与输出目录都先放到 %TEMP%\wishboard\<用例名>\ 下，跑完再由 Node 拷回用例目录。
const stageRoot = path.join(os.tmpdir(), 'wishboard', path.basename(caseDir));
const stageArtDir = path.join(stageRoot, 'art');
const stageOutDir = path.join(stageRoot, 'out');
fs.mkdirSync(stageArtDir, { recursive: true });
fs.mkdirSync(stageOutDir, { recursive: true });
const stageImage = path.join(stageArtDir, path.basename(imagePath));
fs.copyFileSync(imagePath, stageImage);
log.staging = { root: stageRoot, reason: '客户端文件系统接口不认非 ASCII 路径（实测 4.1.148）' };

// ---- 1) 打开无头会话 ----
const openRes = runCli(['open', '--path', path.join(projectDir, eprjName), '--headless', 'true'], 180000);
const sessionId = openRes && openRes.value && openRes.value.sessionId;
if (!sessionId) {
  console.error('打开工程失败：' + JSON.stringify(openRes).slice(0, 500));
  process.exit(1);
}
log.sessionId = sessionId;

let exitCode = 0;
try {
  // ---- 2) 会话级切到离线模式 ----
  if (mode && mode.toLowerCase() !== 'none') {
    const sw = runCli(['mode', 'switch', '--session', sessionId, '--target', mode], 120000);
    log.modeSwitch = sw && sw.value ? sw.value : sw;
  }

  // ---- 3) 注入参数并执行 ----
  const body = fs.readFileSync(path.join(caseDir, 'silk.js'), 'utf8');
  const argsObj = {
    imagePath: stageImage.replace(/\\/g, '/'),
    widthMil,
    heightMil,
    layer,
    fileName: path.basename(imagePath),
    outDir: stageOutDir.replace(/\\/g, '/') + '/',
    outName,
    gerberName: outName.replace(/\.zip$/i, '')
  };
  const codeFile = path.join(stageOutDir, 'silk.generated.js');
  fs.writeFileSync(codeFile, `'use strict';\nconst __args = ${JSON.stringify(argsObj)};\n${body}\n`);

  const res = runCli(['invoke', '--session', sessionId, '--code-file', codeFile, '--timeout', String(timeoutMs)], timeoutMs + 60000);
  if (!res.ok) {
    console.error('客户端执行失败：' + JSON.stringify(res.error || res).slice(0, 1000));
    exitCode = 1;
  } else {
    // ---- 把暂存目录里的产物拷回用例目录 ----
    const copied = [];
    for (const f of fs.readdirSync(stageOutDir)) {
      if (f === 'silk.generated.js') continue;
      const from = path.join(stageOutDir, f);
      if (!fs.statSync(from).isFile()) continue;
      fs.copyFileSync(from, path.join(outDir, f));
      copied.push(f);
    }
    log.copied = copied;
    console.log(JSON.stringify({ ok: true, log, value: res.value }, null, 2));
  }
} catch (e) {
  console.error(String(e && e.message || e));
  exitCode = 1;
} finally {
  // ---- 4) 关闭本次会话（只关自己开的） ----
  try { runCli(['session', 'close', '--session', sessionId, '--destroy', 'true'], 60000); } catch (e) { /* 忽略 */ }
}

process.exit(exitCode);
