# C5 · 信息不足（模型生成规格）

- 输入：`wish.md`：「帮我做个能亮的东西，越便宜越好，最好能挂钥匙上。」（不给尺寸、颜色、供电、文字）
- 期望：不瞎编，把缺的信息列出来并给出「不回答时的默认假设」

## 复现

```powershell
node bin/wish.js spec --case cases/c5-vague-wish --model glm
```

## 实测结果（2026-12-31，`z-ai/glm-5.3:free`）

- attempts 1、schemaErrors 0、blockers 0、openQuestions 5
  1. 「能亮」是否要点亮 / 要不要电池
  2. 要不要开挂孔
  3. 板面写什么字
  4. 板子多大
  5. 要不要指定颜色或图案
- 默认假设：20×30mm、白底、顶部两焊盘挂绳、中间 LED0603 焊盘位、占位文字「许愿板」、不布线不放电池
