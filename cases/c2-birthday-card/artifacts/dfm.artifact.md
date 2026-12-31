# 产物阶段工艺校验

- 结论：无 blocker，允许继续
- 通过 10 条 / 违规 0 条 / 需人工确认 0 条 / 不适用 8 条

## 不适用

- **TRK-01** blocker / na：实测没有走线，规则不适用
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **TRK-02** blocker / na：实测没有走线，规则不适用
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **TRK-03** warning / na：实测没有走线，规则不适用
  - 出处：PCB下单前技术员必看 https://www.jlc.com/portal/server_guide_112.html
- **VIA-01** blocker / na：实测没有过孔，规则不适用
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **VIA-02** blocker / na：实测没有过孔，规则不适用
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **VIA-03** warning / na：实测没有过孔，规则不适用
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **SLOT-01** blocker / na：实测没有槽孔，规则不适用
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **SLOT-02** blocker / na：实测没有槽孔，规则不适用
  - 出处：PCB下单前技术员必看 https://www.jlc.com/portal/server_guide_112.html

## 通过

- **CS-04** blocker / pass：压缩包内含彩色丝印制造文件：FCTS / FCBS
  - 出处：绘制彩色丝印 | 嘉立创EDA专业版用户指南 https://prodocs.lceda.cn/cn/pcb/other-draw-colorful-silkscreen/index.html
- **PCB-04** blocker / pass：已检查 9 个 Gerber 层文件：均为 RS-274-X，无 X2 属性
  - 出处：PCB下单前技术员必看 https://www.jlc.com/portal/server_guide_112.html
- **CS-03** blocker / pass：已放置 1 个二进制内嵌对象（create 返回类型 Object / findPrimitives 类型 Image + 原始文件名），等价于「放置原图」
  - 出处：绘制彩色丝印 | 嘉立创EDA专业版用户指南 https://prodocs.lceda.cn/cn/pcb/other-draw-colorful-silkscreen/index.html
- **SILK-01** blocker / pass：实测 1 条文字：字高与线宽均达标
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **SILK-02** blocker / pass：实测字符到焊盘最小间隙 16.196mm（要求 ≥0.15mm）
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **OUT-01** blocker / pass：实测焊盘到板边最小 2.97mm（要求 ≥0.2mm）
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **MSK-02** blocker / pass：实测焊盘最小间距 0.687mm（白色油墨要求 ≥0.13mm）
  - 出处：嘉立创PCB工艺加工能力范围说明 https://member.jlc.com/portal/vtechnology.html
- **工程经验** blocker / pass（规则未覆盖）：实测 1 张图案：均未压到同侧焊盘
- **工程经验** blocker / pass（规则未覆盖）：实测 1 张图案：均完全在板框内且距板边 ≥1mm
- **工程经验** blocker / pass（规则未覆盖）：实测 1 条文字：均在板框内
