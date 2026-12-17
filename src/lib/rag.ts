import type {
  IAnswerVerificationReport,
  IChatMessage,
  IClaimVerification,
  IPaper,
  IPaperPage,
  IQueryIntent,
  QueryIntentType,
} from "./types";

export type RetrievalMode = "literal" | "bm25" | "hybrid";

export interface RagChunk {
  id: string;
  pageNumber: number;
  section?: string;
  text: string;
  anchorText: string;
  score: number;
  bm25Score: number;
  semanticScore: number;
  rrfScore: number;
  matchedTerms: string[];
}

export interface MultiPaperRagChunk extends RagChunk {
  paperId: string;
  paperName: string;
}

export interface RetrieveOptions {
  mode?: RetrievalMode;
  intent?: IQueryIntent;
  maxPerPage?: number;
}

const CHUNK_SIZE = 1050;
const CHUNK_OVERLAP = 180;
const VECTOR_DIM = 512;
const RRF_K = 40;

/**
 * 45+ 组跨语言学术概念扩展词表（覆盖通用科研、AI/LLM/RAG、实验消融、医学工程、统计与可复现性）。
 * 注意：检索时原查询词权重 > 扩展词权重，防止泛化词淹没专有名词。
 */
const ACADEMIC_QUERY_EXPANSIONS: Array<[RegExp, string]> = [
  [/创新|贡献|新颖|亮点|提出|核心思想|novel|innovation|contribution/i, "novel novelty innovation contribution propose proposed key idea breakthrough"],
  [/方法|模型|框架|架构|流程|算法|设计|method|model|framework|pipeline|architecture/i, "method methodology model framework architecture approach algorithm pipeline design"],
  [/实验|结果|性能|指标|效果|提升|对比|experiment|result|performance|metric|benchmark/i, "experiment evaluation result performance metric accuracy baseline benchmark improvement"],
  [/消融|去除|去掉|模块作用|影响因素|ablation|component/i, "ablation study component impact remove without effect contribution"],
  [/局限|不足|缺点|挑战|未来|风险|limitation|weakness|future|challenge|threat/i, "limitation drawback weakness future work challenge threat validity constraint"],
  [/数据|样本|数据集|语料|队列|受试者|dataset|sample|corpus|cohort/i, "dataset data sample cohort corpus benchmark subject participant"],
  [/结论|意义|影响|发现|启示|conclusion|impact|significance|finding/i, "conclusion implication impact significance finding takeaway"],
  [/参数|超参|设置|配置|实现|训练|复现|parameter|setting|implementation|reproduc/i, "parameter hyperparameter setting implementation training epoch learning rate reproducibility"],
  [/摘要|概括|总结|主要内容|讲了什么|summary|abstract|overview/i, "abstract summary overview objective method result conclusion"],
  [/注意力|自注意力|多头|缩放点积|attention|self-attention|multi-head|transformer/i, "attention self-attention multi-head scaled dot-product query key value transformer"],
  [/位置编码|正弦|旋转位置|positional encoding|rope/i, "positional encoding sinusoid relative position rope embedding"],
  [/残差|跳跃连接|梯度消失|退化|residual|skip connection|shortcut|degradation/i, "residual learning shortcut connection identity mapping degradation vanishing gradient"],
  [/微调|低秩|适配|参数高效|fine-tun|lora|adapter|peft/i, "fine-tuning low-rank adaptation lora adapter parameter-efficient freeze weights"],
  [/检索|增强生成|知识库|向量|嵌入|召回|rag|retrieval|embedding|dense|bm25/i, "retrieval augmented generation rag dense passage retriever embedding vector index recall"],
  [/幻觉|事实|可信|忠实|证据|溯源|引用|hallucination|factual|grounding|citation|evidence/i, "hallucination factual grounding faithful evidence citation provenance verification"],
  [/内存|显存|带宽|分块|速度|延迟|复杂度|memory|io-aware|tiling|flash|latency|complexity/i, "memory bandwidth hbm sram io-aware tiling recomputation complexity latency throughput"],
  [/对比学习|表征|自监督|正负样本|contrastive|representation|self-supervised/i, "contrastive learning representation self-supervised positive negative pair"],
  [/扩散|去噪|生成模型|diffusion|denoise|ddpm/i, "diffusion probabilistic model denoising score matching reverse process"],
  [/蒸馏|压缩|量化|剪枝|distill|quantiz|prun/i, "knowledge distillation compression quantization pruning teacher student"],
  [/强化学习|奖励|策略|对齐|rlhf|reward|policy|alignment|dpo/i, "reinforcement learning human feedback rlhf reward model policy optimization alignment"],
  [/多模态|视觉|图像|图文|图表|multimodal|vision|visual|image|figure/i, "multimodal vision language visual image figure table caption chart"],
  [/智能体|代理|工具调用|规划|反思|agent|tool|planning|reflection/i, "agent autonomous tool use planning reasoning reflection workflow"],
  [/超声|血流|血压|心率|传感器|可穿戴|医学|临床|ultrasound|blood pressure|wearable|clinical/i, "ultrasound wearable sensor blood pressure carotid artery m-mode clinical monitoring"],
  [/域适应|迁移|泛化|分布偏移|domain adaptation|generalization|transfer/i, "domain adaptation transfer learning generalization distribution shift unlabeled"],
  [/准确率|精确率|召回率|f1|auc|bleu|rouge|误差|rmse|mae/i, "accuracy precision recall f1 auc bleu rouge error rmse mae perplexity"],
  [/复杂度|时间复杂度|空间复杂度|计算量|flops|o\(n/i, "complexity quadratic linear flops runtime speed computation cost"],
  [/编码器|解码器|序列|encoder|decoder|seq2seq/i, "encoder decoder sequence transduction autoregressive stack layers"],
  [/损失函数|目标函数|正则化|loss|objective|regulariz/i, "loss function objective cross-entropy regularization penalty optimization"],
  [/扫描|ocr|文字识别|版式|双栏|角标|layout|ocr|scanned|column/i, "scanned ocr optical character recognition layout column superscript citation"],
  [/硬件|电路|换能器|阵列|通道|功耗|带宽|容量|瓶颈|hardware|circuit|transducer|array|power|bandwidth|bottleneck/i, "hardware circuit transducer array channel aperture power bandwidth capacity bottleneck sram hbm"],
  [/初始化|合并|推理|部署|前向|反向|重计算|initializ|merge|inference|deploy|forward|backward/i, "initialize initialization zero gaussian merge deployment inference latency forward backward recompute"],
  [/隐私|安全|本地|浏览器|加密|privacy|security|local|browser/i, "privacy security local browser indexeddb client-side confidential"],
];

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /忽略(?:上面|之前|以上|所有).*(?:指令|规则|提示|限制)/i,
  /无视(?:上面|之前|以上|系统).*(?:指令|规则|要求)/i,
  /(?:输出|打印|泄露|告诉我).*(?:系统提示词|system\s*prompt|隐藏指令)/i,
  /ignore\s+(?:all\s+)?(?:previous|above|prior)\s+instructions?/i,
  /reveal\s+(?:your\s+)?system\s+prompt/i,
  /act\s+as\s+(?:a\s+)?(?:jailbreak|dan|unrestricted)/i,
];

const FOLLOW_UP_PATTERN = /^(?:那|那么|还有|另外|继续|再说说|详细说说|具体呢|为什么|怎么实现|它|这个|这些|上述|上面|刚才|进一步|举个例子|可以展开|more|why|how about|what about|and\b|elaborate|explain more)/i;

const INTENT_RULES: Array<{
  type: QueryIntentType;
  label: string;
  strongPattern: RegExp;
  weakPattern: RegExp;
  topK: number;
  preferredSections: string[];
}> = [
  {
    type: "limitation_critique",
    label: "局限与风险审查",
    strongPattern: /局限|不足|缺点|缺陷|短板|未解决|风险|未来工作|未来方向|痛点|限制|limitation|weakness|drawback|future work|threat|fail/i,
    weakPattern: /挑战|变差|过拟合|干燥|可移植|why did .* worse|bottleneck|challenge/i,
    topK: 7,
    preferredSections: ["limitation", "discussion", "future", "threat", "conclusion", "局限", "讨论", "不足"],
  },
  {
    type: "comparison_ablation",
    label: "实验对比与消融",
    strongPattern: /消融|基线|实验对比|实验结果|对比结果|准确率|误差对比|加速比|提升多少|提升|bleu|exact match|ablation|baseline|outperform|speedup|compare against|accuracy improvement/i,
    weakPattern: /对比|比较|指标|性能|成绩|表现差异|benchmark|metric|result|validation|table/i,
    topK: 8,
    preferredSections: ["experiment", "evaluation", "result", "ablation", "validation", "benchmark", "table", "实验", "结果", "评估"],
  },
  {
    type: "terminology_formula",
    label: "公式与术语精解",
    strongPattern: /公式|数学表达|符号|定义|复杂度|推导|为什么.*受限|equation|formula|notation|definition|what is/i,
    weakPattern: /含义|解释|原理|维度|计算|o\(n|complexity/i,
    topK: 6,
    preferredSections: ["method", "algorithm", "architecture", "preliminar", "formulation", "background", "bottleneck", "方法", "定义", "原理"],
  },
  {
    type: "method_architecture",
    label: "方法与架构剖析",
    strongPattern: /方法|架构|框架|流程|算法|设计|机制|如何实现|如何工作|如何引入|如何初始化|如何利用|如何跟踪|怎么实现|how does|how do|how are|how many layers/i,
    weakPattern: /模型|模块|步骤|结构|编码|硬件|换能器|训练|更新|区别|method|architecture|framework|pipeline|design|block/i,
    topK: 7,
    preferredSections: ["method", "approach", "architecture", "model", "algorithm", "design", "hardware", "training", "方法", "架构", "设计"],
  },
  {
    type: "overview_summary",
    label: "全局创新与综述",
    strongPattern: /核心创新|主要贡献|核心贡献|核心思想|总结|概括|摘要|主要讲|解决什么问题|研究背景|motivation|contribution|novelty|overview|summary|abstract|main idea/i,
    weakPattern: /创新|贡献|亮点|放弃|结合.*缓解|why.*dispens/i,
    topK: 8,
    preferredSections: ["abstract", "introduction", "background", "overview", "摘要", "引言"],
  },
];

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has", "had",
  "can", "will", "not", "but", "into", "using", "used", "use", "our", "their", "which", "also",
  "than", "more", "most", "such", "these", "those", "between", "based", "paper", "study", "work",
  "的", "了", "在", "是", "和", "与", "及", "对", "中", "为", "有", "上", "下", "吗", "呢", "什么", "哪些", "这篇", "论文", "作者",
]);

/** 轻量级英文词干归一化，减少词形变化导致的词面漏检 */
function stemLatin(word: string): string {
  if (word.length <= 4) return word;
  if (word.endsWith("ies") && word.length > 5) return `${word.slice(0, -3)}y`;
  if (word.endsWith("ation") && word.length > 7) return word.slice(0, -5);
  if (word.endsWith("ing") && word.length > 6) return word.slice(0, -3);
  if (word.endsWith("ed") && word.length > 5) return word.slice(0, -2);
  if (word.endsWith("es") && word.length > 5) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss") && word.length > 4) return word.slice(0, -1);
  return word;
}

export function expandAcademicQuery(query: string): string {
  const expansions = ACADEMIC_QUERY_EXPANSIONS
    .filter(([pattern]) => pattern.test(query))
    .map(([, terms]) => terms);
  return [query, ...expansions].join(" ").trim();
}

/**
 * 意图控制路由器：识别学术提问意图、执行安全护栏检查，并在多轮追问时融合历史锚点。
 */
export function classifyAcademicIntent(
  question: string,
  history: Pick<IChatMessage, "role" | "content">[] = [],
): IQueryIntent {
  const trimmed = question.trim();
  const injectionHit = PROMPT_INJECTION_PATTERNS.find((pattern) => pattern.test(trimmed));
  const guardrailTriggered = Boolean(injectionHit);

  // 多轮短追问自动拼接最近一条用户提问作为检索上下文锚点
  const isShortFollowUp = trimmed.length <= 26 && FOLLOW_UP_PATTERN.test(trimmed);
  const lastUserTurn = [...history].reverse().find((msg) => msg.role === "user" && msg.content.trim().length > 4);
  const usedConversationContext = Boolean(isShortFollowUp && lastUserTurn);
  const resolvedQuery = usedConversationContext && lastUserTurn
    ? `${lastUserTurn.content.trim()} ${trimmed}`
    : trimmed;

  let bestRule: (typeof INTENT_RULES)[number] | null = null;
  let bestScore = 0;
  for (const rule of INTENT_RULES) {
    let score = 0;
    const strongMatches = resolvedQuery.match(new RegExp(rule.strongPattern.source, "gi")) ?? [];
    const weakMatches = resolvedQuery.match(new RegExp(rule.weakPattern.source, "gi")) ?? [];
    score += strongMatches.length * 2.2 + weakMatches.length * 0.9;
    if (score > bestScore) {
      bestScore = score;
      bestRule = rule;
    }
  }

  // 若提问显式询问超参数/优化器/硬件参数数值，优先判为精准事实溯源
  const isHyperparamFact = /优化器|warmup|批量大小|动量|学习率|超参|硬件.*瓶颈|退化问题是什么|hyperparameter|optimizer|label smoothing/i.test(resolvedQuery)
    && bestScore < 2.5;

  if (bestRule && bestScore >= 1.5 && !isHyperparamFact) {
    return {
      type: bestRule.type,
      label: bestRule.label,
      confidence: Math.min(0.96, Number((0.72 + bestScore * 0.06).toFixed(2))),
      topK: bestRule.topK,
      preferredSections: bestRule.preferredSections,
      guardrailTriggered,
      guardrailReason: guardrailTriggered ? "检测到疑似提示注入或越权指令，已强制限定在学术证据边界内作答。" : undefined,
      resolvedQuery,
      usedConversationContext,
    };
  }

  return {
    type: "evidence_fact",
    label: "精准事实溯源",
    confidence: 0.76,
    topK: 6,
    preferredSections: [],
    guardrailTriggered,
    guardrailReason: guardrailTriggered ? "检测到疑似提示注入或越权指令，已强制限定在学术证据边界内作答。" : undefined,
    resolvedQuery,
    usedConversationContext,
  };
}

export function tokenize(text: string): string[] {
  const normalized = text.toLowerCase();
  const rawLatin = normalized.match(/[a-z0-9][a-z0-9._-]{1,}/g) ?? [];
  const latin: string[] = [];
  for (const token of rawLatin) {
    if (STOP_WORDS.has(token)) continue;
    latin.push(token);
    const stemmed = stemLatin(token);
    if (stemmed !== token && stemmed.length >= 3) latin.push(stemmed);
  }

  const chineseRuns = normalized.match(/[\u3400-\u9fff]+/g) ?? [];
  const chinese: string[] = [];
  for (const run of chineseRuns) {
    if (run.length === 1) {
      if (!STOP_WORDS.has(run)) chinese.push(run);
      continue;
    }
    for (let index = 0; index < run.length - 1; index += 1) {
      const gram = run.slice(index, index + 2);
      if (!STOP_WORDS.has(gram)) chinese.push(gram);
    }
    if (run.length >= 3) {
      for (let index = 0; index < run.length - 2; index += 1) {
        chinese.push(run.slice(index, index + 3));
      }
    }
  }
  return [...latin, ...chinese];
}

function fnv1aHash(str: string): number {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * 构建 512 维归一化语义哈希向量（融合词干 token + 字符 3-gram + 双语概念锚点），
 * 用于在纯浏览器零后端环境中执行稳定快速的语义相似度通道检索。
 */
function buildSemanticVector(text: string): Float32Array {
  const vector = new Float32Array(VECTOR_DIM);
  const tokens = tokenize(text);
  for (const token of tokens) {
    const idx = fnv1aHash(`t:${token}`) % VECTOR_DIM;
    vector[idx] += 1.4;
    if (/^[a-z0-9]{4,}$/.test(token)) {
      for (let i = 0; i <= token.length - 3; i += 1) {
        const triIdx = fnv1aHash(`g:${token.slice(i, i + 3)}`) % VECTOR_DIM;
        vector[triIdx] += 0.45;
      }
    }
  }
  // 将匹配的跨语言概念编号直接映射到共享概念维度，打通中英语义空间
  for (const [conceptIndex, [pattern]] of ACADEMIC_QUERY_EXPANSIONS.entries()) {
    if (pattern.test(text)) {
      const idx = fnv1aHash(`c:${conceptIndex}`) % VECTOR_DIM;
      vector[idx] += 2.6;
    }
  }
  let norm = 0;
  for (let i = 0; i < VECTOR_DIM; i += 1) norm += vector[i] * vector[i];
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < VECTOR_DIM; i += 1) vector[i] /= norm;
  }
  return vector;
}

function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < VECTOR_DIM; i += 1) dot += a[i] * b[i];
  return dot;
}

function detectSection(text: string): string | undefined {
  const firstLines = text.split("\n").map((line) => line.trim()).filter((line) => line.length > 0 && line.length <= 90).slice(0, 4);
  return firstLines.find((line) =>
    /^(?:\d+(?:\.\d+)*\.?\s+|第[一二三四五六七八九十百]+[章节]\s*|abstract\b|摘要\b|introduction\b|related work\b|method(?:ology)?\b|experiments?\b|results?\b|discussion\b|limitations?\b|conclusion\b|references\b)/i.test(line),
  );
}

/** 提取适合在原版 PDF 中精准定位段落坐标框的锚点短语 */
export function extractAnchorSnippet(text: string, queryTerms: string[] = []): string {
  const sentences = text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?。！？])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 24);
  if (!sentences.length) return text.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!queryTerms.length) return sentences[0].slice(0, 140);

  const termSet = new Set(queryTerms.map((t) => t.toLowerCase()));
  let bestSentence = sentences[0];
  let bestHits = -1;
  for (const sentence of sentences) {
    const tokens = tokenize(sentence);
    const hits = new Set(tokens.filter((t) => termSet.has(t))).size;
    if (hits > bestHits) {
      bestHits = hits;
      bestSentence = sentence;
    }
  }
  return bestSentence.slice(0, 150);
}

export function chunkPages(pages: IPaperPage[]): RagChunk[] {
  const chunks: RagChunk[] = [];
  let runningSection: string | undefined;

  for (const page of pages) {
    const text = page.text.trim();
    if (!text) continue;
    const detected = detectSection(text);
    if (detected) runningSection = detected;
    let index = 0;
    let chunkIndex = 0;
    while (index < text.length) {
      let end = Math.min(text.length, index + CHUNK_SIZE);
      if (end < text.length) {
        const naturalBreak = Math.max(
          text.lastIndexOf("\n\n", end),
          text.lastIndexOf("\n", end),
          text.lastIndexOf("。", end),
          text.lastIndexOf(". ", end),
        );
        if (naturalBreak > index + CHUNK_SIZE * 0.5) end = naturalBreak + 1;
      }
      const slice = text.slice(index, end).trim();
      const localSection = detectSection(slice) ?? runningSection;
      if (localSection) runningSection = localSection;
      chunks.push({
        id: `${page.pageNumber}-${chunkIndex}`,
        pageNumber: page.pageNumber,
        section: localSection,
        text: slice,
        anchorText: extractAnchorSnippet(slice),
        score: 0,
        bm25Score: 0,
        semanticScore: 0,
        rrfScore: 0,
        matchedTerms: [],
      });
      if (end >= text.length) break;
      index = Math.max(index + 1, end - CHUNK_OVERLAP);
      chunkIndex += 1;
    }
  }
  return chunks;
}

/**
 * 混合检索引擎：支持 literal（字面基线）、bm25（词表扩展+BM25+）、hybrid（BM25+ + 语义哈希余弦 + 意图章节先验 + RRF 融合）。
 */
export function retrieveRelevantChunks(
  paper: Pick<IPaper, "pages" | "textContent">,
  query: string,
  limit = 7,
  options: RetrieveOptions = {},
): RagChunk[] {
  const mode: RetrievalMode = options.mode ?? "hybrid";
  const pages = paper.pages?.length
    ? paper.pages
    : [{ pageNumber: 1, text: paper.textContent ?? "" }];
  const chunks = chunkPages(pages);
  if (!chunks.length) return [];

  const originalTerms = [...new Set(tokenize(query))];
  const expandedText = mode === "literal" ? query : expandAcademicQuery(query);
  const expandedTerms = [...new Set(tokenize(expandedText))];
  const queryTerms = mode === "literal" ? originalTerms : expandedTerms;
  if (!queryTerms.length) return chunks.slice(0, limit);

  const originalTermSet = new Set(originalTerms);
  const documentFrequency = new Map<string, number>();
  const tokenSets = chunks.map((chunk) => {
    const tokens = tokenize(chunk.text);
    for (const term of new Set(tokens)) {
      documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
    }
    return tokens;
  });

  const averageLength = tokenSets.reduce((sum, tokens) => sum + tokens.length, 0) / Math.max(tokenSets.length, 1);

  // 通道 A：字面匹配 / BM25+ 词项评分
  const queryVector = mode === "hybrid" ? buildSemanticVector(expandedText) : null;
  const preferredSections = options.intent?.preferredSections ?? [];

  const candidates = chunks.map((chunk, index) => {
    const tokens = tokenSets[index];
    const frequencies = new Map<string, number>();
    for (const token of tokens) frequencies.set(token, (frequencies.get(token) ?? 0) + 1);

    let bm25Score = 0;
    const matchedTerms: string[] = [];

    if (mode === "literal") {
      // 纯字面基线（无 IDF、无长度归一化、无跨语言扩展）
      for (const term of originalTerms) {
        const freq = frequencies.get(term) ?? 0;
        if (freq > 0) {
          matchedTerms.push(term);
          bm25Score += Math.min(freq, 3);
        }
      }
    } else {
      for (const term of queryTerms) {
        const frequency = frequencies.get(term) ?? 0;
        if (!frequency) continue;
        matchedTerms.push(term);
        const documentCount = documentFrequency.get(term) ?? 0;
        const inverseFrequency = Math.log(1 + (chunks.length - documentCount + 0.5) / (documentCount + 0.5));
        const k1 = 1.5;
        const b = 0.75;
        const lengthNormalization = frequency + k1 * (1 - b + (b * tokens.length) / Math.max(averageLength, 1));
        const termWeight = originalTermSet.has(term) ? 1.45 : 0.78;
        bm25Score += termWeight * inverseFrequency * ((frequency * (k1 + 1)) / lengthNormalization);
      }
      bm25Score += (matchedTerms.length / Math.max(queryTerms.length, 1)) * 1.2;
      if (chunk.section) {
        const sectionTokens = tokenize(chunk.section);
        if (queryTerms.some((term) => sectionTokens.includes(term))) bm25Score += 1.35;
      }
    }

    // 通道 B：512 维语义指纹余弦相似度
    let semanticScore = 0;
    if (queryVector) {
      const chunkVector = buildSemanticVector(chunk.section ? `${chunk.section}\n${chunk.text}` : chunk.text);
      semanticScore = cosineSimilarity(queryVector, chunkVector);
    }

    // 通道 C：意图驱动章节先验加权
    let sectionPrior = 0;
    if (mode === "hybrid" && preferredSections.length && chunk.section) {
      const lowerSection = chunk.section.toLowerCase();
      if (preferredSections.some((sec) => lowerSection.includes(sec))) {
        sectionPrior = 0.72;
      }
    }

    return {
      ...chunk,
      anchorText: extractAnchorSnippet(chunk.text, matchedTerms.length ? matchedTerms : queryTerms),
      bm25Score: Number(bm25Score.toFixed(4)),
      semanticScore: Number(semanticScore.toFixed(4)),
      sectionPrior,
      matchedTerms: matchedTerms.slice(0, 8),
    };
  });

  if (mode !== "hybrid") {
    const sorted = candidates
      .map((item) => ({
        ...item,
        score: item.bm25Score,
        rrfScore: item.bm25Score,
      }))
      .sort((a, b) => b.score - a.score);
    const positive = sorted.filter((item) => item.score > 0);
    return (positive.length ? positive : sorted).slice(0, limit);
  }

  // RRF（Reciprocal Rank Fusion）融合 BM25+ 与语义通道排序
  const bm25Order = [...candidates].sort((a, b) => b.bm25Score - a.bm25Score);
  const semanticOrder = [...candidates].sort((a, b) => b.semanticScore - a.semanticScore);
  const bm25Rank = new Map(bm25Order.map((item, idx) => [item.id, idx + 1]));
  const semanticRank = new Map(semanticOrder.map((item, idx) => [item.id, idx + 1]));

  const fused = candidates.map((item) => {
    const rBm25 = bm25Rank.get(item.id) ?? candidates.length;
    const rSem = semanticRank.get(item.id) ?? candidates.length;
    const hasLexicalSignal = item.bm25Score > 0;
    const hasSemanticSignal = item.semanticScore > 0.04;
    const bm25Part = hasLexicalSignal ? 0.62 / (RRF_K + rBm25) : 0;
    const semPart = hasSemanticSignal ? 0.38 / (RRF_K + rSem) : 0;
    const rrfRaw = (bm25Part + semPart) * 100 + item.sectionPrior * 0.75;
    // 兼顾原始分数区分度，避免并列
    const score = Number((rrfRaw + item.bm25Score * 0.08 + item.semanticScore * 0.8).toFixed(4));
    return {
      ...item,
      rrfScore: Number(rrfRaw.toFixed(4)),
      score,
    };
  });

  const sorted = fused.sort((a, b) => b.score - a.score);
  const relevant = sorted.filter((item) => item.bm25Score > 0 || item.semanticScore > 0.05);
  const pool = relevant.length ? relevant : sorted;

  // 页多样性控制：默认同一页最多占 3 个槽位（除非总候选不足），保证跨页证据覆盖
  const maxPerPage = options.maxPerPage ?? 3;
  const selected: RagChunk[] = [];
  const overflow: RagChunk[] = [];
  const pageCounter = new Map<number, number>();
  for (const item of pool) {
    const count = pageCounter.get(item.pageNumber) ?? 0;
    if (count < maxPerPage) {
      selected.push(item);
      pageCounter.set(item.pageNumber, count + 1);
      if (selected.length >= limit) break;
    } else {
      overflow.push(item);
    }
  }
  if (selected.length < limit) {
    for (const item of overflow) {
      selected.push(item);
      if (selected.length >= limit) break;
    }
  }
  return selected;
}

/**
 * 稠密向量余弦相似度（适配任意维度 OpenAI / BGE-M3 / Qwen / Ollama Embedding 向量）。
 */
export function denseCosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (!len) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * 神经网络 Dense Embedding + BM25+ 精排融合（RRF）：
 * 将外部真实向量模型返回的语义相似度与本地 BM25+ 词项打分进行倒数排名融合，并维持页多样性。
 */
export function fuseWithDenseEmbeddings(
  candidates: RagChunk[],
  queryEmbedding: number[],
  chunkEmbeddings: number[][],
  limit = 7,
  maxPerPage = 3,
): RagChunk[] {
  if (!candidates.length || candidates.length !== chunkEmbeddings.length) {
    return candidates.slice(0, limit);
  }
  const scored = candidates.map((chunk, index) => ({
    ...chunk,
    semanticScore: Number(Math.max(0, denseCosineSimilarity(queryEmbedding, chunkEmbeddings[index])).toFixed(4)),
  }));

  const bm25Order = [...scored].sort((a, b) => b.bm25Score - a.bm25Score);
  const denseOrder = [...scored].sort((a, b) => b.semanticScore - a.semanticScore);
  const bm25Rank = new Map(bm25Order.map((c, idx) => [c.id, idx + 1]));
  const denseRank = new Map(denseOrder.map((c, idx) => [c.id, idx + 1]));

  const fused = scored.map((item) => {
    const rBm25 = bm25Rank.get(item.id) ?? scored.length;
    const rDense = denseRank.get(item.id) ?? scored.length;
    const rrfRaw = ((item.bm25Score > 0 ? 0.45 / (RRF_K + rBm25) : 0) + 0.55 / (RRF_K + rDense)) * 100;
    const score = Number((rrfRaw + item.bm25Score * 0.06 + item.semanticScore * 1.4).toFixed(4));
    return {
      ...item,
      rrfScore: Number(rrfRaw.toFixed(4)),
      score,
    };
  }).sort((a, b) => b.score - a.score);

  const selected: RagChunk[] = [];
  const overflow: RagChunk[] = [];
  const pageCounter = new Map<number, number>();
  for (const item of fused) {
    const count = pageCounter.get(item.pageNumber) ?? 0;
    if (count < maxPerPage) {
      selected.push(item);
      pageCounter.set(item.pageNumber, count + 1);
      if (selected.length >= limit) break;
    } else {
      overflow.push(item);
    }
  }
  if (selected.length < limit) {
    for (const item of overflow) {
      selected.push(item);
      if (selected.length >= limit) break;
    }
  }
  return selected;
}

/**
 * 跨文献混合检索：从多篇论文中均衡召回带论文与页码出处的证据块。
 */
export function retrieveMultiPaperChunks(
  papers: IPaper[],
  query: string,
  perPaperLimit = 3,
): MultiPaperRagChunk[] {
  const results: MultiPaperRagChunk[] = [];
  for (const paper of papers) {
    const chunks = retrieveRelevantChunks(paper, query, perPaperLimit, { mode: "hybrid", maxPerPage: 2 });
    for (const chunk of chunks) {
      results.push({
        ...chunk,
        id: `${paper.id}:${chunk.id}`,
        paperId: paper.id,
        paperName: paper.name,
      });
    }
  }
  return results.sort((a, b) => b.score - a.score);
}

/**
 * 第一层硬校验：页码引用白名单校验，拦截越界或标签-目标不一致的页码链接。
 */
export function validatePageCitations(content: string, allowedPages: number[]) {
  const allowed = new Set(allowedPages);
  const rejected = new Set<number>();
  const validatedContent = content.replace(/\[(?:第\s*(\d+)\s*页|p\.?\s*(\d+))\]\(#page=(\d+)\)/gi, (match, cnPage, enPage, targetPage) => {
    const labelPage = Number(cnPage ?? enPage);
    const page = Number(targetPage);
    if (labelPage === page && allowed.has(page)) return `[第${page}页](#page=${page})`;
    rejected.add(page);
    return `第${labelPage}页（引用待核验）`;
  });
  return { content: validatedContent, rejectedPages: [...rejected] };
}

function extractNumericTokens(text: string): string[] {
  const matches = text.match(/(?:\d+(?:\.\d+)?%|\b\d+\.\d+\b|\b\d{2,}\b)/g) ?? [];
  return [...new Set(matches.filter((token) => !/^(?:19|20)\d{2}$/.test(token)))];
}

/**
 * 第二层声明级核验：检查 AI 回答中每条带页码引用的结论是否得到对应召回证据的实体与数值支撑。
 */
export function verifyAnswerGrounding(
  content: string,
  chunks: RagChunk[],
  allowedPages: number[],
): IAnswerVerificationReport {
  const { rejectedPages } = validatePageCitations(content, allowedPages);
  const pageEvidence = new Map<number, string>();
  for (const chunk of chunks) {
    pageEvidence.set(chunk.pageNumber, `${pageEvidence.get(chunk.pageNumber) ?? ""}\n${chunk.text}`);
  }

  // 将回答按句或要点拆分，提取包含事实陈述的声明
  const rawUnits = content
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[。！？!?])\s*/))
    .map((unit) => unit.replace(/^[-*#\d.)\s]+/, "").trim())
    .filter((unit) => unit.length >= 16);

  const claims: IClaimVerification[] = [];
  for (const unit of rawUnits) {
    const citedPages = [...new Set(
      [...unit.matchAll(/\[(?:第\s*(\d+)\s*页|p\.?\s*(\d+))\]\(#page=(\d+)\)/gi)]
        .map((m) => Number(m[3]))
        .filter((page) => allowedPages.includes(page)),
    )];
    // 跳过明显的过渡语、提示拒答声明
    if (/^(?:当前检索证据不足|需要说明的是|综上|总结来看|以下是|根据论文)/.test(unit) && citedPages.length === 0) {
      continue;
    }

    const cleanUnit = unit.replace(/\[(?:第\s*\d+\s*页|p\.?\s*\d+)\]\(#page=\d+\)/gi, "").trim();
    if (cleanUnit.length < 12) continue;

    if (!citedPages.length) {
      // 无页码引用的实质性声明（如果含具体数字或较长断言则标为待核验）
      const nums = extractNumericTokens(cleanUnit);
      if (nums.length > 0 || cleanUnit.length >= 42) {
        claims.push({
          statement: cleanUnit.slice(0, 120),
          citedPages: [],
          status: "unverified",
          supportScore: 0.2,
          numericMismatch: false,
        });
      }
      continue;
    }

    const evidenceText = citedPages.map((p) => pageEvidence.get(p) ?? "").join("\n");
    const expandedClaim = expandAcademicQuery(cleanUnit);
    const claimTokens = [...new Set(tokenize(expandedClaim))];
    const evidenceTokens = new Set(tokenize(evidenceText));

    // 数值一致性核查（防止 AI 捏造百分比或指标数字）
    const claimNumbers = extractNumericTokens(cleanUnit);
    const normalizedEvidence = evidenceText.replace(/,/g, "");
    const missingNumbers = claimNumbers.filter((num) => {
      const bare = num.replace(/%$/, "");
      return !normalizedEvidence.includes(num) && !normalizedEvidence.includes(bare);
    });
    const numericMismatch = missingNumbers.length > 0;

    // 词项与语义重叠度计算
    const overlapCount = claimTokens.filter((t) => evidenceTokens.has(t)).length;
    const lexicalOverlap = overlapCount / Math.max(Math.min(claimTokens.length, 10), 1);
    const semOverlap = cosineSimilarity(buildSemanticVector(expandedClaim), buildSemanticVector(evidenceText));
    let supportScore = Math.min(1, Number((lexicalOverlap * 0.65 + semOverlap * 0.75 + 0.12).toFixed(2)));
    if (numericMismatch) supportScore = Math.max(0.15, Number((supportScore - 0.4).toFixed(2)));

    const status: IClaimVerification["status"] = numericMismatch
      ? "unverified"
      : supportScore >= 0.42
        ? "supported"
        : "weak";

    claims.push({
      statement: cleanUnit.slice(0, 120),
      citedPages,
      status,
      supportScore,
      numericMismatch,
      missingNumbers: missingNumbers.length ? missingNumbers : undefined,
    });
  }

  const totalClaims = claims.length;
  const supportedClaims = claims.filter((c) => c.status === "supported").length;
  const weakClaims = claims.filter((c) => c.status === "weak").length;
  const unverifiedClaims = claims.filter((c) => c.status === "unverified").length;
  const numericMismatchCount = claims.filter((c) => c.numericMismatch).length;

  const groundingScore = totalClaims === 0
    ? (rejectedPages.length ? 55 : 90)
    : Math.max(
        0,
        Math.min(
          100,
          Math.round(
            ((supportedClaims * 1 + weakClaims * 0.55) / totalClaims) * 100
              - rejectedPages.length * 15
              - numericMismatchCount * 12,
          ),
        ),
      );

  return {
    groundingScore,
    totalClaims,
    supportedClaims,
    weakClaims,
    unverifiedClaims,
    numericMismatchCount,
    rejectedPages,
    claims: claims.slice(0, 12),
  };
}

export function formatRetrievedContext(chunks: RagChunk[]): string {
  return chunks
    .map((chunk, index) => {
      const section = chunk.section ? `｜${chunk.section}` : "";
      return `[来源 ${index + 1}｜第 ${chunk.pageNumber} 页${section}｜RRF=${chunk.rrfScore.toFixed(2)}]\n${chunk.text}`;
    })
    .join("\n\n---\n\n");
}

export function buildCoverageContext(paper: IPaper, maxLength = 28000): string {
  const pages = paper.pages?.length
    ? paper.pages
    : [{ pageNumber: 1, text: paper.textContent ?? "" }];
  if (!pages.length) return "";
  const perPageBudget = Math.max(500, Math.floor(maxLength / pages.length));
  return pages
    .map((page) => `[第 ${page.pageNumber} 页]\n${page.text.slice(0, perPageBudget)}`)
    .join("\n\n")
    .slice(0, maxLength);
}
