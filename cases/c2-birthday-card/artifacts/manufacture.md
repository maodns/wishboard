# 制造资料导出报告（A8）

- 生成时间：2026-12-31T15:18:49.735Z
- 结论：BOM / 网表齐全，且原理图与 PCB 网表一致
- 画布一致性屏障：通过

## 文件

| 文件 | 大小 | 落盘二次确认 |
|---|---|---|
| 原理图 BOM（c2-birthday-card_BOM_sch.csv） | 256 字节 | 已确认存在 |
| 原理图网表（c2-birthday-card_Netlist_sch.enet） | 4416 字节 | 已确认存在 |
| PCB BOM（c2-birthday-card_BOM_pcb.csv） | 260 字节 | 已确认存在 |
| PCB 网表（c2-birthday-card_Netlist_pcb.enet） | 3009 字节 | 已确认存在 |

## 网表一致性

- 原理图文档 uuid `a72400fa3fe14dd0` ↔ PCB `9156efd567bb9f65`
- 差异条数：**0**（0 = 完全一致）

## BOM 内容

### 原理图 BOM
```
No.	Quantity	Comment	Designator	Footprint	Value	Manufacturer Part	Manufacturer	Supplier Part	Supplier
1	2	RES	J1,J2	R0603
```

### PCB BOM
```
No.	Quantity	Comment	Designator	Footprint	Value	Manufacturer Part	Manufacturer	Supplier Part	Supplier
1	2	R0603	J1,J2	R0603
```

## 口径说明

- BOM csv 为带 BOM 的 UTF-16LE 制表符分隔文本（实测），不能按后缀当逗号分隔读。
- 网表类型必须传枚举 value（`JLCEDA`），传枚举名返回 undefined（实测）。
- 网表对比入参是**原理图文档 uuid**（图页的 `parentSchematicUuid`），传图页 uuid 会报「未找到文档」（实测）。
