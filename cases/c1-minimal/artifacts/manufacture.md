# 制造资料导出报告（A8）

- 生成时间：2026-12-31T15:01:37.734Z
- 结论：BOM / 网表齐全，且原理图与 PCB 网表一致
- 画布一致性屏障：通过

## 文件

| 文件 | 大小 | 落盘二次确认 |
|---|---|---|
| 原理图 BOM（c1-minimal_BOM_sch.csv） | 250 字节 | 已确认存在 |
| 原理图网表（c1-minimal_Netlist_sch.enet） | 2759 字节 | 已确认存在 |
| PCB BOM（c1-minimal_BOM_pcb.csv） | 254 字节 | 已确认存在 |
| PCB 网表（c1-minimal_Netlist_pcb.enet） | 1929 字节 | 已确认存在 |

## 网表一致性

- 原理图文档 uuid `90a4c781949f1244` ↔ PCB `4ce0ba3da505bc0c`
- 差异条数：**0**（0 = 完全一致）

## BOM 内容

### 原理图 BOM
```
No.	Quantity	Comment	Designator	Footprint	Value	Manufacturer Part	Manufacturer	Supplier Part	Supplier
1	1	RES	R1	R0603
```

### PCB BOM
```
No.	Quantity	Comment	Designator	Footprint	Value	Manufacturer Part	Manufacturer	Supplier Part	Supplier
1	1	R0603	R1	R0603
```

## 口径说明

- BOM csv 为带 BOM 的 UTF-16LE 制表符分隔文本（实测），不能按后缀当逗号分隔读。
- 网表类型必须传枚举 value（`JLCEDA`），传枚举名返回 undefined（实测）。
- 网表对比入参是**原理图文档 uuid**（图页的 `parentSchematicUuid`），传图页 uuid 会报「未找到文档」（实测）。
