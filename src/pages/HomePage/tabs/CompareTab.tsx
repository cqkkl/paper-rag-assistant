import { useMemo, useState } from "react";
import { Check, ChevronRight, Copy, Download, FileSearch, GitCompareArrows, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MarkdownContent } from "@/components/MarkdownContent";
import { usePaper } from "@/contexts/PaperContext";
import { callDeepSeek, buildComparisonPrompt } from "@/lib/deepseek";
import type { MultiPaperRagChunk } from "@/lib/rag";
import { hasApiKey } from "@/lib/apiKeyStore";
import { toast } from "sonner";

const COMPARE_STORAGE_KEY = "paper-rag-assistant:last-comparison";

interface StoredComparison {
  paperNames: string[];
  focusQuestion: string;
  result: string;
  updatedAt: number;
}

function loadStoredComparison(): StoredComparison | null {
  try {
    const raw = localStorage.getItem(COMPARE_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredComparison) : null;
  } catch {
    return null;
  }
}

export function CompareTab() {
  const { papers, openEvidence } = usePaper();
  const readyPapers = useMemo(() => papers.filter((paper) => paper.status === "ready"), [papers]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [focusQuestion, setFocusQuestion] = useState(() => loadStoredComparison()?.focusQuestion ?? "");
  const [result, setResult] = useState(() => loadStoredComparison()?.result ?? "");
  const [evidences, setEvidences] = useState<MultiPaperRagChunk[]>([]);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const selected = readyPapers.filter((paper) => selectedIds.includes(paper.id));

  const togglePaper = (id: string, checked: boolean) => {
    setSelectedIds((current) => {
      if (!checked) return current.filter((item) => item !== id);
      if (current.length >= 5) {
        toast.info("一次最多对比 5 篇文献");
        return current;
      }
      return [...current, id];
    });
  };

  const generateComparison = async () => {
    if (selected.length < 2) {
      toast.error("请至少选择两篇文献");
      return;
    }
    if (!hasApiKey()) {
      toast.error("请先在左侧「模型与 API 设置」中配置 AI 服务");
      return;
    }
    setLoading(true);
    setResult("");
    try {
      const { messages, chunks } = buildComparisonPrompt(selected, focusQuestion);
      setEvidences(chunks);
      const fullText = await callDeepSeek(messages, (chunk) => {
        setResult((current) => current + chunk);
      });
      setResult(fullText);
      try {
        localStorage.setItem(COMPARE_STORAGE_KEY, JSON.stringify({
          paperNames: selected.map((p) => p.name),
          focusQuestion,
          result: fullText,
          updatedAt: Date.now(),
        }));
      } catch {
        // 忽略存储配额限制
      }
      toast.success("证据驱动的多文献横向对比已完成并自动保存");
    } catch (error) {
      console.error("文献对比失败:", error);
      toast.error("对比失败，请检查模型配置与网络");
    } finally {
      setLoading(false);
    }
  };

  const copyReport = async () => {
    if (!result) return;
    await navigator.clipboard.writeText(result);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
    toast.success("对比报告已复制");
  };

  const exportReport = () => {
    if (!result) return;
    const url = URL.createObjectURL(new Blob([result], { type: "text/markdown;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `EvidenceTrace_多文献对比报告.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h2 className="text-lg font-semibold">跨文献证据驱动对比</h2>
        <p className="text-sm text-muted-foreground">选择 2–5 篇论文，通过跨文献 Hybrid-RRF 检索召回各篇核心证据片段，生成带文献页码出处的横向对比矩阵。</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><GitCompareArrows className="h-4 w-4" />选择文献与对比焦点</CardTitle>
          <CardDescription>已选择 {selected.length} 篇（可留空焦点生成全维度对比表，或指定专题进行跨文献联合问答）</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {readyPapers.length < 2 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">至少上传或载入两篇论文后即可开启跨文献对比。</p>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {readyPapers.map((paper) => (
                <div key={paper.id} className="flex items-start gap-3 rounded-lg border p-3">
                  <Checkbox
                    id={`compare-${paper.id}`}
                    checked={selectedIds.includes(paper.id)}
                    onCheckedChange={(checked) => togglePaper(paper.id, checked === true)}
                  />
                  <Label htmlFor={`compare-${paper.id}`} className="min-w-0 cursor-pointer font-normal">
                    <span className="block truncate font-medium">{paper.name}</span>
                    <span className="text-xs text-muted-foreground">{paper.pageCount ?? 0} 页</span>
                  </Label>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="compare-focus">专题对比问题（可选）</Label>
            <Input
              id="compare-focus"
              value={focusQuestion}
              onChange={(e) => setFocusQuestion(e.target.value)}
              placeholder="例如：对比这些论文在长文本检索效率、幻觉控制机制和实验数据集上的优劣…"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={generateComparison} disabled={loading || selected.length < 2}>
              {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
              {loading ? "正在跨文献检索对比…" : "生成带证据对比报告"}
            </Button>
            {result && (
              <>
                <Button variant="outline" size="sm" onClick={copyReport}>
                  {copied ? <Check className="mr-1.5 h-3.5 w-3.5" /> : <Copy className="mr-1.5 h-3.5 w-3.5" />}
                  {copied ? "已复制" : "复制 Markdown"}
                </Button>
                <Button variant="outline" size="sm" onClick={exportReport}>
                  <Download className="mr-1.5 h-3.5 w-3.5" />导出报告
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {result && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">多文献对比分析报告</CardTitle>
          </CardHeader>
          <CardContent className="pt-2">
            <MarkdownContent>{result}</MarkdownContent>
          </CardContent>
        </Card>
      )}

      {evidences.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">跨文献召回证据源 · {evidences.length} 条（点击直达对应论文段落）</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {evidences.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => openEvidence(item.pageNumber, {
                  paperId: item.paperId,
                  anchorText: item.anchorText,
                  excerpt: item.text.slice(0, 220),
                })}
                className="group flex w-full items-start gap-2 rounded-md border bg-muted/30 p-2.5 text-left transition-colors hover:border-primary/50 hover:bg-primary/5"
              >
                <FileSearch className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
                    <span className="truncate text-foreground">{item.paperName} · 第 {item.pageNumber} 页</span>
                    <span className="font-mono text-[10px] text-muted-foreground">RRF {item.rrfScore.toFixed(2)}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-5 text-muted-foreground">{item.text}</p>
                </div>
                <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </button>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
