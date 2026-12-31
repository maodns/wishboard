// 探针：搞清二进制内嵌对象 / 文本图元的坐标锚点、包围盒字段形状、findPrimitives 的 type 取值
const out = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let readyState = '';
for (let i = 0; i < 40; i += 1) {
  try { readyState = await eda.dmt_Project.getReadyState(); } catch (e) { readyState = 'error:' + String(e && e.message || e); }
  if (readyState === 'ready') break;
  await sleep(750);
}
out.readyState = readyState;

let pcbs = [];
for (let i = 0; i < 60; i += 1) {
  try {
    const v = await eda.dmt_Pcb.getAllPcbsInfo();
    if (Array.isArray(v) && v.length) { pcbs = v; break; }
  } catch (e) { /* 继续 */ }
  await sleep(750);
}
if (!pcbs.length) throw new Error('工程内没有 PCB 文档，readyState=' + readyState);
out.pcb = { uuid: pcbs[0].uuid, name: pcbs[0].name };
await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(pcbs[0].uuid);
await sleep(1200);

const dataUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP4z8AARwzEcQCukw/x0F8jngAAAABJRU5ErkJggg==';

const obj = await eda.pcb_PrimitiveObject.create(3, 1000, 1000, dataUri, 400, 300, 0, false, 'probe.png', false);
const id = obj.getState_PrimitiveId();
out.state = {
  id,
  primitiveType: obj.getState_PrimitiveType(),
  topLeftX: obj.getState_TopLeftX(),
  topLeftY: obj.getState_TopLeftY(),
  width: obj.getState_Width(),
  height: obj.getState_Height()
};
out.bbox1 = await eda.pcb_Primitive.getPrimitivesBBox([id]);

const byLayer = await eda.pcb_Primitive.findPrimitives({ layers: [3], limit: 200 });
out.byLayer = (byLayer.items || []).map((it) => ({ id: it.primitiveId, type: it.type, layerId: it.layerId, bbox: it.bbox }));

const byType = await eda.pcb_Primitive.findPrimitives({ types: ['Object'], limit: 200 });
out.byType = (byType.items || []).map((it) => ({ id: it.primitiveId, type: it.type, layerId: it.layerId, bbox: it.bbox }));

await eda.pcb_PrimitiveObject.modify(id, { topLeftX: 2000, topLeftY: 2000 });
const refreshed = await eda.pcb_PrimitiveObject.get(id);
out.afterModify = {
  topLeftX: refreshed.getState_TopLeftX(),
  topLeftY: refreshed.getState_TopLeftY(),
  width: refreshed.getState_Width(),
  height: refreshed.getState_Height()
};
out.bbox2 = await eda.pcb_Primitive.getPrimitivesBBox([id]);

const t = await eda.pcb_PrimitiveString.create(3, 1000, 1000, 'AB', 'default', 60, 8, 1, 0, false, 0, false, false);
const tid = t.getState_PrimitiveId();
out.textState = {
  id: tid,
  primitiveType: t.getState_PrimitiveType(),
  x: t.getState_X(),
  y: t.getState_Y(),
  fontSize: t.getState_FontSize(),
  lineWidth: t.getState_LineWidth(),
  alignMode: t.getState_AlignMode()
};
out.textBbox = await eda.pcb_Primitive.getPrimitivesBBox([tid]);
const tByType = await eda.pcb_Primitive.findPrimitives({ types: ['String'], limit: 200 });
out.textByType = (tByType.items || []).map((it) => ({ id: it.primitiveId, type: it.type, layerId: it.layerId, bbox: it.bbox }));

const tCjk = await eda.pcb_PrimitiveString.create(3, 1500, 1500, '生日', 'default', 60, 8, 1, 0, false, 0, false, false);
const tCjkId = tCjk.getState_PrimitiveId();
out.textCjkBbox = await eda.pcb_Primitive.getPrimitivesBBox([tCjkId]);

await eda.pcb_PrimitiveObject.delete([id]);
await eda.pcb_PrimitiveString.delete([tid, tCjkId]);
out.deleted = true;

return out;
