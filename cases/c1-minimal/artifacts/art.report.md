# 图案规整报告（A2）

- 生成时间：2026-12-31T15:15:31.746Z
- 口径：**工程经验**。官方规则表未规定彩色丝印图案的颜色数上限与最小线宽；阈值参考 SILK-01 字符粗细口径（0.15mm），不能当作官方图案要求。
- 是否已写回 spec.json：否（只产出，未改规格）

## badge

- 输入：art/badge.png → 规整图：`artifacts/art/badge.reg.png`；前后对比：`artifacts/art/badge.compare.png`
- 参数：最多 8 色、最小线宽 0.15mm、alpha 阈值 128
- 换算：放置 50×50mm / 1024×1024px = 0.048828 mm/px → 最小线宽 4px、最小色块 16px²
- 颜色数：30399 → **8**（调色板：#07244d #1d2947 #95695e #ef5d1a #f5611c #f7f6f5 #fdfdfd #fefefd）
- 文件大小：1199317 → 134095 字节
- 细线（限色去碎后）：43954 → **2392** 像素（减少 94.6%）
- 残留细线：2392 像素（占不透明像素 0.23%）——残留细线在 1% 以内（多为被实心区域夹住、无法加宽的边界），可接受
- 步骤：
  - {"step":"alpha-binarize","cutoff":128,"changedPixels":0}
  - {"step":"quantize","maxColors":8,"paletteSize":8,"changedPixels":902707}
  - {"step":"despeckle","components":21598,"removed":19400,"removedPx":57042,"minAreaPx":16}
  - {"step":"min-line-width","thinPixels":43954,"painted":49674,"passes":3,"minLinePx":4}

