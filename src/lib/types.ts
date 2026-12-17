export type PaperBlockKind = "title" | "heading" | "paragraph" | "list" | "caption" | "metadata" | "equation";

/**
 * PDF 文本版面启发式规则版本号；升级后自动触发已存文献的一次性重解析。
 */
export const PAPER_LAYOUT_VERSION = 3;

export interface IPaperTextBlock {
  id: string;
  kind: PaperBlockKind;
  text: string;
  start: number;
  end: number;
}

export interface IPaperPage {
  pageNumber: number;
  text: string;
  blocks?: IPaperTextBlock[];
  layoutVersion?: number;
}

export interface IPaperOutlineItem {
  title: string;
  pageNumber: number;
  level: number;
}

export interface IPaperFigureIndex {
  id: string;
  kind: "figure" | "table" | "equation";
  label: string;
  caption: string;
  pageNumber: number;
}

export type TextQuality = "good" | "low" | "scanned";

export interface IPaperHighlight {
  id: string;
  pageNumber: number;
  start: number;
  end: number;
  text: string;
  color: "yellow" | "green" | "blue" | "pink";
  createdAt: number;
}

export interface IChatCitation {
  chunkId?: string;
  pageNumber: number;
  section?: string;
  excerpt: string;
  /** 用于在原版 PDF 中精准匹配并高亮对应文本区域的锚点句 */
  anchorText?: string;
  score: number;
  bm25Score?: number;
  semanticScore?: number;
  rrfScore?: number;
  matchedTerms?: string[];
  /** 多文献检索场景下的来源文献信息 */
  paperId?: string;
  paperName?: string;
}

export type QueryIntentType =
  | "evidence_fact"
  | "method_architecture"
  | "comparison_ablation"
  | "limitation_critique"
  | "terminology_formula"
  | "overview_summary";

export interface IQueryIntent {
  type: QueryIntentType;
  label: string;
  confidence: number;
  topK: number;
  preferredSections: string[];
  guardrailTriggered: boolean;
  guardrailReason?: string;
  resolvedQuery: string;
  usedConversationContext: boolean;
}

export interface IClaimVerification {
  statement: string;
  citedPages: number[];
  status: "supported" | "weak" | "unverified";
  supportScore: number;
  numericMismatch: boolean;
  missingNumbers?: string[];
}

export interface IAnswerVerificationReport {
  groundingScore: number;
  totalClaims: number;
  supportedClaims: number;
  weakClaims: number;
  unverifiedClaims: number;
  numericMismatchCount: number;
  rejectedPages: number[];
  claims: IClaimVerification[];
}

export interface IRetrievalTrace {
  intent: IQueryIntent;
  retrievalMode: "dense-hybrid-rrf" | "hybrid-rrf" | "bm25" | "literal";
  embeddingModelUsed?: string;
  originalQuery: string;
  expandedQuery: string;
  rewrittenQuery?: string;
  allowedPages: number[];
  candidateCount: number;
  latencyMs: number;
  verification?: IAnswerVerificationReport;
}

export interface IEvidenceFocusTarget {
  pageNumber: number;
  excerpt?: string;
  anchorText?: string;
  nonce: number;
}

export interface ILayoutTranslationCache {
  version: number;
  sourceKey: string;
  regions: Record<string, string>;
  previous?: { version: number; sourceKey: string; regions: Record<string, string> };
  history?: Array<{ version: number; sourceKey: string; regions: Record<string, string> }>;
}

export type AiProviderId = "deepseek" | "qwen" | "siliconflow" | "openai" | "ollama" | "custom";

export interface IAiProviderConfig {
  providerId: AiProviderId;
  baseUrl: string;
  model: string;
  visionModel?: string;
  embeddingModel?: string;
  requiresKey: boolean;
}

// 文献类型定义
export interface IPaper {
  id: string;
  name: string;
  size: number;
  uploadTime: number;
  status: "uploading" | "parsing" | "ready" | "error";
  progress?: number;
  errorMessage?: string;
  textContent?: string;
  pageCount?: number;
  pages?: IPaperPage[];
  outline?: IPaperOutlineItem[];
  figures?: IPaperFigureIndex[];
  textQuality?: TextQuality;
  fileBlob?: Blob;
  fileUrl?: string;
  chatMessages?: IChatMessage[];
  notes?: string;
  aiSummary?: string;
  aiExtractedAbstract?: string;
  translations?: Record<number, string>;
  translationGlossary?: string;
  layoutTranslations?: Record<number, ILayoutTranslationCache>;
  pdfHighlights?: Array<{ id: string; pageNumber: number; text: string; rects: Array<{ x: number; y: number; width: number; height: number }> }>;
  translationClips?: Array<{ id: string; pageNumber: number; source: string; translation: string; target: "zh" | "en"; createdAt: number }>;
  highlights?: IPaperHighlight[];
  demo?: boolean;
  demoVersion?: number;
}

export interface IChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: number;
  citations?: IChatCitation[];
  citationWarning?: string;
  trace?: IRetrievalTrace;
  demo?: boolean;
}
