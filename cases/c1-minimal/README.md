# C1 最小闭环：一张图 → 彩色丝印 → 带彩色丝印制造文件的 Gerber

## 验证目标

A3（真实工程）/ A4（彩色丝印合规，制造文件已随包导出）/ A8（制造文件，部分）。

## 前置条件

- 嘉立创 EDA 专业版桌面客户端已安装并登录（实测 4.1.148）
- `lceda-pro` CLI 在 PATH 中，`lceda-pro doctor` 返回 `connected: true`
- Node.js ≥ 18（本案例零 npm 依赖）

## 一条命令复现

```powershell
node cases/c1-minimal/run.js
node cases/c1-minimal/verify.js
```

`run.js` 成功时退出码 0 并打印 JSON（会话、放置坐标、Gerber 大小、落盘结果）；
`verify.js` 只读校验压缩包，全部通过时退出码 0。

## 实际执行的 6 步

1. `lceda-pro open --path project/wishboard-c1.eprj3 --headless true` 打开无头会话。
2. `lceda-pro mode switch --session <id> --target offline` 会话级切离线
   （本地 `.eprj3` 在 ONLINE / HALF_OFFLINE 下不加载，原因见 `docs/踩坑记录.md` P-01；
   该切换只影响本次 CLI 会话，不影响用户自己打开的窗口）。
3. 客户端内：等 `dmt_Project.getReadyState()` 变为 `ready` → 轮询 `dmt_Pcb.getAllPcbsInfo()`
   → `dmt_EditorControl.openDocument(pcbUuid)` + `waitForDocumentReady(pcbUuid)`。
4. 读 `art/badge.png`（1,199,317 字节）转 data URI，用
   `pcb_PrimitiveObject.create(layer, x, y, dataURI, w, h, rotation, mirror, fileName, lock)`
   放到顶层丝印层（layer 3），按板框 bbox 居中，尺寸 2000×2000 mil。
5. `pcb_ManufactureData.getGerberFile(name, true)` 导出（第二参数 = 生成彩色丝印制造文件）。
6. `sys_FileSystem.saveFileToFileSystem` 落盘 + `pcb_Document.save()`；
   `run.js` 再把产物从暂存目录拷回 `out/`。

## 实测结果（2026-12-31，客户端 4.1.148）

| 项 | 实测值 |
| --- | --- |
| 板框 | 3150×3150 mil（80×80 mm，双层），bbox −5…3155 mil（含线宽） |
| 图片放置 | x=575, y=575 mil，2000×2000 mil，layer 3，primitiveId `d900c801f33fc78a` |
| Gerber 包 | `out/WishBoard_C1_Gerber.zip`，1,619,719 字节，15 个条目 |
| 彩色丝印文件 | `Fabrication_ColorfulTopSilkscreen.FCTS`（1,606,330 字节）、`Fabrication_ColorfulBottomSilkscreen.FCBS`、`Fabrication_ColorfulBoardOutlineMark.FCBM`、`Fabrication_ColorfulBoardOutlineLayer.FCBO` |
| verify.js | CS-04 / PCB-04 / GERBER 三项全部通过 |

导出参数为 API 默认值（单位 MM、数字格式 4:5），与编辑器「导出 PCB 制板文件」的一键导出一致。

## 已知限制

- `project/` 由声明式构建器按 `design.json` 生成，构建器本身不在本仓库内；
  `project/` 已随仓库提交，克隆后可直接复现，无需重新构建。
- 未验证编辑器「设置 - PCB - 通用 - 使用嘉立创彩色丝印工艺」开关是否必须开启
  （API 中检索 colorful / 彩色丝印 均 0 命中，见 P-07）。
- 未做真实下单；本板未加 V 割工艺边，若后续走 SMT 需补工艺边
  （规则见 `rules/工艺规则.json`）。
