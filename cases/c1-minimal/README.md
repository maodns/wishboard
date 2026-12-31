# C1 · 最小闭环（人工规格）

- 输入：`spec.json`（人工撰写）+ `wish.md` + `art/badge.png`（1024×1024）
- 板：80×80mm，2 层 FR-4，白色阻焊，沉金，彩色丝印
- 内容：1 张彩色丝印图案（50×50mm，居中 x=15 y=15）+ 1 个 0603 焊盘（R1，LCSC C25804，10k）

## 一条命令复现

```powershell
node bin/wish.js all --case cases/c1-minimal --reuse-spec
```

## 最近一次实测结果（2026-12-31）

| 阶段 | 结果 |
| --- | --- |
| build | lint 100 / drc 100 / netcheck OK；工程 `out/project-<时间戳>/c1-minimal.eprj3` |
| fabricate | Gerber 1,619,896 字节；1 张图 / 0 条文字 / 2 个焊盘；warnings 空 |
| verify | ok；通过 10 条 / 0 blocker / 0 需人工确认（FCTS、FCBS 在位；9 个 Gerber 层均为 RS-274-X；焊盘到板边最小 6.59mm；丝印未压焊盘） |
| cost | 器件 R1（C25804）可采购：库存 8,697,200、起订 100、阶梯价 0.0014 USD → 100 只 0.14 USD；PCB 报价缺数据源，留空 |
