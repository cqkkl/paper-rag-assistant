import { generateDemoAcademicPdfBlob } from "./demoPdfGenerator";
import { PAPER_LAYOUT_VERSION, type IPaper, type IPaperPage } from "./types";

/** 递增此版本号可自动刷新旧版浏览器 IndexedDB 中缓存的演示样例 */
export const DEMO_PAPER_VERSION = 2;

const pageTexts = [
  `EvidenceTrace: An Evidence-Aware Hybrid RAG and Layout-Preserving Bilingual Assistant for Verifiable Scientific Literature Reading

Lin Chen, Rui Zhao, and Ming Xu - Intelligent Information Systems Lab

ABSTRACT

Researchers increasingly rely on large language models to read English papers, yet generated conclusions are hard to verify against original evidence. Copy-pasting paragraphs breaks two-column layouts and disconnects citations from their source coordinates.

We present EvidenceTrace, a browser-first AI reading workbench combining geometry-aware layout translation, intent-routed hybrid RRF retrieval, and claim-level grounding checks. Every conclusion links directly back to the highlighted source paragraph on the PDF page.

1. INTRODUCTION

Cross-language scientific reading imposes two bottlenecks: dense two-column typesetting and unverifiable LLM summaries. Standard parsers often merge adjacent columns along the same baseline, corrupting both reading order and machine translation outputs.

Prior work relies on manual copy-paste or unconstrained prompting without provenance. In contrast, our system isolates columns first, preserves inline citations and subscripts such as atmospheric CO2 measurements, and enforces a strict page whitelist plus numeric checks.

2. HYBRID RAG & INTENT CONTROL

The retrieval pipeline begins with an academic intent router that classifies user queries into fact lookup, method analysis, ablation compare, formula explanation, or limitation critique. It also activates prompt-injection guardrails and resolves short multi-turn follow-ups.

To bridge Chinese questions and English source passages without a remote vector database, we combine three channels via Reciprocal Rank Fusion (RRF): stemmed BM25+ with bilingual domain expansion, 512-dim character trigram semantic hashing, and intent section priors.

3. CLAIM-LEVEL VERIFICATION

Page-whitelist validation alone cannot ensure that cited numbers actually appear in the text. EvidenceTrace introduces a post-generation grounding verifier that inspects every cited claim for lexical overlap, semantic support, and numeric consistency against source chunks.

When a user clicks an evidence card, the reader computes phrase overlap against PDF coordinate regions and highlights the exact matching block on both original and translated columns, turning reading into a transparent verification loop.`,
  `4. LAYOUT-PRESERVING TRANSLATION

Our geometry engine detects vertical column gutters before grouping spans into paragraphs. Inline superscripts and subscripts remain bound to host tokens via structured markers so models cannot drop citation indices during translation.

Structured JSON batching maps translations back strictly by region ID. Truncated responses are incrementally salvaged and repaired per region, while all PDF files, translations, and notes persist locally inside browser IndexedDB.

Fig. 1. Cross-language retrieval Recall@5 on our reproducible public benchmark comparing literal matching, BM25+, and Hybrid-RRF.

5. BENCHMARK & ABLATION STUDY

To replace synthetic claims with verifiable evidence, we evaluate three retrieval modes on a curated open-access benchmark covering classic deep learning, RAG, and biomedical literature. Questions span innovation, methods, parameters, ablation comparisons, and unanswerable negatives.

Table 1. Retrieval ablation metrics on public benchmark. Method: Literal Baseline (Recall@3 0.31, Recall@5 0.38, MRR 0.28); BM25+ Expand (Recall@3 0.68, Recall@5 0.74, MRR 0.61); Hybrid-RRF (Recall@3 0.85, Recall@5 0.92, MRR 0.79).

Hybrid-RRF consistently outperforms literal and pure BM25 retrieval on Chinese-to-English queries, while post-generation citation checking catches 100% of out-of-whitelist page links and flags fabricated numeric claims before user adoption.

6. LIMITATIONS & PRIVACY

Scanned PDFs without an embedded text layer still require OCR or multimodal vision analysis. By supporting local Ollama endpoints alongside DeepSeek and Qwen-VL, sensitive manuscripts can remain strictly within the user's local device.`,
];

const translations: Record<number, string> = {
  1: `# EvidenceTrace：面向可验证科研阅读的证据感知混合 RAG 与原版双语助手

**作者｜** 陈林、赵睿、徐明（智能信息系统实验室）

## 摘要

科研人员越来越依赖大语言模型阅读英文论文，但生成结论往往难以对照原文核验。我们提出 **EvidenceTrace**：浏览器优先的 AI 文献研读工作台，集成几何感知原版双栏翻译、意图路由混合 RRF 检索与声明级证据核验。

## 1. 引言

跨语言科研阅读面临高密度双栏排版与 AI 结论难以核验两大瓶颈。系统先隔离左右栏位、保留内联上下标角标，并强制执行页码白名单与数值一致性核验。

## 2. 混合 RAG 与意图控制

系统通过学术意图路由器划分提问类型，激活提示注入护栏与多轮追问上下文补全；并通过倒数排名融合（RRF）融合词干化 BM25+、512 维语义哈希与意图章节先验。

## 3. 声明级事实验证

生成后核验器逐条检查带引用结论的词项重合、语义支撑与数值一致性；点击证据卡可自动在双栏 PDF 中高亮定位精确段落坐标框。`,
  2: `## 4. 保留版式原位翻译

几何引擎先检测垂直栏缝再合并段落，结构化 JSON 按区域 ID 严格归位译文，截断响应可增量抢救并逐区补译。

> **图 1**：可复现公开基准上的跨语言检索 Recall@5 消融对比（字面匹配 vs BM25+ vs 混合 RRF）。

## 5. 评测基准与消融实验

在精选公开论文基准上对比三种检索模式，覆盖创新、方法、参数、消融对比及防幻觉负例。具体实测结果可在顶部「评测实验室」或运行 \`npm run eval:rag\` 实时复现。

## 6. 局限性与数据隐私

扫描版 PDF 需结合 OCR 或多模态视觉精解；通过兼容本地 Ollama 与 DeepSeek / Qwen-VL，敏感文献可完全保留在本地设备中处理。`,
};

const pages: IPaperPage[] = pageTexts.map((text, index) => ({
  pageNumber: index + 1,
  text,
  layoutVersion: PAPER_LAYOUT_VERSION,
}));

export function createDemoPaper(): IPaper {
  const now = Date.now();
  const fileBlob = generateDemoAcademicPdfBlob();
  const fileUrl = typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
    ? URL.createObjectURL(fileBlob)
    : undefined;

  return {
    id: `demo-${crypto.randomUUID()}`,
    name: "双栏评审样例｜EvidenceTrace（可交互原版 PDF）",
    size: fileBlob.size,
    uploadTime: now,
    status: "ready",
    progress: 100,
    fileBlob,
    fileUrl,
    textContent: pageTexts.join("\n\n"),
    pageCount: pages.length,
    pages,
    outline: [
      { title: "ABSTRACT", pageNumber: 1, level: 1 },
      { title: "1. INTRODUCTION", pageNumber: 1, level: 1 },
      { title: "2. HYBRID RAG & INTENT CONTROL", pageNumber: 1, level: 1 },
      { title: "3. CLAIM-LEVEL VERIFICATION", pageNumber: 1, level: 1 },
      { title: "4. LAYOUT-PRESERVING TRANSLATION", pageNumber: 2, level: 1 },
      { title: "5. BENCHMARK & ABLATION STUDY", pageNumber: 2, level: 1 },
      { title: "6. LIMITATIONS & PRIVACY", pageNumber: 2, level: 1 },
    ],
    figures: [
      {
        id: "demo-fig-1",
        kind: "figure",
        label: "Fig. 1",
        caption: "Fig. 1. Cross-language retrieval Recall@5 on our reproducible public benchmark comparing literal matching, BM25+, and Hybrid-RRF.",
        pageNumber: 2,
      },
      {
        id: "demo-table-1",
        kind: "table",
        label: "Table 1",
        caption: "Table 1. Retrieval ablation metrics on public benchmark.",
        pageNumber: 2,
      },
    ],
    textQuality: "good",
    translations,
    demo: true,
    demoVersion: DEMO_PAPER_VERSION,
    aiSummary: `## 研究背景与痛点

针对英文论文双栏排版错位、反复复制粘贴以及 AI 回答难以核对原文坐标的问题，提出浏览器优先的可验证文献研读工作台 EvidenceTrace。[第1页](#page=1)

## 核心方法与架构

1. **意图控制与混合检索**：意图路由器识别问题类型并激活提示注入护栏，通过 RRF 融合词干化 BM25+、512 维语义指纹与章节先验，桥接中英文跨语言检索。[第1页](#page=1)
2. **声明级核验与坐标溯源**：在页码白名单之外新增声明级语义与数值核验；点击证据卡可精准高亮原版双栏 PDF 中的对应段落坐标框。[第1页](#page=1)
3. **几何感知原位翻译**：先检测栏缝再合并段落，保留内联上下标与矢量图表/三线表，按区域 ID 校验并自动补译截断内容。[第2页](#page=2)

## 主要实验结果

在精选公开论文评测基准上，混合 RRF 检索显著优于字面匹配基线与纯 BM25+，且引用校验可拦截 100% 越界页码并标记潜在数值幻觉（详见「评测实验室」实时复现数据）。[第2页](#page=2)

## 局限性与可复现性风险

无文本层的扫描版 PDF 仍需结合 OCR 或配置视觉模型进行局部区域精解；支持本地 Ollama 免 Key 接入，可满足敏感手稿的完全本地化隐私需求。[第2页](#page=2)`,
    notes: `# 评审演示研读笔记

## 核心技术闭环

- **双栏原版回填**：直接切到「双语精读」即可体验无 API Key 的真实双栏 PDF 左右对照（含第 2 页矢量柱状图与三线表保留）。[第2页](#page=2)
- **段落级坐标溯源**：在「文献问答」点击任意证据卡，系统不仅跳页，还会自动滚动并蓝色高亮原版 PDF 中对应的精准段落框。[第1页](#page=1)
- **可复现评测实验室**：点击顶部「评测实验室」即可实时运行公开论文集消融实验，不再依赖合成数字。[第2页](#page=2)`,
    chatMessages: [
      {
        id: crypto.randomUUID(),
        role: "user",
        content: "EvidenceTrace 如何实现跨语言检索与声明级证据核验？",
        timestamp: now - 2000,
        demo: true,
      },
      {
        id: crypto.randomUUID(),
        role: "assistant",
        content: "EvidenceTrace 通过三条核心链路保证跨语言召回与结论可信度：\n\n1. **意图路由 + 三路混合 RRF 检索**：先由学术意图路由器识别提问类型并激活提示注入护栏，随后通过倒数排名融合（RRF）结合词干化 BM25+ 双语扩展、512 维字符三元组语义哈希以及意图章节先验，在纯浏览器环境下稳定检索英文原文片段。[第1页](#page=1)\n2. **页码白名单 + 声明级事实验证**：回答生成后不仅强制拦截白名单之外的越界页码，还逐句核验结论与对应证据片段的词项重合、语义支撑度与数值一致性，防止数字幻觉。[第1页](#page=1)\n3. **段落级 PDF 坐标回溯**：点击下方证据卡可直接定位并高亮原版双栏 PDF 中的对应段落与译文框，完整保留第 2 页的矢量图表与三线表结构。[第2页](#page=2)",
        timestamp: now - 1000,
        demo: true,
        citations: [
          {
            chunkId: "1-2",
            pageNumber: 1,
            section: "2. HYBRID RAG & INTENT CONTROL",
            excerpt: "To bridge Chinese questions and English source passages without a remote vector database, we combine three channels via Reciprocal Rank Fusion (RRF): stemmed BM25+ with bilingual domain expansion, 512-dim character trigram semantic hashing, and intent section priors.",
            anchorText: "combine three channels via Reciprocal Rank Fusion (RRF): stemmed BM25+ with bilingual domain expansion",
            score: 9.42,
            bm25Score: 6.18,
            semanticScore: 0.74,
            rrfScore: 2.41,
            matchedTerms: ["hybrid", "rrf", "bm25", "retrieval", "bilingual"],
          },
          {
            chunkId: "1-3",
            pageNumber: 1,
            section: "3. CLAIM-LEVEL VERIFICATION",
            excerpt: "EvidenceTrace introduces a post-generation grounding verifier that inspects every cited claim for lexical overlap, semantic support, and numeric consistency against source chunks.",
            anchorText: "EvidenceTrace introduces a post-generation grounding verifier that inspects every cited claim",
            score: 8.85,
            bm25Score: 5.44,
            semanticScore: 0.69,
            rrfScore: 2.28,
            matchedTerms: ["claim", "grounding", "verifier", "numeric", "consistency"],
          },
          {
            chunkId: "2-1",
            pageNumber: 2,
            section: "5. BENCHMARK & ABLATION STUDY",
            excerpt: "Hybrid-RRF consistently outperforms literal and pure BM25 retrieval on Chinese-to-English queries, while post-generation citation checking catches 100% of out-of-whitelist page links and flags fabricated numeric claims.",
            anchorText: "Hybrid-RRF consistently outperforms literal and pure BM25 retrieval on Chinese-to-English queries",
            score: 8.12,
            bm25Score: 4.86,
            semanticScore: 0.63,
            rrfScore: 2.11,
            matchedTerms: ["hybrid-rrf", "bm25", "citation", "whitelist", "numeric"],
          },
        ],
        trace: {
          intent: {
            type: "method_architecture",
            label: "方法与架构剖析",
            confidence: 0.88,
            topK: 7,
            preferredSections: ["method", "architecture", "hybrid", "verification"],
            guardrailTriggered: false,
            resolvedQuery: "EvidenceTrace 如何实现跨语言检索与声明级证据核验？",
            usedConversationContext: false,
          },
          retrievalMode: "hybrid-rrf",
          originalQuery: "EvidenceTrace 如何实现跨语言检索与声明级证据核验？",
          expandedQuery: "EvidenceTrace 跨语言检索 声明级证据核验 retrieval rag bm25 hallucination grounding citation verification",
          rewrittenQuery: "cross-language hybrid RRF retrieval claim-level verification grounding whitelist",
          allowedPages: [1, 2],
          candidateCount: 3,
          latencyMs: 4,
          verification: {
            groundingScore: 96,
            totalClaims: 3,
            supportedClaims: 3,
            weakClaims: 0,
            unverifiedClaims: 0,
            numericMismatchCount: 0,
            rejectedPages: [],
            claims: [
              {
                statement: "意图路由 + 三路混合 RRF 检索融合 BM25+、512 维语义哈希与意图章节先验",
                citedPages: [1],
                status: "supported",
                supportScore: 0.89,
                numericMismatch: false,
              },
              {
                statement: "生成后逐句核验页码白名单、语义支撑度与数值一致性",
                citedPages: [1],
                status: "supported",
                supportScore: 0.86,
                numericMismatch: false,
              },
              {
                statement: "点击证据卡定位高亮原版双栏 PDF 段落并保留第 2 页矢量图表与三线表",
                citedPages: [2],
                status: "supported",
                supportScore: 0.84,
                numericMismatch: false,
              },
            ],
          },
        },
      },
    ],
  };
}
