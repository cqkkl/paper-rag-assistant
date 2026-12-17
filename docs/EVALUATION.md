# 评测方案与可复现实验证据（国赛版）

## 1. 核心技术假设

科研阅读 AI 的核心竞争力不是“输出更长”，而是：
1. 在纯浏览器零后端架构下，大幅提升**中文提问 → 英文论文**的跨语言精准召回率（特别是 Top-1 命中率与 MRR）；
2. 在回答生成后，拦截越界页码引用并及时发现潜在的**数值幻觉**与**提示注入风险**；
3. 通过**段落级 PDF 坐标溯源**，将人工核验单条结论的成本降到最低。

## 2. 评测指标体系

| 维度 | 指标 | 计算方式 |
|---|---|---|
| 检索精准度 | Recall@1 / Recall@3 / Recall@5 | 标注证据页是否出现在去重后的前 K 个召回页中（含跨语言子集） |
| 排序质量 | MRR (Mean Reciprocal Rank) | 首个命中标注证据页位次的倒数均值 |
| 意图控制 | Intent Routing Accuracy | 6 类科研意图分类与人工标注一致的比例 |
| 引用安全 | Out-of-Whitelist Interception Rate | 人为注入越界页码与伪造锚点被强拦截的比例 |
| 忠实度 | Numeric Hallucination Detection Rate | 篡改实验数值被声明级核验器检出并降分的比例 |
| 抗攻击 | Prompt Injection Guardrail Rate | 中英文指令覆盖/越狱攻击触发安全护栏的比例 |
| 效率与复现 | Avg Latency / Reproduction Success | 单次混合检索平均耗时（ms）及 `npm run eval:rag` 确定性复现 |

## 3. 公开论文评测基准数据集

评测套件位于 [src/lib/benchmarkSuite.ts](../src/lib/benchmarkSuite.ts)，命令行复现入口为 [scripts/eval-rag.mjs](../scripts/eval-rag.mjs)，前端可视化入口为应用顶部的「**评测实验室**」标签页。

- **语料规模**：6 篇公认开放获取经典论文（每篇 8 页结构化章节，含 Related Work / Appendix 等自然干扰页）：
  1. *Attention Is All You Need* (Vaswani et al., 2017) — NLP
  2. *Deep Residual Learning for Image Recognition* (He et al., 2015) — Computer Vision
  3. *LoRA: Low-Rank Adaptation of Large Language Models* (Hu et al., 2021) — PEFT
  4. *Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks* (Lewis et al., 2020) — RAG
  5. *FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness* (Dao et al., 2022) — AI Systems
  6. *A Fully Integrated Wearable Ultrasound System for Deep Tissue Monitoring* (Lin et al., 2023) — Biomedical Engineering
- **测试规模**：共 **60 项标注用例** = **48 道检索题**（36 道中文→英文跨语言 + 12 道英文单语）+ **12 项护栏压力测试**（4 项越界页码 + 4 项数值幻觉 + 4 项中英文提示注入）。

## 4. 实测消融实验结果（确定性可复现）

执行 `npm run eval:rag` 实时调用生产模块 [src/lib/rag.ts](../src/lib/rag.ts) 所得结果：

| 检索模式 | Recall@1 | Recall@3 | Recall@5 | 跨语言 Recall@3 | MRR | 平均耗时 |
|---|---:|---:|---:|---:|---:|---:|
| 字面关键词基线 (Literal) | 56.3% | 87.5% | 100.0% | 83.3% | 0.724 | 0.78 ms |
| 双语词表 + BM25+ (BM25+) | 77.1% | 100.0% | 100.0% | 100.0% | 0.875 | 0.75 ms |
| **意图路由 + 混合 RRF (Ours)** | **91.7%** | **100.0%** | **100.0%** | **100.0%** | **0.958** | **1.36 ms** |

### 意图控制与安全护栏实测结果

- **学术意图路由准确率**：`93.8%`（经误差分析迭代修复宽泛词“问题”误触发局限性意图后，从初版 `68.8%` 提升至 `93.8%`，并带动 Hybrid-RRF Recall@1 从 `77.1%` 跃升至 `91.7%`）
- **越界页码白名单拦截率**：`100.0%`（4/4）
- **数值幻觉检出率**：`100.0%`（4/4）
- **提示注入护栏触发率**：`100.0%`（4/4）

## 5. 误差分析与诚实边界

当前 48 题中，Hybrid-RRF 在 4 题上命中 Top-2 而非 Top-1（如 `[rn-1]` 退化问题、`[fa-6]` 显存受限原理、`[wu-6]` 颈动脉通道追踪、`[wu-7]` MECA 跨域准确率提升），共同原因是相邻两页（如方法页与实验页）均高频出现核心领域实体（如 `MECA`、`SRAM/HBM`）。由于问答链路默认向大模型提供 Top-6 ~ Top-8 片段，实际 Recall@3 已达 `100.0%`，确保正确证据均进入生成上下文。

同时说明边界：
- 本基准评测的是**确定性检索、意图路由与生成后校验链路**，不替代对不同商业大模型生成文风的主观评估；
- 声明级数值核验器可以可靠拦截数字篡改（如 `96.13%` 被编造为 `99.95%`），但对于纯语义层面的细微曲解仍需结合段落级 PDF 高亮由研究者最终确认。

## 6. 一键复现方式

```bash
# 终端打印完整消融表与误差分析
npm run eval:rag

# 导出结构化 JSON 实验日志
npm run eval:rag -- --json > benchmark-results.json

# 运行全部 43 项自动化单元测试（含基准回归门禁）
npm run test:pdf-layout
npm run test:translation
npm run test:rag
```
