// 探针 v3：定位网表对比能接受的入参。v2 实测：PCB 自比 OK（空数组），但原理图页 uuid 一律报「未找到文档」。
// 猜测：netlistComparison 只接受 PCB 文档 uuid（或需要另一种原理图文档 uuid）。
// 由 lib/client.js 通过 lceda-pro invoke 调起。

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { steps: [], warnings: [], probe: {} };

let readyState = '';
for (let i = 0; i < 40; i += 1) {
  try { readyState = await eda.dmt_Project.getReadyState(); } catch (e) { readyState = 'error:' + String(e && e.message || e); }
  if (readyState === 'ready') break;
  await sleep(750);
}
if (readyState !== 'ready') { out.probe.readyState = readyState; return out; }

// 工程树异步刷新，必须轮询（P-02）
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
  out.probe[label + 'Last'] = last;
  return null;
};

const pcbs = await poll(() => eda.dmt_Pcb.getAllPcbsInfo(), 'pcbs');
const pages = await poll(() => eda.dmt_Schematic.getAllSchematicPagesInfo(), 'pages');
out.probe.pcbCount = pcbs ? pcbs.length : null;
out.probe.pageCount = pages ? pages.length : null;
if (!pcbs || !pcbs.length) return out;

// 打开 PCB（对比接口可能要求文档已打开）
try {
  await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pcbs[0].uuid);
  await sleep(1000);
  out.steps.push('opened-pcb');
} catch (e) { out.warnings.push('打开 PCB 失败：' + String(e && e.message || e)); }

// 尝试取原理图的「父原理图 uuid」——图页的 parentSchematicUuid 可能是对比接口认的文档
let parentUuid = null;
try {
  const info = await eda.dmt_Schematic.getAllSchematicPagesInfo();
  if (info && info.length) {
    parentUuid = info[0].parentSchematicUuid || null;
    out.probe.pageFields = Object.fromEntries(Object.entries(info[0]).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v).slice(0, 120) : String(v).slice(0, 120)]));
  }
} catch (e) { out.probe.pageFieldsErr = String(e && e.message || e); }
out.probe.parentSchematicUuid = parentUuid;

// 逐一尝试各种 uuid 组合
const cands = [];
if (pages && pages.length) cands.push(['pageUuid_vs_pcb', pages[0].uuid, pcbs[0].uuid]);
if (parentUuid) cands.push(['parentSchem_vs_pcb', parentUuid, pcbs[0].uuid]);
cands.push(['pcb_self', pcbs[0].uuid, pcbs[0].uuid]);

// 用网表 File 对象对比（接口签名接受 File）
let schNetFile = null;
let pcbNetFile = null;
try {
  await eda.dmt_EditorControl.openDocument(pages[0].uuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pages[0].uuid);
  await sleep(1000);
  await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 30000 });
  schNetFile = await eda.sch_ManufactureData.getNetlistFile('cmp_sch', 'JLCEDA');
  out.probe.schNetFile = schNetFile ? { name: schNetFile.name, size: schNetFile.size } : '__undefined__';
} catch (e) { out.probe.schNetFileErr = String(e && e.message || e); }

try {
  await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
  await eda.dmt_EditorControl.waitForDocumentReady(pcbs[0].uuid);
  await sleep(1000);
  pcbNetFile = await eda.pcb_ManufactureData.getNetlistFile('cmp_pcb', 'JLCEDA');
  out.probe.pcbNetFile = pcbNetFile ? { name: pcbNetFile.name, size: pcbNetFile.size } : '__undefined__';
} catch (e) { out.probe.pcbNetFileErr = String(e && e.message || e); }

for (const [name, a, b] of cands) {
  try {
    const diff = await eda.sys_Tool.netlistComparison(a, b);
    out.probe['diff_' + name] = { isArray: Array.isArray(diff), length: Array.isArray(diff) ? diff.length : null, sample: Array.isArray(diff) ? JSON.stringify(diff.slice(0, 4)).slice(0, 800) : JSON.stringify(diff).slice(0, 400) };
  } catch (e) { out.probe['diff_' + name] = 'ERR ' + String(e && e.message || e); }
}

// File 对象对比
if (schNetFile && pcbNetFile) {
  try {
    const diff = await eda.sys_Tool.netlistComparison(schNetFile, pcbNetFile);
    out.probe.diff_files = { isArray: Array.isArray(diff), length: Array.isArray(diff) ? diff.length : null, sample: Array.isArray(diff) ? JSON.stringify(diff.slice(0, 6)).slice(0, 1200) : JSON.stringify(diff).slice(0, 400) };
  } catch (e) { out.probe.diff_files = 'ERR ' + String(e && e.message || e); }
}

// 自身 File 对比（对照：应为空）
if (pcbNetFile) {
  try {
    const diff = await eda.sys_Tool.netlistComparison(pcbNetFile, pcbNetFile);
    out.probe.diff_fileSelf = { isArray: Array.isArray(diff), length: Array.isArray(diff) ? diff.length : null };
  } catch (e) { out.probe.diff_fileSelf = 'ERR ' + String(e && e.message || e); }
}

return out;
