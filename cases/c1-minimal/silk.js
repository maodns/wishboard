// 在嘉立创 EDA 客户端内执行（由 run.js 通过 lceda-pro invoke 调起）
// run.js 会在本文件前注入：const __args = { ... }
// 作用：打开 PCB 文档 -> 放置彩色丝印图片（二进制内嵌对象）-> 导出带彩色丝印制造文件的 Gerber -> 落盘 -> 保存工程
// 注意：图片不能 base64 内联进本文件（客户端 invoke 代码上限 1MB），改为在客户端内读取本地文件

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

const {
  imagePath,
  widthMil = 2000,
  heightMil = 2000,
  layer = 3,
  fileName = 'badge.png',
  outDir,
  outName = 'WishBoard_Gerber.zip',
  gerberName = 'WishBoard_Gerber'
} = __args;

const result = { steps: [] };

// 0) 等工程就绪，并打开 PCB 文档（画布 API 的前置条件）
let readyState = '';
for (let i = 0; i < 40; i += 1) {
  try { readyState = await eda.dmt_Project.getReadyState(); } catch (e) { readyState = 'error:' + String(e && e.message || e); }
  if (readyState === 'ready') break;
  await new Promise((r) => setTimeout(r, 750));
}
if (readyState !== 'ready') throw new Error('工程未就绪，readyState=' + readyState);
result.readyState = readyState;

const pcbs = await (async () => {
  // 工程树异步刷新：切模式后需要等一会儿才能读到 PCB 列表
  let last = '__undefined__';
  for (let i = 0; i < 60; i += 1) {
    try {
      const v = await eda.dmt_Pcb.getAllPcbsInfo();
      if (Array.isArray(v) && v.length) return v;
      last = (v === undefined) ? '__undefined__' : JSON.stringify(v);
    } catch (e) {
      last = 'error:' + String(e && e.message || e);
    }
    await new Promise((r) => setTimeout(r, 750));
  }
  throw new Error(`工程内没有 PCB 文档（readyState=${readyState}，最后一次读取=${last}）`);
})();
if (!Array.isArray(pcbs) || !pcbs.length) throw new Error('工程内没有 PCB 文档');
const pcbUuid = pcbs[0].uuid;
result.pcb = { uuid: pcbUuid, name: pcbs[0].name };

await eda.dmt_EditorControl.openDocument(pcbUuid);
await eda.dmt_EditorControl.waitForDocumentReady(pcbUuid);
await new Promise((r) => setTimeout(r, 1200));
result.steps.push('opened-pcb');

// 1) 读图片（彩色丝印导入限制 2MB，规则 CS-02）
if (!imagePath) throw new Error('缺少 imagePath 参数');
const imageFile = await eda.sys_FileSystem.readFileFromFileSystem(imagePath);
if (!imageFile) throw new Error('读取图片失败：' + imagePath);
const imageBytes = imageFile.size;
if (imageBytes > 2 * 1024 * 1024) {
  throw new Error(`图片 ${imageBytes} 字节，超过彩色丝印导入限制 2MB（规则 CS-02）`);
}
const imageDataUri = await fileToDataUri(imageFile);
result.image = { path: imagePath, bytes: imageBytes };
result.steps.push('read-image');

// 2) 读板框（BOARD_OUTLINE = 11），图片按真实板框居中
const found = await eda.pcb_Primitive.findPrimitives({ layers: [11], limit: 200 });
const ids = (found.items || []).map((it) => it.primitiveId);
if (!ids.length) throw new Error('未找到板框图元（layer 11）');
const bbox = await eda.pcb_Primitive.getPrimitivesBBox(ids);
result.outline = { primitives: ids.length, bboxMil: bbox };

const cx = (bbox.minX + bbox.maxX) / 2;
const cy = (bbox.minY + bbox.maxY) / 2;
const x = cx - widthMil / 2;
const y = cy - heightMil / 2;

// 3) 彩色丝印图片必须用二进制内嵌对象图元创建（普通图像图元不支持彩色丝印）
const obj = await eda.pcb_PrimitiveObject.create(
  layer, x, y, imageDataUri, widthMil, heightMil, 0, false, fileName, false
);
if (!obj) throw new Error('pcb_PrimitiveObject.create 返回空');
result.placed = {
  x, y, widthMil, heightMil,
  layer: obj.getState_Layer(),
  primitiveId: obj.getState_PrimitiveId(),
  fileName: obj.getState_FileName()
};
result.steps.push('placed-image');

// 4) 导出 Gerber，勾选生成彩色丝印制造文件（嘉立创专用）
const gerber = await eda.pcb_ManufactureData.getGerberFile(gerberName, true);
if (!gerber) throw new Error('getGerberFile 返回空');
result.gerber = { name: gerber.name, size: gerber.size };
result.steps.push('exported-gerber');

// 5) 写入本地文件系统（返回值不可靠，用 existsPathInFileSystem 二次确认）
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

// 6) 保存工程
try {
  await eda.pcb_Document.save();
  result.documentSaved = true;
} catch (e) {
  result.documentSaved = false;
  result.documentSaveErr = String(e && e.message || e);
}

return result;
