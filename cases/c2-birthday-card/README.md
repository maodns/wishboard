# C2 · 生日小牌（模型生成规格）

- 输入：`wish.md` + `art/badge.png`；**规格由模型生成**（`--model glm` → `z-ai/glm-5.3:free`）
- 板：50×70mm，2 层 FR-4，白色阻焊，沉金，彩色丝印
- 内容：1 张 40×40mm 徽章图案（x=5 y=5）+ 1 条文字「生日快乐」（4mm 字高，深蓝，居中）+ 2 个 0603 焊盘当挂绳位（J1/J2）
- 模型还输出了 2 条待确认（挂绳孔用焊盘还是钻孔；文字颜色）与对应默认假设

## 复现

```powershell
node bin/wish.js spec --case cases/c2-birthday-card --model glm
node bin/wish.js build --case cases/c2-birthday-card
node bin/wish.js fabricate --case cases/c2-birthday-card
node bin/wish.js verify --case cases/c2-birthday-card
node bin/wish.js cost --case cases/c2-birthday-card
```

## 实测结果（2026-12-31）

| 阶段 | 结果 |
| --- | --- |
| spec | attempts 1、schemaErrors 0、blockers 0、manual 13 |
| build | lint 100 / drc 100 / netcheck OK |
| fabricate | Gerber 1,646,672 字节；1 图 / 1 文字 / 4 焊盘；warnings 空 |
| verify | ok；通过 10 条 / 0 blocker；字符到焊盘最小 16.196mm；焊盘到板边最小 2.97mm |
| cost | 器件没填 LCSC 编号 → 均如实报「无法核实」，不编价 |
