# 多模型实测结果（自动生成）

生成时间：2026-12-31T15:09:14.692Z

> 口径：同一作品版本 + 同一组测试样例，只计实测通过；失败（余额不足 / 限流 / 超时）如实记录，不算通过。
> 本表汇总 `bench/results/` 下全部结果文件；单跑某一家不会抹掉其他家的历史记录。

| 厂商 | 模型 | 样例 | 结果 | 耗时 | 自修复轮数 | schema 错 | blocker | openQuestions | 备注 |
|---|---|---|---|---|---|---|---|---|---|
| DeepSeek | deepseek/deepseek-v3.2 | c2-birthday-card | 未通过 | 2.4s | - | - | - | - | LlmError: 模型接口返回 HTTP 402 at chatOnce (E:\AI-WORKSPACE\嘉立创比赛\wishboard\lib\llm.js:60:11) at process.processTicksAndRejec |
| DeepSeek | deepseek/deepseek-v3.2 | c5-vague-wish | 未通过 | 1.2s | - | - | - | - | LlmError: 模型接口返回 HTTP 402 at chatOnce (E:\AI-WORKSPACE\嘉立创比赛\wishboard\lib\llm.js:60:11) at process.processTicksAndRejec |
| 阿里云（通义千问） | qwen/qwen3.7-plus | c2-birthday-card | 未通过 | 1.2s | - | - | - | - | LlmError: 模型接口返回 HTTP 402 at chatOnce (E:\AI-WORKSPACE\嘉立创比赛\wishboard\lib\llm.js:60:11) at process.processTicksAndRejec |
| 阿里云（通义千问） | qwen/qwen3.7-plus | c5-vague-wish | 未通过 | 1.2s | - | - | - | - | LlmError: 模型接口返回 HTTP 402 at chatOnce (E:\AI-WORKSPACE\嘉立创比赛\wishboard\lib\llm.js:60:11) at process.processTicksAndRejec |
| 智谱（GLM） | z-ai/glm-5.3:free | c2-birthday-card | 通过 | 82.4s | 1 | 0 | 0 | 3 |  |
| 智谱（GLM） | z-ai/glm-5.3:free | c5-vague-wish | 通过 | 144.5s | 1 | 0 | 0 | 5 |  |
| MiniMax | minimax/minimax-m2.5 | c2-birthday-card | 未通过 | 1.3s | - | - | - | - | LlmError: 模型接口返回 HTTP 402 at chatOnce (E:\AI-WORKSPACE\嘉立创比赛\wishboard\lib\llm.js:60:11) at process.processTicksAndRejec |
| MiniMax | minimax/minimax-m2.5 | c5-vague-wish | 未通过 | 1.2s | - | - | - | - | LlmError: 模型接口返回 HTTP 402 at chatOnce (E:\AI-WORKSPACE\嘉立创比赛\wishboard\lib\llm.js:60:11) at process.processTicksAndRejec |
| NVIDIA | nvidia/nemotron-3-ultra-550b-a55b:free | c2-birthday-card | 通过 | 37.8s | 1 | 0 | 0 | 0 |  |
| NVIDIA | nvidia/nemotron-3-ultra-550b-a55b:free | c5-vague-wish | 通过 | 29.9s | 1 | 0 | 0 | 4 |  |
| Particle AI | particle-ai/particle-1:free | c2-birthday-card | 通过 | 34.1s | 1 | 0 | 0 | 2 |  |
| Particle AI | particle-ai/particle-1:free | c5-vague-wish | 通过 | 83.5s | 1 | 0 | 0 | 4 |  |
| Prime Intellect | prime-intellect/intellect-4:free | c2-birthday-card | 通过 | 64.3s | 1 | 0 | 0 | 4 |  |
| Prime Intellect | prime-intellect/intellect-4:free | c5-vague-wish | 通过 | 115.8s | 2 | 0 | 0 | 4 |  |
| Recursive | recursive/flint-v1.1:free | c2-birthday-card | 未通过 | 600.0s | - | - | - | - | 超时：单样例超过 600s 被终止（模型接口限流退避或无响应），未取得结果 |

## 厂商级汇总

- 参测厂商 8 家，其中**实测通过 4 家**：智谱（GLM）、NVIDIA、Particle AI、Prime Intellect
- 通过厂商使用的模型：智谱（GLM）（z-ai/glm-5.3:free）；NVIDIA（nvidia/nemotron-3-ultra-550b-a55b:free）；Particle AI（particle-ai/particle-1:free）；Prime Intellect（prime-intellect/intellect-4:free）
- 未通过厂商：DeepSeek（2 次全败）、阿里云（通义千问）（2 次全败）、MiniMax（2 次全败）、Recursive（1 次全败）
