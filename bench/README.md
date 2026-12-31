# 多模型横向评测（bench）

目的：证明「同一作品版本 + 同一组测试样例」换厂商只换配置，不换代码、不换提示词、不换规则。

## 怎么做

```powershell
node bench/run-bench.js                       # 全部厂商 × 全部样例
node bench/run-bench.js --vendor glm          # 只跑一家
node bench/run-bench.js --case c2-birthday-card
```

- 样例：`bench/samples/<case>/`（只有输入：`wish.md` + `art/`）
- 每次评测复制到 `bench/runs/<vendor>/<case>/`，跑 `node bin/wish.js spec --case <runDir> --model <vendor>`
- 结果：`bench/results/<vendor>-<case>.json` 与 `bench/results/SUMMARY.md`
- 厂商配置：`agent/models.json`（`baseUrl / model / apiKeyEnv`）；同一套代码 `lib/llm.js`（OpenAI 兼容 Chat Completions）

## 当前可用性（2026-12-31 实测）

| 厂商键 | OpenRouter 模型 | 本机实测 | 说明 |
| --- | --- | --- | --- |
| `glm` | `z-ai/glm-5.3:free` | ✅ 可用 | 免费档；有速率限制（429），已做 Retry-After 退避重试 |
| `deepseek` | `deepseek/deepseek-v3.2` | ❌ HTTP 402 | OpenRouter 账户未充值；可用 `DEEPSEEK_API_KEY` 直连 |
| `qwen` | `qwen/qwen3.7-plus` | ❌ HTTP 402 | 同上；可用 `DASHSCOPE_API_KEY` 直连调用 |
| `minimax` | `minimax/minimax-m2.5` | ❌ HTTP 402 | 同上；本机 `MINIMAX_API_KEY` 直连返回 `1008 insufficient balance` |

> 要补齐其余三家：在 OpenRouter 充少量余额（或配置各家的直连密钥环境变量），然后重跑 `node bench/run-bench.js` 即可，代码与提示词不用改。

## 已跑出的结果（智谱 GLM）

| 样例 | 结果 | 耗时 | 自修复轮数 | schema 错 | blocker | openQuestions |
| --- | --- | --- | --- | --- | --- | --- |
| c2-birthday-card | 通过 | 82.4s | 1（首轮即成功） | 0 | 0 | 3 |
| c5-vague-wish | 通过 | 144.5s | 1（首轮即成功） | 0 | 0 | 5 |

## 实测得到的工程结论（已写回代码）

1. **推理型模型 max_tokens 要给够**：`z-ai/glm-5.3:free` 会先输出思考过程，4096 上限会被截断成半截 JSON（`finish_reason=length`）→ 触发自修复轮次；把 `bin/wish.js` 的 `maxTokens` 提到 12000 后，两个样例都是首轮通过（原本 2~3 轮）。
2. **429 要尊重 Retry-After**：`lib/llm.js` 的 `chat()` 现在优先按 `Retry-After` 等待，否则 429 退避 15s 起、5 次上限。
3. **402 不是重试能解决的**：余额不足直接如实报错，不重试、不降级成别的厂商冒充结果。
