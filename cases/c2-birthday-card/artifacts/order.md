# 下单提交包与核对清单（A9）

- 生成时间：2027-01-01T01:09:15.821Z
- 提交包：`c2-birthday-card_order_bundle.zip`（1647657 字节）
- 数量：5 片｜使用免费打样券：是

> ⚠️ 本命令**不会下单**。真实下单需在立创下单页人工上传 Gerber / BOM / 坐标文件并付款。

## 提交物（官方下单要求：Gerber 压缩包 + BOM + 坐标文件）

| 文件 | 大小 |
|---|---|
| Gerber 压缩包（含彩色丝印制造文件）（`c2-birthday-card_Gerber.zip`） | 1646697 字节 |
| PCB BOM（`c2-birthday-card_BOM_pcb.csv`） | 260 字节 |
| 坐标文件（PickAndPlace）（`c2-birthday-card_PickAndPlace.csv`） | 668 字节 |
| PCB 网表（`c2-birthday-card_Netlist_pcb.enet`） | 3009 字节 |

## 下单参数核对（CS-13，必须全部匹配彩色丝印工艺）

| 项 | 官方要求 | 当前规格 | 结论 |
|---|---|---|---|
| 板材 | FR-4 | FR-4 | ✅ 匹配 |
| 层数 | 2 或 4 | 2 | ✅ 匹配 |
| 阻焊颜色 | 白色 | white | ✅ 匹配 |
| 焊盘喷镀 | 沉金 | 沉金 | ✅ 匹配 |
| 字符工艺 | 嘉立创EDA彩色丝印 | 嘉立创EDA彩色丝印 | ✅ 匹配 |

## 需人工确认（程序无法判定，下单前逐项确认）

- [ ] **CS-01**：在 EDA 编辑器内确认「使用嘉立创彩色丝印工艺」开关已开启（无 API 可查）
- [ ] **CS-05**：下单页生成生产稿后，确认 CAM 调整未超过 0.2mm（只能在生产稿阶段确认）
- [ ] **CS-09**：若使用工艺边，按嘉立创工艺边执行标准核对（program 无法判定）
- [ ] **—**：确认 Gerber 压缩包内的彩色丝印文件（FCTS/FCBS/FCBM/FCBO）在下单页被识别为彩色丝印
- [ ] **—**：付款前确认贴片器件有货（官方下单指引要求）

## 口径说明

- 官方下单指引要求上传 Gerber 压缩包、BOM 和坐标文件，付款前确认贴片器件有货。
- 官方 CLI 无 order 命令；`eda.pcb_ManufactureData.getPcbOrderUrl()` 需云端工程，本地 `.eprj3` + OFFLINE 下会永久挂起（实测，见踩坑记录 P-17）。
