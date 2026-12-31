'use strict';
// 只读解析 zip：列目录 + 按需解压单个条目。
// 用途：校验 Gerber 压缩包里是否有彩色丝印制造文件、Gerber 是否为 RS-274-X。

const fs = require('fs');
const zlib = require('zlib');

function readCentralDirectory(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 zip（找不到 EOCD）');

  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('中央目录签名错误');
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const size = buf.readUInt32LE(off + 24);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.slice(off + 46, off + 46 + nameLen).toString('utf8');
    entries.push({ name, method, compSize, size, localOff });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function extractEntry(buf, entry) {
  const lo = entry.localOff;
  if (buf.readUInt32LE(lo) !== 0x04034b50) throw new Error('本地文件头签名错误');
  const nameLen = buf.readUInt16LE(lo + 26);
  const extraLen = buf.readUInt16LE(lo + 28);
  const dataStart = lo + 30 + nameLen + extraLen;
  const comp = buf.slice(dataStart, dataStart + entry.compSize);
  if (entry.method === 0) return comp;
  if (entry.method === 8) return zlib.inflateRawSync(comp);
  throw new Error(`不支持的压缩方法：${entry.method}`);
}

function openZip(zipPath) {
  const buf = fs.readFileSync(zipPath);
  const entries = readCentralDirectory(buf);
  return {
    bytes: buf.length,
    entries,
    names: entries.map((e) => e.name),
    text(name) {
      const e = entries.find((x) => x.name === name);
      if (!e) return null;
      return extractEntry(buf, e).toString('utf8');
    },
    has(re) {
      return entries.some((e) => re.test(e.name));
    }
  };
}

module.exports = { openZip, readCentralDirectory, extractEntry };
