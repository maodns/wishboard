// 在嘉立创 EDA 客户端内执行（由 lib/client.js 通过 lceda-pro invoke 调起）。
// run 时会在本文件前注入：const __args = { ... }
//
// 做的事：
//   1) 等工程就绪、打开 PCB 文档
//   2) 清掉上一次运行留下的图案 / 文字（保证可重复运行）
//   3) 放置彩色丝印图片（必须用二进制内嵌对象图元）
//   4) 放置文字，并按**实测包围盒**校准字号与位置（不信任字体度量）
//   5) 采集实测几何：板框、图案、文字、焊盘
//   6) 导出带彩色丝印制造文件的 Gerber 并落盘、保存工程
//
// 坐标单位一律 mil（PCB API 单位），左上角为原点、y 向下。

async function fileToDataUri(file) {
  if (typeof FileReader !== 'undefined') {
    return await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(new Error('FileReader 读取失败'));
      fr.readAsDataURL(file);
    });
  }
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  const b64 = (typeof btoa === 'function') ? btoa(bin) : Buffer.from(bytes).toString('base64');
  return 'data:' + (file.type || 'image/png') + ';base64,' + b64;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function bboxOf(ids) {
  if (!ids || !ids.length) return null;
  return await eda.pcb_Primitive.getPrimitivesBBox(ids);
}

const {
  art = [],
  texts = [],
  outDir,
  outName = 'WishBoard_Gerber.zip',
  gerberName = 'WishBoard_Gerber',
  colorSilkscreen = true,
  cleanup = { objects: [], strings: [] }
} = __args;

const result = { steps: [], warnings: [] };

// ---------------------------------------------------------------- 1) 就绪 + 打开文档
let readyState = '';
for (let i = 0; i < 40; i += 1) {
  try { readyState = await eda.dmt_Project.getReadyState(); } catch (e) { readyState = 'error:' + String(e && e.message || e); }
  if (readyState === 'ready') break;
  await sleep(750);
}
if (readyState !== 'ready') throw new Error('工程未就绪，readyState=' + readyState);
result.readyState = readyState;

const pcbs = await (async () => {
  let last = '__undefined__';
  for (let i = 0; i < 60; i += 1) {
    try {
      const v = await eda.dmt_Pcb.getAllPcbsInfo();
      if (Array.isArray(v) && v.length) return v;
      last = (v === undefined) ? '__undefined__' : JSON.stringify(v);
    } catch (e) {
      last = 'error:' + String(e && e.message || e);
    }
    await sleep(750);
  }
  throw new Error(`工程内没有 PCB 文档（readyState=${readyState}，最后一次读取=${last}）`);
})();
const pcbUuid = pcbs[0].uuid;
result.pcb = { uuid: pcbUuid, name: pcbs[0].name };

await eda.dmt_EditorControl.openDocument(pcbUuid);
await eda.dmt_EditorControl.waitForDocumentReady(pcbUuid);
await sleep(1200);
result.steps.push('opened-pcb');

// ---------------------------------------------------------------- 2) 清理上次残留
if (cleanup.objects && cleanup.objects.length) {
  try { await eda.pcb_PrimitiveObject.delete(cleanup.objects); result.steps.push('cleaned-objects'); } catch (e) { result.warnings.push('清理对象失败：' + String(e && e.message || e)); }
}
if (cleanup.strings && cleanup.strings.length) {
  try { await eda.pcb_PrimitiveString.delete(cleanup.strings); result.steps.push('cleaned-strings'); } catch (e) { result.warnings.push('清理文字失败：' + String(e && e.message || e)); }
}

// ---------------------------------------------------------------- 3) 板框
const outlineFound = await eda.pcb_Primitive.findPrimitives({ layers: [11], limit: 200 });
const outlineIds = (outlineFound.items || []).map((it) => it.primitiveId);
if (!outlineIds.length) throw new Error('未找到板框图元（layer 11）');
const board = await bboxOf(outlineIds);
result.board = board;
result.steps.push('read-outline');

// ---------------------------------------------------------------- 4) 放置彩色丝印图片
// 实测（tools/probe-geometry.js）：create 的 (x, y) 是锚点，画布 y 向下，
// 对象实际占据 y ∈ [y - height, y]，也就是锚点在**下边缘**。
// 因此先按「目标左上角 + 高度」给锚点，再用实测包围盒做差值校正，不依赖锚点语义。
result.art = [];
for (const a of art) {
  if (!a.path) throw new Error(`图案 ${a.id} 缺少 path`);
  const file = await eda.sys_FileSystem.readFileFromFileSystem(a.path);
  if (!file) throw new Error('读取图片失败：' + a.path);
  if (file.size > 2 * 1024 * 1024) {
    throw new Error(`图片 ${a.id} ${file.size} 字节，超过彩色丝印导入限制 2MB（规则 CS-02）`);
  }
  const dataUri = await fileToDataUri(file);

  const obj = await eda.pcb_PrimitiveObject.create(
    a.layerId, a.xMil, a.yMil + a.heightMil, dataUri, a.widthMil, a.heightMil, 0, false, a.fileName, false
  );
  if (!obj) throw new Error(`图案 ${a.id} 创建失败`);
  const primitiveId = obj.getState_PrimitiveId();
  const primitiveType = obj.getState_PrimitiveType();

  // 实测包围盒 → 差值校正到目标左上角
  let bb = await bboxOf([primitiveId]);
  const dx = a.xMil - bb.minX;
  const dy = a.yMil - bb.minY;
  if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
    const cur = await eda.pcb_PrimitiveObject.get(primitiveId);
    await eda.pcb_PrimitiveObject.modify(primitiveId, {
      topLeftX: cur.getState_TopLeftX() + dx,
      topLeftY: cur.getState_TopLeftY() + dy
    });
    bb = await bboxOf([primitiveId]);
  }

  result.art.push({
    id: a.id,
    primitiveId,
    primitiveType,
    layerId: a.layerId,
    fileName: a.fileName,
    bytes: file.size,
    requested: { xMil: a.xMil, yMil: a.yMil, widthMil: a.widthMil, heightMil: a.heightMil },
    bbox: bb
  });
}
result.steps.push('placed-art');

// ---------------------------------------------------------------- 5) 放置文字（实测校准）
// 实测：alignMode=LEFT_TOP 时锚点同样在下边缘，字高（mil）≈ fontSize。
result.texts = [];
for (const t of texts) {
  const targetH = t.heightMil;
  let fontSize = t.fontSizeMil;
  let lineWidth = t.lineWidthMil;
  let primitiveId = null;
  let primitiveType = null;
  let bb = null;

  const obj = await eda.pcb_PrimitiveString.create(
    t.layerId, t.xMil, t.yMil + t.heightMil, t.content, 'default', fontSize, lineWidth, 1, 0, false, 0, !!t.mirror, false
  );
  if (!obj) throw new Error(`文字 ${t.id} 创建失败`);
  primitiveId = obj.getState_PrimitiveId();
  primitiveType = obj.getState_PrimitiveType();
  bb = await bboxOf([primitiveId]);

  // 5a) 字号校准：实测字高与目标差超过 8% 就按比例修正，最多 3 轮
  for (let i = 0; i < 3; i += 1) {
    const h = bb.maxY - bb.minY;
    if (!h || Math.abs(h - targetH) / targetH <= 0.08) break;
    const k = targetH / h;
    fontSize = Math.max(4, Math.round(fontSize * k * 100) / 100);
    lineWidth = Math.max(2, Math.round(lineWidth * k * 100) / 100);
    await eda.pcb_PrimitiveString.modify(primitiveId, { fontSize, lineWidth });
    bb = await bboxOf([primitiveId]);
    if (i === 2) result.warnings.push(`文字 ${t.id} 字号校准未收敛，最终实测字高 ${(bb.maxY - bb.minY).toFixed(1)} mil`);
  }

  // 5b) 位置校正：把实测包围盒左上角对齐到目标坐标
  {
    const dx = t.xMil - bb.minX;
    const dy = t.yMil - bb.minY;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
      const cur = await eda.pcb_PrimitiveString.get(primitiveId);
      await eda.pcb_PrimitiveString.modify(primitiveId, {
        x: cur.getState_X() + dx,
        y: cur.getState_Y() + dy
      });
      bb = await bboxOf([primitiveId]);
    }
  }

  result.texts.push({
    id: t.id,
    primitiveId,
    primitiveType,
    text: t.content,
    layerId: t.layerId,
    mirror: !!t.mirror,
    fontSize,
    lineWidth,
    requested: { xMil: t.xMil, yMil: t.yMil, heightMil: t.heightMil },
    bbox: bb
  });
}
result.steps.push('placed-texts');

// ---------------------------------------------------------------- 6) 采集实测几何
const items = [];
{
  let cursor;
  for (let page = 0; page < 10; page += 1) {
    const opts = {
      // 实测：二进制内嵌对象在 findPrimitives 里的 type 是 "Image"（create 返回的 getState_PrimitiveType 才是 "Object"）
      types: ['Image', 'Object', 'String', 'Pad', 'ComponentPad', 'Via', 'Line', 'Polyline', 'Component', 'Pour'],
      limit: 1000
    };
    if (cursor) opts.cursor = cursor;
    const res = await eda.pcb_Primitive.findPrimitives(opts);
    (res.items || []).forEach((it) => items.push(it));
    cursor = res.nextCursor;
    if (!cursor) break;
  }
}
const byId = new Map(items.map((it) => [it.primitiveId, it]));

// findPrimitives 的 item 通常自带 bbox（字段是 left/right/top/bottom，且 top > bottom）；
// 缺失时逐个补测（getPrimitivesBBox 传多个 ID 只返回并集，字段是 minX/minY/maxX/maxY）。
async function rectOfItem(it) {
  if (it.bbox) return it.bbox;
  try {
    return await bboxOf([it.primitiveId]);
  } catch (e) {
    return null;
  }
}

result.art.forEach((a) => {
  const it = byId.get(a.primitiveId);
  a.findType = it ? it.type : null;
  a.layerId = it ? it.layerId : a.layerId;
});
result.texts.forEach((t) => {
  const it = byId.get(t.primitiveId);
  t.findType = it ? it.type : null;
  t.layerId = it ? it.layerId : t.layerId;
});

result.pads = [];
for (const it of items) {
  if (it.type !== 'Pad' && it.type !== 'ComponentPad') continue;
  const bb = await rectOfItem(it);
  if (!bb) continue;
  result.pads.push({ primitiveId: it.primitiveId, type: it.type, layerId: it.layerId, bbox: bb });
}

result.counts = {
  components: items.filter((it) => it.type === 'Component').length,
  vias: items.filter((it) => it.type === 'Via').length,
  tracks: items.filter((it) => (it.type === 'Line' || it.type === 'Polyline') && [1, 2].includes(it.layerId)).length,
  pours: items.filter((it) => it.type === 'Pour').length,
  totalPrimitives: items.length
};
result.steps.push('measured');

// ---------------------------------------------------------------- 7) 导出 + 落盘 + 保存
const gerber = await eda.pcb_ManufactureData.getGerberFile(gerberName, !!colorSilkscreen);
if (!gerber) throw new Error('getGerberFile 返回空');
result.gerber = { name: gerber.name, size: gerber.size };
result.steps.push('exported-gerber');

const saved = await eda.sys_FileSystem.saveFileToFileSystem(outDir, gerber, outName);
const savedExists = await eda.sys_FileSystem.existsPathInFileSystem(outDir + outName);
result.saved = {
  returned: saved === undefined ? '__undefined__' : saved,
  exists: savedExists,
  outDir,
  outName
};
if (!savedExists) throw new Error('Gerber 落盘失败：' + outDir + outName);
result.steps.push('saved-file');

try {
  await eda.pcb_Document.save();
  result.documentSaved = true;
} catch (e) {
  result.documentSaved = false;
  result.documentSaveErr = String(e && e.message || e);
}
result.steps.push('saved-document');

return result;
