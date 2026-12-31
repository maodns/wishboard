#!/usr/bin/env node
'use strict';
// 校验导出的 Gerber 压缩包：是否真的带彩色丝印制造文件
// 用法：node verify.js [--zip out/WishBoard_C1_Gerber.zip]
// 判定依据：官方文档说明，勾选“生成彩色丝印制造文件”后，Gerber 压缩包内会包含
//           Fabrication_ColorfulTopSilkscreen.FCTS / Fabrication_ColorfulBottomSilkscreen.FCBS
//           （来源：https://prodocs.lceda.cn/cn/pcb/other-draw-colorful-silkscreen/index.html）

const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
};
const zipPath = path.resolve(__dirname, opt('zip', 'out/WishBoard_C1_Gerber.zip'));

if (!fs.existsSync(zipPath)) {
  console.error('找不到 Gerber 压缩包：' + zipPath);
  process.exit(2);
}

/** 只读 zip 中央目录，列出条目名与大小（不解压，零依赖）。 */
function listZipEntries(buf) {
  let eocd = -1;
  const from = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= from; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 zip 文件（找不到中央目录结束记录）');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const size = buf.readUInt32LE(off + 20);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    entries.push({ name, size });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

const buf = fs.readFileSync(zipPath);
const entries = listZipEntries(buf);
const names = entries.map((e) => e.name);

const checks = [
  {
    id: 'CS-04',
    title: '压缩包内含彩色丝印制造文件',
    pass: names.some((n) => /Fabrication_Colorful(Top|Bottom)Silkscreen\.(FCTS|FCBS)$/i.test(n)),
    detail: '需要 Fabrication_ColorfulTopSilkscreen.FCTS 或 Fabrication_ColorfulBottomSilkscreen.FCBS'
  },
  {
    id: 'PCB-04',
    title: '含板框层（外形）Gerber',
    pass: names.some((n) => /BoardOutline|\.GKO$|\.GM1$/i.test(n)),
    detail: '需要板框/外形层文件'
  },
  {
    id: 'GERBER',
    title: '含顶层线路 Gerber',
    pass: names.some((n) => /\.GTL$/i.test(n)),
    detail: '需要顶层线路层（.GTL）'
  }
];

const report = {
  zip: zipPath,
  bytes: buf.length,
  entryCount: entries.length,
  colorfulFiles: names.filter((n) => /Colorful/i.test(n)),
  entries,
  checks,
  passed: checks.every((c) => c.pass)
};

console.log(JSON.stringify(report, null, 2));
process.exit(report.passed ? 0 : 1);
