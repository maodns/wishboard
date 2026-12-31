# 规格阶段工艺自检

- 结论：无 blocker，允许继续
- 通过 10 条 / 违规 0 条 / 需人工确认 13 条 / 不适用 19 条

## 需人工确认

- **SILK-02** blocker / manual：字符到焊盘间隙需在放置后按实测几何判定（见产物阶段）
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **OUT-01** blocker / manual：焊盘到板边距离需在放置后按实测几何判定（见产物阶段）
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **MSK-02** blocker / manual：白色油墨最小阻焊桥 0.13mm 需按封装焊盘间距核对（见产物阶段实测）
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **MSK-01** warning / manual：阻焊开窗与焊盘 1:1 需在编辑器内确认；本流程不改动阻焊层
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **PCB-03** warning / manual：板厚 1.6mm 的公差需按结构配合校核
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **PCB-04** blocker / manual：Gerber 格式需在导出后检查（见产物阶段）
  - 出处：PCB下单前技术员必看 https://www.jlc.com/portal/server_guide_112.html
- **CS-01** blocker / manual：「使用嘉立创彩色丝印工艺」开关未找到对应 API，无法程序确认；需在编辑器内人工确认
  - 出处：绘制彩色丝印 | 嘉立创EDA专业版用户指南 https://prodocs.lceda.cn/cn/pcb/other-draw-colorful-silkscreen/index.html
- **CS-03** blocker / manual：图片是否按「放置原图」处理，需在放置后按图元类型与文件名留证（见产物阶段）
  - 出处：绘制彩色丝印 | 嘉立创EDA专业版用户指南 https://prodocs.lceda.cn/cn/pcb/other-draw-colorful-silkscreen/index.html
- **CS-04** blocker / manual：导出时是否生成彩色丝印制造文件，需在导出后按压缩包内容留证（见产物阶段）
  - 出处：绘制彩色丝印 | 嘉立创EDA专业版用户指南 https://prodocs.lceda.cn/cn/pcb/other-draw-colorful-silkscreen/index.html
- **CS-05** blocker / manual：CAM 调整是否超过 0.2mm 只能在生产稿阶段确认；下单前需人工核对生产稿
  - 出处：绘制彩色丝印 | 嘉立创EDA专业版用户指南 https://prodocs.lceda.cn/cn/pcb/other-draw-colorful-silkscreen/index.html
- **CS-12** warning / manual：彩色丝印板无法指定位置加客编 / 二维码；需确认预期效果（无字符层时客编会落在阻焊开窗层）
  - 出处：绘制彩色丝印 | 嘉立创EDA专业版用户指南 https://prodocs.lceda.cn/cn/pcb/other-draw-colorful-silkscreen/index.html
- **OUT-05** warning / manual：锣边外形公差与精锣条件需按结构配合确认
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **DFM-02** warning / manual：若使用通孔焊盘，需确认按插件孔设计而非过孔
  - 出处：PCB下单前技术员必看 https://www.jlc.com/portal/server_guide_112.html

## 不适用

- **CS-06** blocker / na：未拼板，规则不适用；若后续加工艺边，拼板长度需 ≥70mm
  - 出处：绘制彩色丝印 | 嘉立创EDA专业版用户指南 https://prodocs.lceda.cn/cn/pcb/other-draw-colorful-silkscreen/index.html
- **CS-07** blocker / na：未拼板，规则不适用
  - 出处：PCB下单前技术员必看 https://www.jlc.com/portal/server_guide_112.html
- **CS-08** blocker / na：不需要 SMT，规则不适用
  - 出处：绘制彩色丝印 | 嘉立创EDA专业版用户指南 https://prodocs.lceda.cn/cn/pcb/other-draw-colorful-silkscreen/index.html
- **OUT-04** blocker / na：不需要 SMT，规则不适用
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **CS-09** blocker / na：未拼板，规则不适用
  - 出处：绘制彩色丝印 | 嘉立创EDA专业版用户指南 https://prodocs.lceda.cn/cn/pcb/other-draw-colorful-silkscreen/index.html
- **CS-10** blocker / na：未拼板，规则不适用
  - 出处：绘制彩色丝印 | 嘉立创EDA专业版用户指南 https://prodocs.lceda.cn/cn/pcb/other-draw-colorful-silkscreen/index.html
- **PCB-05** blocker / na：未拼板，规则不适用
  - 出处：PCB下单前技术员必看 https://www.jlc.com/portal/server_guide_112.html
- **MSK-03** warning / na：本流程不设计阻焊开窗，规则不适用
  - 出处：PCB下单前技术员必看 https://www.jlc.com/portal/server_guide_112.html
- **TRK-01** blocker / na：本规格不含走线 / 过孔 / 槽孔，规则不适用
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **TRK-02** blocker / na：本规格不含走线 / 过孔 / 槽孔，规则不适用
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **TRK-03** warning / na：本规格不含走线 / 过孔 / 槽孔，规则不适用
  - 出处：PCB下单前技术员必看 https://www.jlc.com/portal/server_guide_112.html
- **VIA-01** blocker / na：本规格不含走线 / 过孔 / 槽孔，规则不适用
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **VIA-02** blocker / na：本规格不含走线 / 过孔 / 槽孔，规则不适用
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **VIA-03** warning / na：本规格不含走线 / 过孔 / 槽孔，规则不适用
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **SLOT-01** blocker / na：本规格不含走线 / 过孔 / 槽孔，规则不适用
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **SLOT-02** blocker / na：本规格不含走线 / 过孔 / 槽孔，规则不适用
  - 出处：PCB下单前技术员必看 https://www.jlc.com/portal/server_guide_112.html
- **OUT-02** blocker / na：未使用 V 割，规则不适用
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **OUT-03** blocker / na：未使用 V 割，规则不适用
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **DFM-01** warning / na：本规格不含无铜孔，规则不适用
  - 出处：PCB下单前技术员必看 https://www.jlc.com/portal/server_guide_112.html

## 通过

- **CS-02** blocker / pass：已核对 1 张图片：均为 PNG/JPG 且 ≤2MB
  - 修改建议：换一张 ≤2MB 的 PNG/JPG，或先用图像工具压缩
  - 出处：绘制彩色丝印 | 嘉立创EDA专业版用户指南 https://prodocs.lceda.cn/cn/pcb/other-draw-colorful-silkscreen/index.html
- **CS-13** blocker / pass：板材 FR-4 / 层数合规 / 白色阻焊 / 沉金 / 彩色丝印字符工艺，全部匹配
  - 修改建议：把 board 的五个下单参数改成官方要求的取值
  - 出处：绘制彩色丝印 | 嘉立创EDA专业版用户指南 https://prodocs.lceda.cn/cn/pcb/other-draw-colorful-silkscreen/index.html
- **PCB-01** blocker / pass：板框 80×80mm，最小边 80mm（要求 ≥3mm）
  - 修改建议：把板框放大到最小边 ≥3mm
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **PCB-02** blocker / pass：板厚 1.6mm（要求 0.4–4.8mm）
  - 修改建议：把板厚改到 0.4–4.8mm 之间
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **CS-11** blocker / pass：本板为 2 层板，不存在单层板底层线路镜像问题
  - 修改建议：改成双层板（没有线路的层铺一层铜）
  - 出处：绘制彩色丝印 | 嘉立创EDA专业版用户指南 https://prodocs.lceda.cn/cn/pcb/other-draw-colorful-silkscreen/index.html
- **SILK-01** blocker / pass：已核对 0 条文字：字符高与线宽均达标
  - 修改建议：把字符高度调到 ≥1mm（含中文 ≥1.5mm）、线宽 ≥0.15mm
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **SILK-03** blocker / pass：底层文字均保持镜像（无底层文字则视为通过）
  - 修改建议：底层文字的 mirror 必须是 true
  - 出处：PCB下单前技术员必看 https://www.jlc.com/portal/server_guide_112.html
- **工程经验** blocker / pass（规则未覆盖）：已核对 1 张图案：均完全落在板框内且距板边 ≥1mm
  - 修改建议：缩小图案或把图案往板内平移，四周留 ≥1mm
- **工程经验** blocker / pass（规则未覆盖）：已核对 0 条文字：起点均在板框内（文字外接矩形以放置后实测为准）
  - 修改建议：把文字起点移回板框内
- **工程经验** blocker / pass（规则未覆盖）：已核对 1 个器件：中心均在板框内且互不贴近（焊盘外扩以放置后实测为准）
  - 修改建议：把器件移回板框内，或拉开器件间距
