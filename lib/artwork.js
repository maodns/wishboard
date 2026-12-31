'use strict';
// 许愿板「图案规整」（验收项 A2）。
//
// 目标：把用户给的任意图片规整成**适合彩色丝印**的形式——
//   1) 限色：把连续色调压到有限个纯色（丝印是专色印刷，不是照片打印）
//   2) 去细碎纹理：删掉比最小线宽还小的孤立色块（印不出来，只会糊成脏点）
//   3) 限最小线宽：把过细的线条加粗到最小线宽（否则生产时断线/糊边）
//
// ⚠️ 重要口径（与 rules/README.md 的原则一致）：
//   官方规则表（rules/工艺规则.json）里**没有**「彩色丝印图案的颜色数上限」和
//   「图案最小线宽」这两条规则——CS-02 只规定了格式与 2MB 大小。
//   因此本模块的所有阈值都是**工程经验默认值**，报告中必须显式标注为「规则未覆盖」，
//   不允许伪装成官方要求。SILK-01 的「字符粗细 ≥0.15mm」只针对字符，**不能**直接套到图案上，
//   这里仅把它当作默认阈值的参考口径。
//
// 零依赖：PNG 解码/编码用 Node 内置 zlib 手写；JPG 不支持（CS-02 允许 JPG，但规整需要像素级操作，
// 遇到 JPG 一律报 manual，要求先转 PNG，不做假成功）。

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// 工程经验默认值（官方规则未覆盖，报告里必须标注）
const DEFAULTS = {
  maxColors: 8,          // 颜色数上限
  minLineMm: 0.15,       // 最小线宽（参考 SILK-01 字符粗细口径，非官方图案规则）
  alphaCutoff: 128,      // alpha 低于此值视为透明（丝印无法表现半透明）
  minAreaFactor: 1.0     // 孤立色块面积阈值 = minLinePx² × 该系数
};

// ============================================================ PNG 解码
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilter(raw, width, height, bpp) {
  const stride = width * bpp;
  const out = Buffer.alloc(height * stride);
  let pos = 0;
  for (let y = 0; y < height; y += 1) {
    const type = raw[pos];
    pos += 1;
    const line = raw.subarray(pos, pos + stride);
    pos += stride;
    const cur = out.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev ? prev[x] : 0;
      const c = (prev && x >= bpp) ? prev[x - bpp] : 0;
      let v = line[x];
      if (type === 1) v += a;
      else if (type === 2) v += b;
      else if (type === 3) v += ((a + b) >> 1);
      else if (type === 4) v += paeth(a, b, c);
      else if (type !== 0) throw new Error(`不支持的 PNG 过滤器类型 ${type}`);
      cur[x] = v & 0xff;
    }
  }
  return out;
}

/**
 * 解码 PNG → { width, height, data(Uint8Array RGBA) }
 * 支持：位深 8/16，颜色类型 0/2/3/4/6，非隔行。隔行（interlace=1）不支持。
 */
function decodePng(buf) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) throw new Error('不是 PNG 文件');
  let i = 8;
  let ihdr = null;
  let palette = null;
  let trns = null;
  const idat = [];
  while (i < buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.subarray(i + 4, i + 8).toString('latin1');
    const data = buf.subarray(i + 8, i + 8 + len);
    if (type === 'IHDR') {
      ihdr = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        interlace: data[12]
      };
    } else if (type === 'PLTE') palette = Buffer.from(data);
    else if (type === 'tRNS') trns = Buffer.from(data);
    else if (type === 'IDAT') idat.push(Buffer.from(data));
    else if (type === 'IEND') break;
    i += 12 + len;
  }
  if (!ihdr) throw new Error('PNG 缺少 IHDR');
  if (ihdr.interlace !== 0) throw new Error('不支持隔行（interlaced）PNG，请先转成非隔行');
  if (![8, 16].includes(ihdr.bitDepth)) throw new Error(`不支持位深 ${ihdr.bitDepth}（仅支持 8/16）`);

  const { width, height, bitDepth, colorType } = ihdr;
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`不支持颜色类型 ${colorType}`);
  const bytesPerSample = bitDepth / 8;
  const bpp = channels * bytesPerSample;

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const px = unfilter(raw, width, height, bpp);

  const out = new Uint8Array(width * height * 4);
  const stride = width * bpp;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = y * stride + x * bpp;
      const d = (y * width + x) * 4;
      const s = (k) => (bitDepth === 16 ? px[o + k * 2] : px[o + k]); // 16 位取高字节
      if (colorType === 0) {
        const g = s(0);
        out[d] = g; out[d + 1] = g; out[d + 2] = g; out[d + 3] = 255;
      } else if (colorType === 2) {
        out[d] = s(0); out[d + 1] = s(1); out[d + 2] = s(2); out[d + 3] = 255;
      } else if (colorType === 3) {
        const idx = px[o];
        if (!palette) throw new Error('索引色 PNG 缺少 PLTE');
        out[d] = palette[idx * 3] || 0;
        out[d + 1] = palette[idx * 3 + 1] || 0;
        out[d + 2] = palette[idx * 3 + 2] || 0;
        out[d + 3] = trns && idx < trns.length ? trns[idx] : 255;
      } else if (colorType === 4) {
        const g = s(0);
        out[d] = g; out[d + 1] = g; out[d + 2] = g; out[d + 3] = s(1);
      } else {
        out[d] = s(0); out[d + 1] = s(1); out[d + 2] = s(2); out[d + 3] = s(3);
      }
    }
  }
  return { width, height, data: out, meta: ihdr };
}

// ============================================================ PNG 编码
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

function encodePng(img) {
  const { width, height, data } = img;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter: None
    Buffer.from(data.buffer, data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    PNG_SIG,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

// ============================================================ 图像统计
function countColors(data) {
  const set = new Set();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    set.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
  }
  return set.size;
}

// 把 alpha 二值化（丝印无法表现半透明）
function binarizeAlpha(data, cutoff) {
  let changed = 0;
  for (let i = 3; i < data.length; i += 4) {
    const a = data[i];
    if (a === 0) continue;
    const v = a >= cutoff ? 255 : 0;
    if (v !== a) { data[i] = v; changed += 1; }
  }
  return changed;
}

// ============================================================ 限色（中位切分 + 最近色映射）
function medianCut(data, maxColors) {
  const buckets = new Map();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    buckets.set(key, (buckets.get(key) || 0) + 1);
  }
  let boxes = [Array.from(buckets.entries()).map(([k, n]) => ({ r: (k >> 16) & 255, g: (k >> 8) & 255, b: k & 255, n }))];
  boxes = boxes.filter((b) => b.length);

  const rangeOf = (box) => {
    let rMin = 255, rMax = 0, gMin = 255, gMax = 0, bMin = 255, bMax = 0;
    for (const p of box) {
      if (p.r < rMin) rMin = p.r; if (p.r > rMax) rMax = p.r;
      if (p.g < gMin) gMin = p.g; if (p.g > gMax) gMax = p.g;
      if (p.b < bMin) bMin = p.b; if (p.b > bMax) bMax = p.b;
    }
    return { r: rMax - rMin, g: gMax - gMin, b: bMax - bMin };
  };

  while (boxes.length < maxColors) {
    // 选「像素数最多且范围最大」的盒子切分
    let bestIdx = -1;
    let bestScore = 0;
    boxes.forEach((box, idx) => {
      if (box.length < 2) return;
      const rg = rangeOf(box);
      const span = Math.max(rg.r, rg.g, rg.b);
      if (span === 0) return;
      const score = span * Math.log2(1 + box.length);
      if (score > bestScore) { bestScore = score; bestIdx = idx; }
    });
    if (bestIdx < 0) break;
    const box = boxes[bestIdx];
    const rg = rangeOf(box);
    const axis = rg.r >= rg.g && rg.r >= rg.b ? 'r' : (rg.g >= rg.b ? 'g' : 'b');
    box.sort((p, q) => p[axis] - q[axis]);
    // 按像素数加权找中位点
    const total = box.reduce((s, p) => s + p.n, 0);
    let acc = 0;
    let split = 1;
    for (let k = 0; k < box.length - 1; k += 1) {
      acc += box[k].n;
      if (acc >= total / 2) { split = k + 1; break; }
      split = k + 1;
    }
    boxes.splice(bestIdx, 1, box.slice(0, split), box.slice(split));
  }

  return boxes.filter((b) => b.length).map((box) => {
    const t = box.reduce((s, p) => s + p.n, 0);
    return {
      r: Math.round(box.reduce((s, p) => s + p.r * p.n, 0) / t),
      g: Math.round(box.reduce((s, p) => s + p.g * p.n, 0) / t),
      b: Math.round(box.reduce((s, p) => s + p.b * p.n, 0) / t),
      n: t
    };
  });
}

function applyPalette(data, palette) {
  const cache = new Map();
  let changed = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    let c = cache.get(key);
    if (!c) {
      let best = palette[0];
      let bestD = Infinity;
      for (const p of palette) {
        const d = (p.r - data[i]) ** 2 + (p.g - data[i + 1]) ** 2 + (p.b - data[i + 2]) ** 2;
        if (d < bestD) { bestD = d; best = p; }
      }
      c = best;
      cache.set(key, c);
    }
    if (data[i] !== c.r || data[i + 1] !== c.g || data[i + 2] !== c.b) changed += 1;
    data[i] = c.r; data[i + 1] = c.g; data[i + 2] = c.b;
  }
  return changed;
}

// ============================================================ 去细碎纹理（连通域面积过滤）
function removeSpeckles(img, minAreaPx) {
  const { width, height, data } = img;
  const n = width * height;
  const label = new Int32Array(n).fill(-1);
  const comps = [];
  const stack = new Int32Array(n);
  let removed = 0;
  let removedPx = 0;

  for (let start = 0; start < n; start += 1) {
    if (label[start] !== -1) continue;
    const s4 = start * 4;
    if (data[s4 + 3] === 0) { label[start] = -2; continue; }
    const id = comps.length;
    const key = (data[s4] << 16) | (data[s4 + 1] << 8) | data[s4 + 2];
    let sp = 0;
    stack[sp++] = start;
    label[start] = id;
    const members = [];
    while (sp > 0) {
      const cur = stack[--sp];
      members.push(cur);
      const cx = cur % width;
      const cy = (cur - cx) / width;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const ni = ny * width + nx;
          if (label[ni] !== -1) continue;
          const n4 = ni * 4;
          if (data[n4 + 3] === 0) { label[ni] = -2; continue; }
          const nk = (data[n4] << 16) | (data[n4 + 1] << 8) | data[n4 + 2];
          if (nk !== key) continue;
          label[ni] = id;
          stack[sp++] = ni;
        }
      }
    }
    comps.push({ id, key, members, area: members.length });
  }

  for (const c of comps) {
    if (c.area >= minAreaPx) continue;
    for (const idx of c.members) data[idx * 4 + 3] = 0; // 置透明 = 删掉
    removed += 1;
    removedPx += c.area;
  }
  return { components: comps.length, removed, removedPx, minAreaPx };
}

// ============================================================ 限最小线宽（细线加粗）
function measureRuns(img) {
  const { width, height, data } = img;
  const hRun = new Int32Array(width * height);
  const vRun = new Int32Array(width * height);
  const keyAt = (i) => (data[i * 4 + 3] === 0 ? -1 : ((data[i * 4] << 16) | (data[i * 4 + 1] << 8) | data[i * 4 + 2]));

  for (let y = 0; y < height; y += 1) {
    let x = 0;
    while (x < width) {
      const k = keyAt(y * width + x);
      let e = x;
      while (e + 1 < width && keyAt(y * width + e + 1) === k) e += 1;
      const len = e - x + 1;
      for (let t = x; t <= e; t += 1) hRun[y * width + t] = len;
      x = e + 1;
    }
  }
  for (let x = 0; x < width; x += 1) {
    let y = 0;
    while (y < height) {
      const k = keyAt(y * width + x);
      let e = y;
      while (e + 1 < height && keyAt((e + 1) * width + x) === k) e += 1;
      const len = e - y + 1;
      for (let t = y; t <= e; t += 1) vRun[t * width + x] = len;
      x = x; // no-op，保持可读
      y = e + 1;
    }
  }
  return { hRun, vRun, keyAt };
}

function thickenThin(img, minLinePx, maxPasses = 3) {
  const { width, height, data } = img;
  const n = width * height;
  let totalThin = 0;
  let totalPainted = 0;
  let passes = 0;

  for (let pass = 0; pass < maxPasses; pass += 1) {
    const { hRun, vRun, keyAt } = measureRuns(img);
    const thin = new Uint8Array(n);
    const need = new Uint8Array(n);
    let thinCount = 0;
    for (let i = 0; i < n; i += 1) {
      if (!isThinAt(img, i, hRun, vRun, keyAt, minLinePx)) continue;
      thin[i] = 1;
      const run = Math.min(hRun[i], vRun[i]);
      // 需要加宽的量：把当前最短游程补到 minLinePx，两侧各扩 ceil(缺口/2)
      need[i] = Math.min(255, Math.ceil((minLinePx - run) / 2));
      thinCount += 1;
    }
    if (pass === 0) totalThin = thinCount;
    if (!thinCount) break;
    passes += 1;

    // 只往「透明」或「本来就是细线」的像素上涂，不破坏已成形的实心区域
    let painted = 0;
    for (let i = 0; i < n; i += 1) {
      if (!thin[i]) continue;
      const k = keyAt(i);
      const half = need[i];
      const cx = i % width;
      const cy = (i - cx) / width;
      for (let dy = -half; dy <= half; dy += 1) {
        for (let dx = -half; dx <= half; dx += 1) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const ni = ny * width + nx;
          if (keyAt(ni) === -1 || thin[ni]) {
            const t = ni * 4;
            if (data[t + 3] === 0) {
              data[t] = (k >> 16) & 255; data[t + 1] = (k >> 8) & 255; data[t + 2] = k & 255; data[t + 3] = 255;
              painted += 1;
            }
          }
        }
      }
    }
    totalPainted += painted;
    if (!painted) break; // 这一轮没有任何可涂的像素，继续也不会收敛
  }

  return { thinPixels: totalThin, painted: totalPainted, passes, minLinePx };
}

// 统计「仍低于最小线宽」的像素数（加粗后复测，用于报告前后对比）
//
// 判定口径（重要）：
//   只把「真正孤立或半孤立的细线」算作细线——即短游程方向上**至少一侧是透明**。
//   两个实心色块之间的边界过渡带游程也很短，但那是**色块边界**而不是线，
//   加粗它只会让图案边界变糊，因此不计入、也不处理。
function isThinAt(img, i, hRun, vRun, keyAt, minLinePx) {
  const k = keyAt(i);
  if (k === -1) return false;
  const { width, height } = img;
  const cx = i % width;
  const cy = (i - cx) / width;
  const hShort = hRun[i] < minLinePx;
  const vShort = vRun[i] < minLinePx;
  if (!hShort && !vShort) return false;
  // 短游程方向上两侧是否至少有一侧透明
  const clear = (side) => {
    const nx = cx + side[0];
    const ny = cy + side[1];
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) return true; // 图像外按透明算
    return keyAt(ny * width + nx) === -1;
  };
  if (hShort && (clear([-1, 0]) || clear([1, 0]))) return true;
  if (vShort && (clear([0, -1]) || clear([0, 1]))) return true;
  return false;
}

function countThin(img, minLinePx) {
  const { hRun, vRun, keyAt } = measureRuns(img);
  let c = 0;
  const n = img.width * img.height;
  for (let i = 0; i < n; i += 1) {
    if (isThinAt(img, i, hRun, vRun, keyAt, minLinePx)) c += 1;
  }
  return c;
}

// ============================================================ 缩放（最近邻，生成前后对比图用）
function resize(img, maxSide) {
  const { width, height, data } = img;
  const k = Math.min(1, maxSide / Math.max(width, height));
  if (k >= 1) return img;
  const w = Math.max(1, Math.round(width * k));
  const h = Math.max(1, Math.round(height * k));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(height - 1, Math.floor(y / k));
    for (let x = 0; x < w; x += 1) {
      const sx = Math.min(width - 1, Math.floor(x / k));
      const s = (sy * width + sx) * 4;
      const d = (y * w + x) * 4;
      out[d] = data[s]; out[d + 1] = data[s + 1]; out[d + 2] = data[s + 2]; out[d + 3] = data[s + 3];
    }
  }
  return { width: w, height: h, data: out };
}

// 前后对比图：左原图 | 右规整后，中间留 8px 灰条
function sideBySide(before, after, maxSide = 512) {
  const a = resize(before, maxSide);
  const b = resize(after, maxSide);
  const h = Math.max(a.height, b.height);
  const gap = 8;
  const w = a.width + gap + b.width;
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i += 1) { out[i * 4] = 220; out[i * 4 + 1] = 220; out[i * 4 + 2] = 220; out[i * 4 + 3] = 255; }
  const blit = (src, ox) => {
    for (let y = 0; y < src.height; y += 1) {
      for (let x = 0; x < src.width; x += 1) {
        const s = (y * src.width + x) * 4;
        const d = (y * w + ox + x) * 4;
        if (src.data[s + 3] === 0) continue; // 透明处保留灰底
        out[d] = src.data[s]; out[d + 1] = src.data[s + 1]; out[d + 2] = src.data[s + 2]; out[d + 3] = 255;
      }
    }
  };
  blit(a, 0);
  blit(b, a.width + gap);
  return { width: w, height: h, data: out };
}

// ============================================================ 主流程
/**
 * @param {string} srcFile  输入图片
 * @param {object} opts
 *   widthMm / heightMm  图案在板上的实际尺寸（决定 mm↔px 换算）
 *   maxColors / minLineMm / alphaCutoff / minAreaFactor
 * @returns {object} 规整结果与参数、前后统计
 */
function regularize(srcFile, opts = {}) {
  const buf = fs.readFileSync(srcFile);
  const isPng = buf.length > 8 && buf.subarray(0, 8).equals(PNG_SIG);
  if (!isPng) {
    return {
      ok: false,
      manual: true,
      reason: '只支持 PNG 的像素级规整；JPG / 其他格式需先转成 PNG（不做假成功）',
      file: srcFile
    };
  }

  const cfg = { ...DEFAULTS, ...opts };
  const orig = decodePng(buf);
  const img = { width: orig.width, height: orig.height, data: Uint8Array.from(orig.data) };

  // mm ↔ px：按放置尺寸与像素尺寸换算
  const widthMm = Number(opts.widthMm) || null;
  const heightMm = Number(opts.heightMm) || null;
  const mmPerPx = (widthMm && orig.width) ? widthMm / orig.width : null;
  const minLinePx = mmPerPx ? Math.max(1, Math.ceil(cfg.minLineMm / mmPerPx)) : null;
  const minAreaPx = minLinePx ? Math.max(2, Math.round(minLinePx * minLinePx * cfg.minAreaFactor)) : null;

  const before = {
    colors: countColors(orig.data),
    widthPx: orig.width,
    heightPx: orig.height,
    bytes: buf.length,
    // 原图的「细线」按同一口径统计。注意：原图若是连续色调（如照片/渐变），
    // 几乎没有「孤立细线」，这个数会很小——它衡量的是原图本身，不与规整后直接可比。
    thinPixels: minLinePx ? countThin({ width: orig.width, height: orig.height, data: Uint8Array.from(orig.data) }, minLinePx) : null,
    semiTransparent: (() => { let c = 0; for (let i = 3; i < orig.data.length; i += 4) if (orig.data[i] !== 0 && orig.data[i] !== 255) c += 1; return c; })()
  };

  const steps = [];

  // 1) alpha 二值化
  const aChanged = binarizeAlpha(img.data, cfg.alphaCutoff);
  steps.push({ step: 'alpha-binarize', cutoff: cfg.alphaCutoff, changedPixels: aChanged });

  // 2) 限色
  const palette = medianCut(img.data, cfg.maxColors);
  const qChanged = applyPalette(img.data, palette);
  steps.push({ step: 'quantize', maxColors: cfg.maxColors, paletteSize: palette.length, changedPixels: qChanged });

  // 3) 去细碎纹理
  let speckle = null;
  if (minAreaPx) {
    speckle = removeSpeckles(img, minAreaPx);
    steps.push({ step: 'despeckle', ...speckle });
  } else {
    steps.push({ step: 'despeckle', skipped: '缺少放置尺寸（widthMm），无法换算最小面积阈值' });
  }

  // 限色 + 去碎之后、加粗之前的细线数 —— 这才是加粗步骤的真实「前值」
  const thinBeforeThicken = minLinePx ? countThin(img, minLinePx) : null;

  // 4) 限最小线宽
  let thick = null;
  if (minLinePx) {
    thick = thickenThin(img, minLinePx);
    steps.push({ step: 'min-line-width', ...thick });
  } else {
    steps.push({ step: 'min-line-width', skipped: '缺少放置尺寸（widthMm），无法换算最小线宽像素数' });
  }

  const outBuf = encodePng(img);
  const after = {
    colors: countColors(img.data),
    widthPx: img.width,
    heightPx: img.height,
    bytes: outBuf.length,
    thinPixels: minLinePx ? countThin(img, minLinePx) : null,
    semiTransparent: (() => { let c = 0; for (let i = 3; i < img.data.length; i += 4) if (img.data[i] !== 0 && img.data[i] !== 255) c += 1; return c; })()
  };

  // 加粗步骤的前后对比（同一口径：都是「限色 + 去碎之后」的图）
  const thinCompare = (minLinePx && thinBeforeThicken !== null)
    ? {
      beforeThicken: thinBeforeThicken,
      afterThicken: after.thinPixels,
      reduced: thinBeforeThicken - after.thinPixels,
      reducedPct: thinBeforeThicken ? Number((((thinBeforeThicken - after.thinPixels) / thinBeforeThicken) * 100).toFixed(1)) : null
    }
    : null;

  // 残留细线：加粗只往「透明 / 本就是细线」的像素上涂，被实心区挡住时会留残余。
  // 不允许假装全部解决——残余比例如实报告，并提示人工确认。
  const totalOpaque = (() => { let c = 0; for (let i = 3; i < img.data.length; i += 4) if (img.data[i] !== 0) c += 1; return c; })();
  const thinResidualPct = (minLinePx && totalOpaque)
    ? Number(((after.thinPixels / totalOpaque) * 100).toFixed(3))
    : null;

  return {
    ok: true,
    file: srcFile,
    params: {
      maxColors: cfg.maxColors,
      minLineMm: cfg.minLineMm,
      alphaCutoff: cfg.alphaCutoff,
      minAreaFactor: cfg.minAreaFactor,
      widthMm,
      heightMm,
      mmPerPx: mmPerPx === null ? null : Number(mmPerPx.toFixed(6)),
      minLinePx,
      minAreaPx
    },
    origin: 'engineering',
    originNote: '官方规则表未规定彩色丝印图案的颜色数上限与最小线宽；以上阈值均为工程经验默认值，minLineMm 参考 SILK-01 字符粗细口径（0.15mm），不能当作官方图案要求。',
    palette: palette.map((p) => ({ r: p.r, g: p.g, b: p.b, hex: '#' + [p.r, p.g, p.b].map((v) => v.toString(16).padStart(2, '0')).join(''), pixels: p.n })),
    steps,
    before,
    after,
    thinCompare,
    thinResidual: {
      pixels: after.thinPixels,
      pctOfOpaque: thinResidualPct,
      note: thinResidualPct === null
        ? '缺少放置尺寸，未做细线判定'
        : (thinResidualPct > 1
          ? '残留细线超过不透明像素的 1%：加粗只涂透明/细线像素，被实心区域挡住时会留残余，需人工确认或调大 minLineMm 重跑'
          : '残留细线在 1% 以内（多为被实心区域夹住、无法加宽的边界），可接受')
    },
    output: { buffer: outBuf, image: img },
    compare: { image: sideBySide(orig, img) }
  };
}

module.exports = {
  DEFAULTS,
  decodePng,
  encodePng,
  countColors,
  binarizeAlpha,
  medianCut,
  applyPalette,
  removeSpeckles,
  thickenThin,
  countThin,
  resize,
  sideBySide,
  regularize
};
