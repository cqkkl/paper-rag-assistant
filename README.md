# EvidenceTrace 文献研读助手（国赛打磨版）

传智杯 AI 创新应用挑战赛参赛作品。它把英文/多语论文研读重构为一个**端到端可验证闭环**：

> **意图路由与护栏 → 混合 RRF 跨语言检索 → 页码白名单与声明级核验 → 证据链路透视 → 双栏 PDF 段落级坐标精准高亮**

在线体验：[cqkkl.github.io/paper-rag-assistant](https://cqkkl.github.io/paper-rag-assistant/)

## 核心技术突破（国赛升级）

1. **学术意图控制与安全护栏（Intent Router + Guardrails）**：将用户提问路由至 6 类科研意图（事实溯源、方法架构、实验消融、公式术语、局限审查、全局综述），动态调整 Top-K 与章节先验；自动融合多轮短追问上下文；对中英文提示注入指令触发安全护栏。
2. **纯浏览器三路混合检索 + 可选真神经网络 Dense Embedding 精排（Hybrid-RRF）**：零后端部署前提下，融合**词干化 BM25+（45+ 组跨语言学术概念词表）**、**512 维语义指纹余弦**与**意图章节先验**；当用户配置支持 `/v1/embeddings` 的向量模型（如硅基流动 `BAAI/bge-m3`、百炼 `text-embedding-v3`、OpenAI 或本地 Ollama `nomic-embed-text`）时，自动升级为真神经网络稠密向量 + BM25+ RRF 精排，离线或未配置时无感回退本地引擎。
3. **声明级事实验证 + 证据链路透视（Trace Inspector）**：在页码白名单强拦截之外，逐句核验回答中的关键事实与实验数值是否与对应证据一致（自动标出潜在数值幻觉），并在界面中透明展示意图路由、改写词、RRF/BM25/语义分与逐句核验状态。
4. **真双栏原版 PDF 坐标回填 + 段落级精准溯源**：先检测垂直栏缝再合并段落，保留图片、矢量柱状图、三线表与上下标角标；点击问答或跨文献对比中的任意证据卡，直接滚动并**蓝色脉冲高亮原版 PDF 中对应的精准原文与译文段落框**。
5. **多模型 OpenAI 兼容 + 多模态区域读图 & 扫描页一键视觉 OCR**：支持 DeepSeek、阿里云百炼（含 Qwen-VL 与 text-embedding-v3）、硅基流动（含 BGE-M3）、OpenAI 及**本地 Ollama 免 Key 离线推理**；支持框选 PDF 局部图表/公式精解，遇到无文本层扫描版 PDF 可一键调用视觉模型 OCR 提取可检索文本层。
6. **100% 可复现公开论文消融评测实验室**：内置 6 篇经典开放获取论文（每篇 8 页）× 48 道检索题（含 36 道中→英跨语言题）+ 12 项护栏压力测试，前端实时现算且命令行 `npm run eval:rag` 一键复现。

## 30 秒无 Key 评审体验

1. 打开在线网站，点击首页「**一键体验双栏 PDF 样例**」（无需 API Key）。
2. 在「**双语精读**」直接查看内置真实双栏矢量 PDF（含第 2 页柱状图、三线表、上标引用与预置中文原位译文），体验拖动中线、点击任意段落修订译文、划词存入笔记或向 AI 提问。
3. 切换「**文献问答**」，展开「**证据链路透视**」查看意图路由、混合检索分数与声明核验，再点击任意「**可溯源原文证据卡**」，验证界面自动跳回对应 PDF 页并**蓝色高亮精确段落框**。
4. 点击顶部「**评测实验室**」，实时查看 60 项公开论文基准消融实验数据与逐题命中明细。

## 实测可复现消融结果（`npm run eval:rag`）

基于 6 篇开放获取经典论文（Transformer、ResNet、LoRA、RAG、FlashAttention、Wearable Ultrasound，每篇 8 页），48 道检索题（36 道中→英跨语言）+ 12 项安全护栏测试：

| 检索模式 | Recall@1 | Recall@3 | 跨语言 Recall@3 | MRR | 平均耗时 |
|---|---:|---:|---:|---:|---:|
| 字面关键词基线 (Literal) | 56.3% | 87.5% | 83.3% | 0.724 | 0.78 ms |
| 双语词表 + BM25+ (BM25+) | 77.1% | 100.0% | 100.0% | 0.875 | 0.75 ms |
| **意图路由 + 混合 RRF (Ours)** | **91.7%** | **100.0%** | **100.0%** | **0.958** | **1.36 ms** |

- 学术意图路由准确率：**93.8%**
- 越界页码白名单拦截率：**100.0%**
- 数值幻觉检出率：**100.0%**
- 提示注入护栏触发率：**100.0%**

## 10 分钟本地复现指南

### 1. 环境要求

- Node.js 20 或更高版本（推荐 22 LTS）
- npm 10 或更高版本
- Chrome / Edge / Firefox 现代浏览器

### 2. 安装与启动

```bash
git clone https://github.com/cqkkl/paper-rag-assistant.git
cd paper-rag-assistant
npm ci
npm run dev
```

打开终端提示的本地地址，点击「一键体验双栏 PDF 样例」或「实时运行评测基准」，无需配置任何环境变量或 API Key 即可完整体验核心功能。

### 3. 全量工程与评测验证命令

```bash
npm run typecheck         # TypeScript 类型检查
npm run lint:eslint       # ESLint 静态规范检查
npm run test:pdf-layout   # 22 项 PDF 版式与区域翻译回归测试
npm run test:translation  # 6 项流式 SSE 与长文本分段翻译测试
npm run test:rag          # 18 项意图路由、混合/稠密检索、声明核验与基准门禁测试
npm run eval:rag          # 实时复现 60 项公开论文消融基准报告（支持 --json）
npm run build             # Vite 生产构建（产物位于 dist/client）
```

### 4. 配置真实模型（可选）

点击左侧底部「**模型与 API 设置**」，可一键切换：
- **DeepSeek 官方**（默认 `deepseek-chat`）
- **阿里云百炼 / 通义千问**（`qwen-plus` + `qwen-vl-plus` 图表精解）
- **硅基流动 SiliconFlow**（`DeepSeek-V3` + `Qwen2.5-VL`）
- **OpenAI 兼容接口**
- **本地 Ollama**（`http://localhost:11434/v1`，免 Key 离线隐私推理）

## 系统数据流架构

```text
本地 PDF ──▶ PDF.js 原生坐标解析 ──┬──▶ 栏缝检测 + 上下标绑定 ──▶ 原版双栏译文回填 / 框选视觉精解
                                   └──▶ 分页章节切块 + 图表索引
                                                 │
用户提问 ──▶ 意图路由 + 提示注入护栏 + 追问补全 ──▶ 双语词表/改写
                                                 │
                                    三路 Hybrid-RRF 混合检索
                              (词干BM25+ + 512维语义哈希 + 章节先验)
                                                 │
                                       Top-K 证据 + 页码白名单
                                                 │
                                    OpenAI 兼容大模型流式回答
                                                 │
                         页码白名单强拦截 + 声明级语义/数值核验 + Trace Inspector
                                                 │
                              点击证据卡 ──▶ 原版双栏 PDF 精确段落脉冲高亮
```

## 比赛可复现与演进材料

- [AI 协作与迭代演进记录](docs/AI_COLLABORATION.md)
- [公开论文评测方案与实测数据](docs/EVALUATION.md)
- [PDF 原版对照设计说明](docs/PDF_PARALLEL_READER.md)
- [翻译增强设计说明](docs/TRANSLATION_DESIGN.md)
- [国赛升级要点与报告素材](docs/NATIONAL_FINALS_UPGRADE.md)
- [提交材料检查清单](docs/COMPETITION_CHECKLIST.md)
