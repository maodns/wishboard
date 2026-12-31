# 测试案例

每个案例是一份「许愿 → 板子」的输入与产物。输入是 `wish.md`（许愿原文 + 素材说明）和 `art/`（图案），产物都在 `artifacts/`。

| 案例 | 输入 | 测什么 | 产物（`artifacts/`） |
| --- | --- | --- | --- |
| [c1-minimal](c1-minimal/) | 人工撰写的 `spec.json` + 徽章图 | 最小闭环：80×80mm 板，1 张图案 + 1 个 0603 器件（2 焊盘） | Gerber（含 FCTS）、实测几何、DFM 报告、成本报告 |
| [c2-birthday-card](c2-birthday-card/) | `wish.md` + 徽章图（**模型生成规格**） | 50×70mm 生日小牌：1 张图 + 「生日快乐」文字 + 2 个 0603 器件（4 焊盘） | 同 C1 |
| [c3-violations](c3-violations/) | 故意埋雷的 `spec.json` | 工艺规则能不能拦下违规 | `dfm.spec.md`（2 条 blocker） |
| [c4-procurement](c4-procurement/) | `spec.json`（3 种器件状态） | 可采购性 / 成本内核 | `cost.json` |
| [c5-vague-wish](c5-vague-wish/) | `wish.md` 模糊许愿（模型生成规格） | 信息不足时是否显式追问 | `spec.json`（5 条 openQuestions） |

## 复现

```powershell
# 完整一条龙（C1，沿用已有 spec.json）
node bin/wish.js all --case cases/c1-minimal --reuse-spec

# 模型生成规格（需要 OpenRouter 免费档能跑）：spec → build → fabricate → verify → cost
node bin/wish.js spec --case cases/c2-birthday-card --model glm
node bin/wish.js build --case cases/c2-birthday-card
node bin/wish.js fabricate --case cases/c2-birthday-card
node bin/wish.js verify --case cases/c2-birthday-card
node bin/wish.js cost --case cases/c2-birthday-card

# 埋雷：期望退出码 1、报告列出 2 条 blocker
node bin/wish.js dfm --case cases/c3-violations

# 可采购性：期望 可采购 / 查无此编号 / 无法核实
node bin/wish.js cost --case cases/c4-procurement
```

`build` 每次在 `cases/<name>/out/project-<时间戳>/` 生成新工程（不入库），路径记在 `cases/<name>/artifacts/active-project.json`；`fabricate` 从该文件取工程路径。前端：`spec.md`（许愿原文）→ `dfm.spec.md`（规格级自检）→ `build.json` → `measure.json`（客户端实测几何）→ `dfm.artifact.md`（产物级校验）→ `cost.json`。
