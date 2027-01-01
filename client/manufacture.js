// 在嘉立创 EDA 客户端内执行（由 lib/client.js 通过 lceda-pro invoke 调起）。
// run 时会在本文件前注入：const __args = { outDir, caseName }
//
// 做的事（验收项 A8：制造文件 = Gerber + 钻孔 + BOM + 网表，且网表与原理图一致）：
//   1) 等工程就绪、轮询取原理图页与 PCB（工程树异步刷新，必须轮询，见 P-02）
//   2) 打开原理图页 → 等画布落稳（waitForAllDocsConsistent，仅原理图编辑器激活时可用）
//   3) 导出原理图 BOM（csv = UTF-16LE + 制表符）与原理图网表
//   4) 打开 PCB → 导出 PCB BOM、PCB 网表、**坐标文件（PickAndPlace）**
//   5) 用 sys_Tool.netlistComparison 比对原理图 ↔ PCB 网表
//   6) 全部落盘到 outDir（纯 ASCII 临时目录，见 P-03）
//
// 坐标文件为什么必须导出：官方下单指引要求「把 Gerber 压缩包、BOM 和坐标文件上传到立创下单页面」
// （见 raw/2026-12-25-教程-用AI调用CLI设计PCB.html）。此前只导了 Gerber + BOM + 网表，缺坐标文件。
//
// 三个实测坑（2026-12-31，详见 docs/踩坑记录.md）：
//   M-01 getNetlistFile 的 netlistType 必须传枚举 **value**（如 'JLCEDA'），传枚举名（'JLCEDA_PRO'）返回 undefined
//   M-02 netlistComparison 认的是**原理图文档 uuid**（图页的 parentSchematicUuid），传图页 uuid 报「未找到文档」
//   M-03 getBomFile 的 csv 是带 BOM 的 UTF-16LE 制表符文本，不能按后缀当逗号分隔读

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { outDir, caseName = 'wishboard' } = __args;

const result = { steps: [], warnings: [], files: {}, bom: {}, netlist: {}, pickAndPlace: null, comparison: null };

// ---------------------------------------------------------------- 1) 就绪 + 轮询取文档
let readyState = '';
for (let i = 0; i < 40; i += 1) {
  try { readyState = await eda.dmt_Project.getReadyState(); } catch (e) { readyState = 'error:' + String(e && e.message || e); }
  if (readyState === 'ready') break;
  await sleep(750);
}
if (readyState !== 'ready') throw new Error('工程未就绪，readyState=' + readyState);
result.readyState = readyState;

const poll = async (fn, label) => {
  let last = '__undefined__';
  for (let i = 0; i < 60; i += 1) {
    try {
      const v = await fn();
      if (Array.isArray(v) && v.length) return v;
      last = (v === undefined) ? '__undefined__' : JSON.stringify(v);
    } catch (e) { last = 'error:' + String(e && e.message || e); }
    await sleep(750);
  }
  throw new Error(`工程内没有${label}（最后一次读取=${last}）`);
};

const pages = await poll(() => eda.dmt_Schematic.getAllSchematicPagesInfo(), '原理图页');
const pcbs = await poll(() => eda.dmt_Pcb.getAllPcbsInfo(), ' PCB 文档');
const page = pages[0];
const pcb = pcbs[0];
const schematicUuid = page.parentSchematicUuid || null;   // M-02：对比接口认的是原理图文档 uuid
result.docs = { page: { uuid: page.uuid, name: page.name }, schematicUuid, pcb: { uuid: pcb.uuid, name: pcb.name } };
if (!schematicUuid) throw new Error('图页没有 parentSchematicUuid，无法做网表对比');

// ---------------------------------------------------------------- 落盘助手
async function save(file, outName) {
  if (!file) return null;
  const saved = await eda.sys_FileSystem.saveFileToFileSystem(outDir, file, outName);
  const exists = await eda.sys_FileSystem.existsPathInFileSystem(outDir + outName);
  return {
    outName,
    size: file.size,
    type: file.type || null,
    // P-08：saveFileToFileSystem 返回值不可靠，必须二次确认
    savedReturn: saved === undefined ? '__undefined__' : saved,
    exists: !!exists
  };
}

async function readText(file, encoding) {
  const buf = await file.arrayBuffer();
  return new TextDecoder(encoding).decode(new Uint8Array(buf));
}

// ---------------------------------------------------------------- 2) 原理图侧
await eda.dmt_EditorControl.openDocument(page.uuid);
await eda.dmt_EditorControl.waitForDocumentReady(page.uuid);
await sleep(1200);
result.steps.push('opened-schematic');

try {
  const c = await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 30000 });
  result.consistent = { ok: c ? c.ok : null, timeout: c ? c.timeout : null };
  if (c && c.ok === false) result.warnings.push('画布一致性屏障未通过（ok=false），网表可能是旧数据');
} catch (e) {
  result.consistent = { error: String(e && e.message || e) };
  result.warnings.push('waitForAllDocsConsistent 失败：' + String(e && e.message || e));
}

try {
  const f = await eda.sch_ManufactureData.getBomFile(caseName + '_BOM_sch', 'csv');
  if (f) {
    result.files.bomSch = await save(f, `${caseName}_BOM_sch.csv`);
    result.bom.sch = await readText(f, 'utf-16le');   // M-03
  } else {
    result.warnings.push('原理图 BOM 返回 undefined');
  }
} catch (e) { result.warnings.push('原理图 BOM 导出失败：' + String(e && e.message || e)); }

let schNetFile = null;
try {
  schNetFile = await eda.sch_ManufactureData.getNetlistFile(caseName + '_Netlist_sch', 'JLCEDA');  // M-01
  if (schNetFile) {
    result.files.netlistSch = await save(schNetFile, `${caseName}_Netlist_sch.enet`);
    result.netlist.sch = await readText(schNetFile, 'utf-8');
  } else {
    result.warnings.push('原理图网表返回 undefined（netlistType 必须传枚举 value）');
  }
} catch (e) { result.warnings.push('原理图网表导出失败：' + String(e && e.message || e)); }

// ---------------------------------------------------------------- 3) PCB 侧
await eda.dmt_EditorControl.openDocument(pcb.uuid);
await eda.dmt_EditorControl.waitForDocumentReady(pcb.uuid);
await sleep(1200);
result.steps.push('opened-pcb');

try {
  const f = await eda.pcb_ManufactureData.getBomFile(caseName + '_BOM_pcb', 'csv');
  if (f) {
    result.files.bomPcb = await save(f, `${caseName}_BOM_pcb.csv`);
    result.bom.pcb = await readText(f, 'utf-16le');
  } else {
    result.warnings.push('PCB BOM 返回 undefined');
  }
} catch (e) { result.warnings.push('PCB BOM 导出失败：' + String(e && e.message || e)); }

let pcbNetFile = null;
try {
  pcbNetFile = await eda.pcb_ManufactureData.getNetlistFile(caseName + '_Netlist_pcb', 'JLCEDA');
  if (pcbNetFile) {
    result.files.netlistPcb = await save(pcbNetFile, `${caseName}_Netlist_pcb.enet`);
    result.netlist.pcb = await readText(pcbNetFile, 'utf-8');
  } else {
    result.warnings.push('PCB 网表返回 undefined');
  }
} catch (e) { result.warnings.push('PCB 网表导出失败：' + String(e && e.message || e)); }

// ---------------------------------------------------------------- 3b) 坐标文件（PickAndPlace）
// 官方下单需要 Gerber + BOM + 坐标文件三件。签名为 (fileName, fileType, unit)。
// 单位取 mm：下单页与坐标文件默认按 mm 核对，mil 易出现小数位误差。
try {
  const f = await eda.pcb_ManufactureData.getPickAndPlaceFile(caseName + '_PickAndPlace', 'csv', 'mm');
  if (f) {
    result.files.pickAndPlace = await save(f, `${caseName}_PickAndPlace.csv`);
    result.pickAndPlace = await readText(f, 'utf-8');
  } else {
    result.warnings.push('坐标文件返回 undefined（可能工程内没有贴片器件）');
  }
} catch (e) { result.warnings.push('坐标文件导出失败：' + String(e && e.message || e)); }

// ---------------------------------------------------------------- 4) 网表一致性比对
try {
  const diff = await eda.sys_Tool.netlistComparison(schematicUuid, pcb.uuid);   // M-02
  result.comparison = {
    ok: Array.isArray(diff) && diff.length === 0,
    isArray: Array.isArray(diff),
    diffCount: Array.isArray(diff) ? diff.length : null,
    diffs: Array.isArray(diff) ? diff.slice(0, 50) : null,
    note: '空数组 = 原理图与 PCB 网表完全一致'
  };
} catch (e) {
  result.comparison = { ok: false, error: String(e && e.message || e) };
  result.warnings.push('网表对比失败：' + String(e && e.message || e));
}

// ---------------------------------------------------------------- 5) 落盘确认（P-08）
const failed = Object.entries(result.files).filter(([, v]) => v && !v.exists).map(([k]) => k);
if (failed.length) result.warnings.push('以下文件落盘后二次确认不存在：' + failed.join('、'));
result.steps.push('exported-manufacture');

return result;
