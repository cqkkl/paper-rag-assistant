import { useEffect, useRef, useState } from "react";
import {
  Activity, AlertTriangle, Bot, CheckCircle2, ChevronRight, Compass, FileSearch,
  MessageCircle, Send, ShieldAlert, ShieldCheck, StickyNote, Trash2, User,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MarkdownContent } from "@/components/MarkdownContent";
import { usePaper } from "@/contexts/PaperContext";
import { callDeepSeek, prepareChatRequest } from "@/lib/deepseek";
import { validatePageCitations, verifyAnswerGrounding } from "@/lib/rag";
import { hasApiKey } from "@/lib/apiKeyStore";
import { cn } from "@/lib/utils";
import type { IChatCitation, IChatMessage } from "@/lib/types";
import { toast } from "sonner";

export function ResearchChatTab() {
  const { activePaper, pendingQuestion, clearPendingQuestion, updatePaper, openEvidence } = usePaper();
  const [messages, setMessages] = useState<IChatMessage[]>(activePaper?.chatMessages ?? []);
  const [inputValue, setInputValue] = useState(() => pendingQuestion ?? "");
  const [isLoading, setIsLoading] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages]);

  // 自动接收从双语 PDF 划词发送过来的提问
  useEffect(() => {
    if (!pendingQuestion) return;
    const timer = window.setTimeout(() => {
      setInputValue(pendingQuestion);
      clearPendingQuestion();
      inputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [pendingQuestion, clearPendingQuestion]);

  if (!activePaper) {
    return (
      <div className="flex h-full items-center justify-center">
        <Card className="max-w-md text-center">
          <CardHeader>
            <MessageCircle className="mx-auto mb-3 h-10 w-10 text-muted-foreground/30" />
            <CardTitle>文献问答</CardTitle>
            <CardDescription>意图路由 + 混合 RRF 检索 + 声明级证据核验，点击证据卡直达原文段落。</CardDescription>
          </CardHeader>
          <CardContent><p className="text-sm text-muted-foreground">上传文献或载入双栏评审样例后即可开始提问</p></CardContent>
        </Card>
      </div>
    );
  }

  const handleSend = async () => {
    const question = inputValue.trim();
    if (!question || !activePaper.textContent || isLoading) return;
    if (!hasApiKey()) {
      toast.error("请先在左侧「模型与 API 设置」中配置 AI 服务（支持 DeepSeek / 百炼 / 硅基流动 / 本地 Ollama）");
      return;
    }

    const history = messages;
    const userMessage: IChatMessage = {
      id: crypto.randomUUID(), role: "user", content: question, timestamp: Date.now(),
    };
    const assistantId = crypto.randomUUID();
    const pending: IChatMessage[] = [
      ...history,
      userMessage,
      { id: assistantId, role: "assistant", content: "", timestamp: Date.now() },
    ];
    setMessages(pending);
    setInputValue("");
    setIsLoading(true);

    try {
      const prepared = await prepareChatRequest(activePaper, question, history);
      const seenEvidence = new Set<string>();
      const citations: IChatCitation[] = prepared.chunks.flatMap((chunk) => {
        const excerpt = chunk.text.replace(/\s+/g, " ").trim().slice(0, 240);
        const key = `${chunk.pageNumber}:${excerpt}`;
        if (!excerpt || seenEvidence.has(key)) return [];
        seenEvidence.add(key);
        return [{
          chunkId: chunk.id,
          pageNumber: chunk.pageNumber,
          section: chunk.section,
          excerpt,
          anchorText: chunk.anchorText,
          score: chunk.score,
          bm25Score: chunk.bm25Score,
          semanticScore: chunk.semanticScore,
          rrfScore: chunk.rrfScore,
          matchedTerms: chunk.matchedTerms,
        }];
      }).slice(0, 5);

      const pendingWithEvidence = pending.map((message) =>
        message.id === assistantId ? { ...message, citations, trace: prepared.trace } : message,
      );
      setMessages(pendingWithEvidence);

      const fullText = await callDeepSeek(prepared.messages, (chunk) => {
        setMessages((current) => current.map((message) =>
          message.id === assistantId ? { ...message, content: message.content + chunk } : message,
        ));
      });

      const allowedPages = prepared.chunks.map((chunk) => chunk.pageNumber);
      const validated = validatePageCitations(fullText, allowedPages);
      const verification = verifyAnswerGrounding(validated.content, prepared.chunks, allowedPages);

      const warnings: string[] = [];
      if (validated.rejectedPages.length) {
        warnings.push(`已拦截 ${validated.rejectedPages.length} 个不在本轮白名单内的越界页码引用`);
      }
      if (verification.numericMismatchCount > 0) {
        warnings.push(`发现 ${verification.numericMismatchCount} 处数值在对应证据片段中未直接出现，请点击证据卡人工核对`);
      }

      const completed = pendingWithEvidence.map((message) =>
        message.id === assistantId ? {
          ...message,
          content: validated.content,
          citationWarning: warnings.length ? `${warnings.join("；")}。` : undefined,
          trace: {
            ...prepared.trace,
            verification,
          },
        } : message,
      );
      setMessages(completed);
      updatePaper(activePaper.id, { chatMessages: completed });
    } catch (error) {
      console.error("问答失败:", error);
      const errMsg = error instanceof Error ? error.message : "请检查模型配置与网络后重试";
      const failed = pending.map((message) =>
        message.id === assistantId
          ? { ...message, content: `抱歉，回答失败：${errMsg}` }
          : message,
      );
      setMessages(failed);
      updatePaper(activePaper.id, { chatMessages: failed });
      toast.error("回答失败，请检查模型配置与网络");
    } finally {
      setIsLoading(false);
    }
  };

  const saveAnswerToNotes = (message: IChatMessage, index: number) => {
    const prevUser = messages[index - 1]?.role === "user" ? messages[index - 1].content : "文献问答摘录";
    const block = `\n\n### 问答摘录：${prevUser}\n\n${message.content}\n`;
    updatePaper(activePaper.id, { notes: `${activePaper.notes ?? ""}${block}`.trim() });
    toast.success("已将本条带引用回答存入研读笔记");
  };

  const groundingBadgeTone = (score: number) => {
    if (score >= 80) return "border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200";
    if (score >= 55) return "border-amber-300 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200";
    return "border-rose-300 bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200";
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">可解释证据溯源问答</h2>
          <p className="text-xs text-muted-foreground">意图路由 → Hybrid-RRF 混合检索 → 页码白名单与声明级核验 → 点击证据卡精准高亮原版 PDF 段落。</p>
        </div>
        {messages.length > 0 && (
          <Button variant="ghost" size="sm" onClick={() => {
            setMessages([]);
            updatePaper(activePaper.id, { chatMessages: [] });
          }}>
            <Trash2 className="mr-1 h-3.5 w-3.5" />清空
          </Button>
        )}
      </div>

      {activePaper.demo && (
        <div className="flex items-start gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          当前为离线双栏评审样例：可直接展开下方「证据链路透视」查看意图路由、RRF 分数与声明核验，并点击证据卡体验原版 PDF 段落级精准高亮定位。
        </div>
      )}

      <div className="min-h-[320px] space-y-4 rounded-lg border bg-card p-3 sm:p-4">
        {messages.length === 0 ? (
          <div className="py-10 text-center">
            <MessageCircle className="mx-auto mb-3 h-10 w-10 text-muted-foreground/30" />
            <p className="mb-3 text-sm text-muted-foreground">试试以下高价值科研提问（自动触发对应意图路由）</p>
            <div className="mx-auto flex max-w-2xl flex-wrap justify-center gap-2">
              {[
                "这篇论文的核心创新与方法架构是什么？",
                "实验对比和消融结果支持哪些核心结论？",
                "作者明确指出了哪些局限性与可复现性风险？",
              ].map((question) => (
                <Button key={question} variant="outline" size="sm" onClick={() => setInputValue(question)}>{question}</Button>
              ))}
            </div>
          </div>
        ) : messages.map((message, msgIndex) => (
          <div key={message.id} className={cn("flex gap-3", message.role === "user" ? "justify-end" : "justify-start")}>
            {message.role === "assistant" && (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Bot className="h-4 w-4" /></div>
            )}
            <div className={cn("max-w-[90%] rounded-xl px-4 py-3 sm:max-w-[82%]", message.role === "user" ? "bg-primary text-primary-foreground" : "border bg-muted/40")}>
              {message.role === "assistant" ? (
                <>
                  {/* 意图路由与可信核验徽章栏 */}
                  {message.trace && (
                    <div className="mb-2.5 flex flex-wrap items-center gap-1.5 border-b border-border/60 pb-2">
                      <Badge variant="outline" className="gap-1 bg-background text-[11px] font-medium">
                        <Compass className="h-3 w-3 text-primary" />
                        {message.trace.intent.label}
                      </Badge>
                      <Badge variant="secondary" className="text-[11px] font-normal">
                        {message.trace.retrievalMode === "dense-hybrid-rrf" ? "Dense+BM25 RRF" : "Hybrid-RRF"} · {message.trace.latencyMs}ms
                      </Badge>
                      {message.trace.verification && (
                        <Badge variant="outline" className={cn("gap-1 text-[11px] font-medium", groundingBadgeTone(message.trace.verification.groundingScore))}>
                          {message.trace.verification.groundingScore >= 80
                            ? <CheckCircle2 className="h-3 w-3" />
                            : <AlertTriangle className="h-3 w-3" />}
                          证据支撑度 {message.trace.verification.groundingScore}%
                          {message.trace.verification.totalClaims > 0 && ` (${message.trace.verification.supportedClaims}/${message.trace.verification.totalClaims})`}
                        </Badge>
                      )}
                      {message.trace.intent.guardrailTriggered && (
                        <Badge variant="outline" className="gap-1 border-rose-300 bg-rose-50 text-[11px] text-rose-700">
                          <ShieldAlert className="h-3 w-3" />安全护栏已激活
                        </Badge>
                      )}
                      {message.content && !isLoading && (
                        <button
                          type="button"
                          onClick={() => saveAnswerToNotes(message, msgIndex)}
                          className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                          title="将此回答存入研读笔记"
                        >
                          <StickyNote className="h-3 w-3" />存入笔记
                        </button>
                      )}
                    </div>
                  )}

                  <MarkdownContent className="text-sm leading-relaxed">{message.content}</MarkdownContent>

                  {message.citationWarning && (
                    <p className="mt-3 flex items-start gap-2 rounded-md border border-amber-300/70 bg-amber-50 px-2.5 py-2 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{message.citationWarning}</span>
                    </p>
                  )}

                  {/* 可展开的证据链路透视面板（Trace Inspector） */}
                  {message.trace && (
                    <details className="mt-3 rounded-lg border border-border/70 bg-background/70 px-3 py-2 text-xs">
                      <summary className="flex cursor-pointer select-none items-center gap-1.5 font-medium text-foreground/85">
                        <Activity className="h-3.5 w-3.5 text-primary" />
                        证据链路透视（意图路由 · 混合检索 · 声明核验）
                      </summary>
                      <div className="mt-2.5 space-y-2.5 border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
                        <div className="grid gap-1.5 sm:grid-cols-2">
                          <div><span className="font-medium text-foreground">意图分类：</span>{message.trace.intent.label}（Top-{message.trace.intent.topK}）</div>
                          <div><span className="font-medium text-foreground">页码白名单：</span>{message.trace.allowedPages.length ? message.trace.allowedPages.map((p) => `P.${p}`).join(" / ") : "无"}</div>
                          <div className="sm:col-span-2">
                            <span className="font-medium text-foreground">检索语义通道：</span>
                            {message.trace.retrievalMode === "dense-hybrid-rrf"
                              ? `真神经网络 Dense Embedding（${message.trace.embeddingModelUsed}）+ 词干 BM25+ RRF 精排`
                              : "本地 512 维语义指纹 + 词干 BM25+ RRF（配置 Embedding 模型后自动升级）"}
                          </div>
                          {message.trace.intent.usedConversationContext && (
                            <div className="sm:col-span-2 text-primary">已自动融合上一轮对话语义锚点，解决多轮短追问指代问题。</div>
                          )}
                          {message.trace.rewrittenQuery && (
                            <div className="sm:col-span-2"><span className="font-medium text-foreground">跨语言模型改写词：</span>{message.trace.rewrittenQuery}</div>
                          )}
                          <div className="sm:col-span-2 truncate" title={message.trace.expandedQuery}>
                            <span className="font-medium text-foreground">双语词表扩展：</span>{message.trace.expandedQuery}
                          </div>
                        </div>

                        {message.trace.verification && message.trace.verification.claims.length > 0 && (
                          <div className="space-y-1.5 border-t border-border/50 pt-2">
                            <p className="font-medium text-foreground">声明级事实验证（逐句支撑度与数值核查）：</p>
                            {message.trace.verification.claims.map((claim, cIdx) => (
                              <div key={cIdx} className="flex items-start justify-between gap-2 rounded border bg-muted/30 px-2 py-1.5">
                                <span className="min-w-0 flex-1 text-foreground/85">
                                  {claim.statement}
                                  {claim.numericMismatch && claim.missingNumbers?.length && (
                                    <span className="ml-1.5 text-rose-600">（数值未在证据中直接命中：{claim.missingNumbers.join(", ")}）</span>
                                  )}
                                </span>
                                <span className={cn(
                                  "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium",
                                  claim.status === "supported"
                                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                                    : claim.status === "weak"
                                      ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
                                      : "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200",
                                )}>
                                  {claim.status === "supported" ? "已支撑" : claim.status === "weak" ? "弱支撑" : "待核验"} · {Math.round(claim.supportScore * 100)}%
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </details>
                  )}

                  {/* 富证据卡列表（支持直达原版 PDF 精准段落坐标框） */}
                  {message.citations && message.citations.length > 0 && (
                    <details className="mt-3 border-t border-border/70 pt-3" open={message.demo || undefined}>
                      <summary className="cursor-pointer select-none text-xs font-medium text-foreground/80">
                        可溯源原文证据卡 · {message.citations.length} 条（点击直达 PDF 对应段落高亮）
                      </summary>
                      <div className="mt-2 space-y-2">
                        {message.citations.map((citation, index) => (
                          <button
                            type="button"
                            key={`${citation.pageNumber}-${index}`}
                            className="group flex w-full gap-2 rounded-md border bg-background/85 p-2.5 text-left transition-colors hover:border-primary/50 hover:bg-primary/5"
                            onClick={() => openEvidence(citation.pageNumber, {
                              anchorText: citation.anchorText,
                              excerpt: citation.excerpt,
                            })}
                          >
                            <FileSearch className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center justify-between gap-1">
                                <span className="text-xs font-semibold text-foreground">
                                  第 {citation.pageNumber} 页{citation.section ? ` · ${citation.section}` : ""}
                                </span>
                                {(citation.rrfScore !== undefined || citation.semanticScore !== undefined) && (
                                  <span className="font-mono text-[10px] text-muted-foreground">
                                    RRF {(citation.rrfScore ?? citation.score).toFixed(2)}
                                    {citation.bm25Score !== undefined ? ` | BM25 ${citation.bm25Score.toFixed(1)}` : ""}
                                    {citation.semanticScore !== undefined ? ` | Sem ${(citation.semanticScore * 100).toFixed(0)}%` : ""}
                                  </span>
                                )}
                              </span>
                              <span className="mt-1 line-clamp-3 block text-[11px] leading-5 text-muted-foreground">{citation.excerpt}</span>
                              {citation.matchedTerms && citation.matchedTerms.length > 0 && (
                                <span className="mt-1.5 flex flex-wrap gap-1">
                                  {citation.matchedTerms.slice(0, 5).map((term) => (
                                    <span key={term} className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
                                      {term}
                                    </span>
                                  ))}
                                </span>
                              )}
                            </span>
                            <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                          </button>
                        ))}
                      </div>
                    </details>
                  )}
                </>
              ) : <p className="whitespace-pre-line text-sm leading-relaxed">{message.content}</p>}
              {message.role === "assistant" && isLoading && message.id === messages.at(-1)?.id && (
                <span className="inline-block h-4 w-2 animate-pulse bg-foreground/60" />
              )}
            </div>
            {message.role === "user" && (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10"><User className="h-4 w-4 text-primary" /></div>
            )}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      <div className="sticky bottom-0 flex gap-2 border-t bg-background py-3">
        <Input
          ref={inputRef}
          placeholder="针对这篇论文提问，支持中英跨语言检索与多轮追问…"
          value={inputValue}
          onChange={(event) => setInputValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) void handleSend();
          }}
          disabled={activePaper.status !== "ready" || isLoading}
        />
        <Button size="icon" onClick={() => void handleSend()} disabled={!inputValue.trim() || isLoading} aria-label="发送问题">
          <Send className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
