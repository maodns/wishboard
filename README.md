# 许愿板 WishBoard

> 一句话（或一张图）许愿 → 一块能真正下单、买得到零件、算得清成本的彩色丝印 PCB。

参赛项目 · 嘉立创「AI 驱动硬件开发工具生态热身赛」 · **AI Agent 赛道**
统一话题：#嘉立创EDA AI生态热身赛

## 这是什么

零基础的人很难做出一块自己的板子：不会画电路、不知道工艺和尺寸能不能造、不知道零件买不买得到、不知道要花多少钱。许愿板把这条链路补齐：

1. **许愿引擎**：一句中文许愿 → 结构化规格（`spec.json`）→ 真实工程（原理图 + PCB + 彩色丝印）→ 制造文件（Gerber + 彩色丝印 FCTS/FCBS）
2. **可采购性 / 成本内核**：下单前的最后一道关——工艺规则自检（违规必须报错并给出官方出处）、器件可采购性、整板成本估算

## 快速开始

需要：Node 18+、嘉立创 EDA 专业版（`lceda-pro` 在 PATH）、Python（构建器用）。

```powershell
# 1) 许愿 → 规格（调模型；--model 见 agent/models.json，已实测可用：glm / nvidia / particle / prime）
node bin/wish.js spec --case cases/c2-birthday-card --model glm

# 2) 图案规整（限色 / 去细碎纹理 / 限最小线宽，产出规整图 + 前后对比图）
node bin/wish.js art --case cases/c2-birthday-card

# 3) 规格级工艺自检（违规会列出规则编号 + 官方出处 + 修改建议）
node bin/wish.js dfm --case cases/c2-birthday-card

# 4) 规格 → 嘉立创 EDA 工程（调用 vendor/easyeda-eprj3-skill，固定 commit 594be6e）
node bin/wish.js build --case cases/c2-birthday-card

# 5) 在嘉立创 EDA 客户端里放置图案/文字、实测几何、导出带彩色丝印制造文件的 Gerber
node bin/wish.js fabricate --case cases/c2-birthday-card

# 6) 产物级校验（压缩包内容 + Gerber 格式 + 实测几何规则）
node bin/wish.js verify --case cases/c2-birthday-card

# 7) 制造资料：BOM + 网表导出，并比对原理图 ↔ PCB 网表一致性
node bin/wish.js manufacture --case cases/c2-birthday-card

# 8) 成本与可采购性报告
node bin/wish.js cost --case cases/c2-birthday-card

# 9) 打下单提交包（Gerber + BOM + 坐标文件 + 网表）并生成 CS-13 下单参数核对清单
#    ⚠️ 不会下单：真实下单需在立创下单页人工上传并付款
node bin/wish.js order --case cases/c2-birthday-card

# 或者一条龙（C1 为人工规格，可 --reuse-spec 跳过模型）
node bin/wish.js all --case cases/c1-minimal --reuse-spec
```

全流程实测（2026-12-31，C1）：`dfm → art → build → fabricate → verify → manufacture → cost` 七个阶段全部通过，耗时 55.6s。

> 关于临时目录：`lib/client.js` 会把输入图片暂存到临时目录再交给客户端读（原因见 P-03 / P-16）。它会**自动探测**候选目录（`os.tmpdir()` → Windows 真实用户临时目录），用客户端探针确认「能读图 + 能写文件」后才使用；都被重定向到读不到的沙箱目录时，可显式指定 `WISHBOARD_STAGE_DIR`（纯 ASCII 且客户端可读）。

多模型横评：`node bench/run-bench.js`（详见 [bench/README.md](bench/README.md)）。

## 现在能跑到什么程度（2026-12-31 实测）

| 能力 | 状态 | 证据 |
| --- | --- | --- |
| 一句话 → 结构化规格（含「信息不足就追问」） | ✅ | C5 模糊许愿 → 5 条 openQuestions + 默认假设；C2 → 2 条 |
| 图案规整（限色 / 去细碎纹理 / 限最小线宽） | ✅ | C1：30399 色 → 8 色；细线 43954 → 2392 像素（-94.6%）；删 19400 个细碎连通域；1,199,317 → 134,095 字节（C1 与 C2 用的是同一张 `badge.png`，数字相同，不算两张独立样本） |
| 规格 → 真实工程（原理图 + PCB + 板框） | ✅ | C1、C2：lint 100 / drc 100 / netcheck OK |
| 客户端内放置彩色丝印图案 + 文字（字高自动校准） | ✅ | C2：1 图 + 1 文字「生日快乐」+ 4 焊盘 |
| 导出含彩色丝印制造文件的 Gerber | ✅ | C1 1,619,894 B、C2 1,646,697 B，均含 FCTS/FCBS/FCBM/FCBO |
| BOM + 网表 + 坐标文件导出 + 原理图↔PCB 一致性比对 | ✅ | C1 与 C2 均 5 个文件全部落盘并二次确认；`netlistComparison` 差异 **0 条**；坐标文件为官方下单三件套之一 |
| 下单提交包 + CS-13 参数核对清单 | ✅ | C1、C2：`order` 打出 4 文件提交包（Gerber zip + BOM + 坐标文件 + 网表），CS-13 五项全匹配；**不会自动下单** |
| 一条命令全流程复现 | ✅ | C1 55.6s、C2 54.1s，`dfm → art → build → fabricate → verify → manufacture → cost` 七阶段全过，无需手工设环境变量 |
| 工艺规则自检（39 条，30 blocker / 9 warning，每条带官方出处） | ✅ | C3 埋雷被拦下 2 条 blocker；C1/C2 verify 各 10 条通过 |
| 可采购性（立创商城公开商品页） | ✅ | C4：C25804 可采购（库存 8,697,200，阶梯价 0.0014 USD），C9999999 查无此编号 |
| 成本报告 | ⚠️ 部分 | 器件 USD 阶梯价 + SMT 官方示例模型；PCB 报价缺数据源 → 留空不估算 |
| 多模型实测 | ✅ 4 家全通过 | 参测 10 家，**全部样例通过 4 家**：智谱 GLM、NVIDIA（2 个模型 4/4）、Particle AI、Prime Intellect，**全部使用免费档（`:free`）**；LiquidAI 1/2 部分通过（不计入）；DeepSeek / 通义千问 / MiniMax 因 402 余额不足、Google 429 限流、Recursive 超时未通过。官方 FAQ 07：不限模型厂商、不要求接入所有厂商，**成本更低的模型仍能取得良好效果是加分项** |

## 与现有工具的差异

图片转板类开源项目（gerbolyze、kicad-img2silk、kicad_art_generator、svg2mod、Nasti-PCB-Designer 等）解决「图案 → 丝印」这一步。许愿板解决的是「一个人的一句话 → 一块能下单的板子」，并把工艺约束、可采购性、成本校验做成闭环。

## 目录结构

```
bin/wish.js       单入口命令行（spec / art / dfm / build / fabricate / verify / manufacture / cost / order / all）
lib/              核心模块：llm / spec / dfm / artwork / client / cost / lcsc / zip / util
agent/            system-prompt.md、repair-prompt.md、models.json（11 个厂商键，含 7 个免费档）
client/           fabricate.js（放置/实测/导出 Gerber）、manufacture.js（BOM + 网表 + 坐标文件 + 一致性比对）
rules/            工艺规则常量表（39 条，规则编号 + 官方出处）
cases/            测试案例 C1–C5（含故意违规的埋雷样例）
bench/            多模型横向评测（samples / runs / results）
tools/            客户端实测探针（probe-manufacture3 / probe-stage-read / probe-order-url* 等，用于复现踩坑结论）
vendor/           官方工程构建器 easyeda-eprj3-skill（git submodule，固定 commit 594be6e）
docs/             立项书、目标验收表、踩坑记录（P-01~P-17）、演示视频脚本
out/              运行产物（不入库）
```

## 文档

- [立项书](docs/立项书.md)
- [目标验收表](docs/目标验收表.md)
- [踩坑记录](docs/踩坑记录.md)
- [演示视频脚本](docs/演示视频脚本.md)（主赛提交用；传播活动视频脚本在 `../plan/传播活动素材包.md`）
- [测试案例说明](cases/README.md)
- [多模型评测](bench/README.md)

## 已知限制

- 不做布线 / 供电设计：规格只放贴片焊盘与彩色丝印，引脚默认 NC；需要电气功能的许愿会被要求改方案或走人工。
- 「使用嘉立创彩色丝印工艺」开关没有可调 API（CS-01），需在编辑器内人工确认。
- PCB 报价缺官方数据源（缺 `data/jlc-pcb-quote.json` 与 `JLC_OPEN_API_TOKEN`），人民币合计一律留空。
- 立创商城数据来自公开商品页只读解析，字段缺失时留 null，不估算。
- 图案规整只支持 PNG；JPG / 其他格式一律报「需人工处理」并要求先转 PNG，不做假成功。
- 客户端文件接口**读写不对称**：`saveFileToFileSystem` 能写进被重定向的沙箱 TEMP，但 `readFileFromFileSystem` 在同一目录静默返回 `undefined`（`exists` 仍是 `true`，所以存在性检查证明不了可读）。已用候选根 + 客户端探针自动规避，详见 P-16。
- 图案规整的阈值（颜色数上限、最小线宽）是**工程经验默认值**——官方规则表没有这两条规则，报告里显式标注，不能当作官方要求。
- 加粗只涂「透明 / 本就是细线」的像素，被实心区域夹住的细线无法加宽；残留比例如实报告，超过不透明像素 1% 时提示人工确认。
- 真实打样闭环（A9）**程序侧已完成**（`order` 命令打提交包 + 核对清单），但**真实下单与实拍尚未完成**——需本人在立创下单页上传 `artifacts/<case>_order_bundle.zip` 并付款。官方 CLI 无 order 命令；`eda.pcb_ManufactureData.getPcbOrderUrl()` 需云端工程，本地 `.eprj3` + OFFLINE 下会永久挂起（实测，见 P-17）。
- 多模型实测受 OpenRouter 余额与限流限制：DeepSeek / 通义千问 / MiniMax 三家 402、Google 429、Recursive 超时未通过，LiquidAI 仅 1/2；报告如实记录，「通过」只认全部样例通过。

原则：**不能确认的事一律显式提示，不给「假成功」。**

## 许可证

MIT，见 [LICENSE](LICENSE)。第三方组件（`vendor/easyeda-eprj3-skill`，同为 MIT）已在 LICENSE 中声明。
嘉立创 EDA 专业版客户端与 `lceda-pro` CLI 为嘉立创官方软件，不随本仓库分发。
