'use strict';
// 许愿板公共工具：单位换算、JSON 读写、命令行解析、图片头信息解析。
// 约定：规格（spec）与报告一律用 mm；EDA 客户端 API 一律用 mil。

const fs = require('fs');
const path = require('path');

const MIL_PER_MM = 39.37007874015748;

const mm2mil = (mm) => mm * MIL_PER_MM;
const mil2mm = (mil) => mil / MIL_PER_MM;
const round = (v, n = 4) => {
  const k = 10 ** n;
  return Math.round(v * k) / k;
};

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

function isAscii(s) {
  return /^[\x00-\x7F]*$/.test(String(s));
}

// 解析 --key value / --flag 形式的参数
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        out[key] = true;
      } else {
        out[key] = next;
        i += 1;
      }
    } else {
      out._.push(a);
    }
  }
  return out;
}

// 只读图片头，拿格式与像素尺寸（零依赖）
function imageInfo(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
    return { format: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) { i += 1; continue; }
      const marker = buf[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { format: 'jpg', height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      const len = buf.readUInt16BE(i + 2);
      i += 2 + len;
    }
    return { format: 'jpg', width: null, height: null };
  }
  return { format: 'unknown', width: null, height: null };
}

// 两个矩形（mm）的最小间距；重叠时返回负值（穿透深度）
function rectDistance(a, b) {
  const dx = Math.max(a.minX - b.maxX, b.minX - a.maxX);
  const dy = Math.max(a.minY - b.maxY, b.minY - a.maxY);
  if (dx <= 0 && dy <= 0) {
    // 重叠：返回负的最小穿透深度
    return -Math.min(-dx, -dy);
  }
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
}

module.exports = {
  MIL_PER_MM,
  mm2mil,
  mil2mm,
  round,
  readJson,
  writeJson,
  isAscii,
  parseArgs,
  imageInfo,
  rectDistance
};
