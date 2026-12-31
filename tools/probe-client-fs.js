function summarize(v) {
  if (v === undefined) return '__undefined__';
  if (v === null) return null;
  if (Array.isArray(v)) return v.slice(0, 20).map(summarize);
  if (typeof v === 'object') {
    if (typeof v.size === 'number' && typeof v.name === 'string') {
      return { name: v.name, size: v.size, type: v.type };
    }
    const o = {};
    for (const k of Object.keys(v).slice(0, 20)) o[k] = summarize(v[k]);
    return o;
  }
  if (typeof v === 'string') return v.length > 200 ? v.slice(0, 200) + `...(len ${v.length})` : v;
  return v;
}

const out = {};
async function probe(label, fn) {
  try {
    out[label] = summarize(await fn());
  } catch (e) {
    out[label + 'Err'] = String(e && e.message || e);
  }
}

const P1 = 'E:/AI-WORKSPACE/嘉立创比赛/wishboard/cases/c1-minimal/art/badge.png';
const P2 = 'E:\\AI-WORKSPACE\\嘉立创比赛\\wishboard\\cases\\c1-minimal\\art\\badge.png';
const P3 = 'file:///E:/AI-WORKSPACE/嘉立创比赛/wishboard/cases/c1-minimal/art/badge.png';
const P4 = 'C:/Users/fatcat/AppData/Local/Temp/wishboard-badge.png';
const DIR1 = 'E:/AI-WORKSPACE/嘉立创比赛/wishboard/cases/c1-minimal/art/';
const DIR4 = 'C:/Users/fatcat/AppData/Local/Temp/';

await probe('read1_forward', () => eda.sys_FileSystem.readFileFromFileSystem(P1));
await probe('read2_backslash', () => eda.sys_FileSystem.readFileFromFileSystem(P2));
await probe('read3_fileuri', () => eda.sys_FileSystem.readFileFromFileSystem(P3));
await probe('read4_ascii', () => eda.sys_FileSystem.readFileFromFileSystem(P4));
await probe('exists1', () => eda.sys_FileSystem.existsPathInFileSystem(P1));
await probe('exists4', () => eda.sys_FileSystem.existsPathInFileSystem(P4));
await probe('list1', () => eda.sys_FileSystem.listFilesOfFileSystem(DIR1));
await probe('edaPath', () => eda.sys_FileSystem.getEdaPath());
await probe('documentsPath', () => eda.sys_FileSystem.getDocumentsPath());
await probe('projectsPaths', () => eda.sys_FileSystem.getProjectsPaths());

return out;
