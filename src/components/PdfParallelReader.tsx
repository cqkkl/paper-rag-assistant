import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  ArrowLeft, ArrowRight, Check, Crosshair, GripVertical, Highlighter, Image as ImageIcon,
  Languages, Loader2, Maximize2, MessageSquarePlus, Minimize2, Minus, Plus, RotateCcw,
  ScanEye, Sparkles, StickyNote, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MarkdownContent } from "@/components/MarkdownContent";
import { usePaper } from "@/contexts/PaperContext";
import { useApiKeyStatus } from "@/hooks/use-api-key-status";
import { useReaderSizing } from "@/hooks/use-reader-sizing";
import {
  detectColumnGutter, findBestMatchingRegion, fitRegionText, groupPageLines,
  groupPageLinesLegacy, inlineScripts, migrateParagraphTranslations, preservesInlineScripts,
  translationBounds, type PageLine, type PageRegion,
} from "@/lib/pdfLayout";
import { translateRegions } from "@/lib/layoutTranslation";
import { matchDemoRegionTranslation } from "@/lib/demoPdfGenerator";
import { analyzePdfRegionWithVision, extractTextFromPageImageWithVision } from "@/lib/deepseek";
import { hasVisionModelConfigured } from "@/lib/apiKeyStore";
import type { IPaperPage } from "@/lib/types";
import { toast } from "sonner";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const VERSION = 4;

function renderScripts(text: string) {
  let offset = 0;
  const output = inlineScripts(text).map((match) => {
    const Tag = match[1] === "sup" ? "sup" : "sub";
    const prefix = text.slice(offset, match.index);
    offset = match.index + match[0].length;
    return <Fragment key={match.index}>{prefix}<Tag style={{ fontSize: ".65em", lineHeight: 0, position: "static", verticalAlign: match[1] === "sup" ? "super" : "sub" }}>{match[2]}</Tag></Fragment>;
  });
  return <>{output}{text.slice(offset)}</>;
}

interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function PdfParallelReader({ onTextMode }: { onTextMode?: () => void }) {
  const { activePaper, previewPage, evidenceFocus, openPage, openEvidence, clearEvidenceFocus, askInChat, updatePaper } = usePaper();
  const configured = useApiKeyStatus();
  const latest = useRef(activePaper);
  useEffect(() => { latest.current = activePaper; }, [activePaper]);
  const original = useRef<HTMLCanvasElement>(null);
  const translated = useRef<HTMLCanvasElement>(null);
  const leftScroll = useRef<HTMLDivElement>(null);
  const rightScroll = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const {
    widths: readerWidths, focus: readerFocus, toggleFocus: readerToggleFocus,
    root: readerRoot, stage: readerStage, reset: readerReset,
    heightRatio: readerHeightRatio, setHeight: readerSetHeight, height: readerHeight,
    split: readerSplit, setSplit: readerSetSplit,
    rightColumn: readerRightColumn, leftColumn: readerLeftColumn,
    startDrag: readerStartDrag, moveDrag: readerMoveDrag, stopDrag: readerStopDrag,
  } = useReaderSizing();
  const syncing = useRef(false);
  const request = useRef<AbortController | null>(null);
  const visionRequest = useRef<AbortController | null>(null);
  const [layout, setLayout] = useState<{ width: number; height: number; regions: PageRegion[]; sourceKey: string; legacyKey: string; legacyRegions: PageRegion[] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState([0, 0]);
  const [repairing, setRepairing] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [selected, setSelected] = useState("");
  const [focusedRegionId, setFocusedRegionId] = useState<string | null>(null);
  const [editing, setEditing] = useState<PageRegion | null>(null);
  const [draft, setDraft] = useState("");
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [autoTranslate, setAutoTranslate] = useState(() => {
    try { return localStorage.getItem("paper-rag:pdf-auto-translate") === "true"; } catch { return false; }
  });
  const autoStarted = useRef(false);
  const [glossary, setGlossary] = useState(activePaper?.translationGlossary ?? "");
  const [selection, setSelection] = useState<{ text: string; rects: Array<{ x: number; y: number; width: number; height: number }> } | null>(null);

  // 多模态区域截图精解与扫描页视觉 OCR 状态
  const [snipMode, setSnipMode] = useState(false);
  const [snipDraft, setSnipDraft] = useState<{ startX: number; startY: number; rect: CropRect } | null>(null);
  const [visionModal, setVisionModal] = useState<{ imageUrl: string; question: string; answer: string; loading: boolean; error: string } | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);

  const stored = activePaper?.layoutTranslations?.[previewPage];

  // 离线演示样例按原文自动生成预置区域译文，支持 0 API Key 直接体验双栏原位对照
  const demoFallbackValues = useMemo(() => {
    if (!activePaper?.demo || !layout) return {};
    const mapped: Record<string, string> = {};
    for (const region of layout.regions) {
      if (region.preserve) continue;
      const matched = matchDemoRegionTranslation(region.text);
      if (matched) mapped[region.id] = matched;
    }
    return mapped;
  }, [activePaper?.demo, layout]);

  const values = useMemo(() => {
    if (!layout) return {};
    if (stored) {
      if (stored.version === VERSION && stored.sourceKey === layout.sourceKey) {
        return activePaper?.demo ? { ...demoFallbackValues, ...stored.regions } : stored.regions;
      }
      if (stored.version === 3 && stored.sourceKey === layout.sourceKey.replace(/^4:/, "3:")) {
        return activePaper?.demo ? { ...demoFallbackValues, ...stored.regions } : stored.regions;
      }
      const safeBackup = [stored, stored.previous, ...(stored.history ?? [])].find((cache) => cache?.version === 1 && cache.sourceKey === layout.legacyKey);
      if (safeBackup) {
        return migrateParagraphTranslations(layout.regions.filter((region) => !inlineScripts(region.text).length), layout.legacyRegions, safeBackup.regions);
      }
    }
    return demoFallbackValues;
  }, [stored, layout, activePaper?.demo, demoFallbackValues]);

  useEffect(() => {
    const paper = latest.current;
    if (!paper || !layout || !stored || stored.version === VERSION) return;
    updatePaper(paper.id, {
      layoutTranslations: {
        ...paper.layoutTranslations,
        [previewPage]: {
          version: VERSION, sourceKey: layout.sourceKey, regions: values,
          previous: { version: stored.version, sourceKey: stored.sourceKey, regions: stored.regions },
          history: [stored.previous, ...(stored.history ?? [])].filter((cache) => !!cache).slice(0, 3),
        },
      },
    });
  }, [layout, stored, values, previewPage, updatePaper]);

  const scales = useMemo(
    () => readerWidths.map((width) => (layout ? Math.min(width / layout.width, 1.8) * zoom : 1)),
    [readerWidths, layout, zoom],
  );
  const scale = scales[0];

  useEffect(() => {
    if (!readerFocus) return;
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && !editing && !visionModal) readerToggleFocus(false); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [readerFocus, readerToggleFocus, editing, visionModal]);

  useEffect(() => {
    let disposed = false;
    let renderTask: ReturnType<pdfjs.PDFPageProxy["render"]> | undefined;
    let task: ReturnType<typeof pdfjs.getDocument> | undefined;
    void (async () => {
      try {
        const file = activePaper?.fileBlob;
        if (!file) return;
        task = pdfjs.getDocument({ data: await file.arrayBuffer() });
        const document = await task.promise;
        if (disposed) return;
        const page = await document.getPage(previewPage);
        const viewport = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const lines: PageLine[] = [];
        for (const item of content.items) {
          if (!("str" in item) || !item.str.trim()) continue;
          const t = pdfjs.Util.transform(viewport.transform, item.transform);
          if (Math.abs(t[1]) > .2 || Math.abs(t[2]) > .2) continue;
          const size = Math.hypot(t[2], t[3]);
          const style = content.styles[item.fontName];
          const ascent = style?.ascent ?? .8;
          lines.push({
            text: item.str, x: t[4], y: t[5] - size * ascent, width: item.width,
            height: size, fontSize: size, baseline: t[5], bold: /bold|black|heavy/i.test(`${item.fontName} ${style?.fontFamily ?? ""}`),
          });
        }
        const canvas = original.current;
        if (!canvas || disposed) return;
        const renderViewport = page.getViewport({ scale: Math.min(2.2, window.devicePixelRatio || 1.5) });
        canvas.width = Math.ceil(renderViewport.width); canvas.height = Math.ceil(renderViewport.height);
        renderTask = page.render({ canvas, viewport: renderViewport });
        await renderTask.promise;
        if (disposed) return;
        const copy = translated.current!;
        copy.width = canvas.width; copy.height = canvas.height;
        copy.getContext("2d")!.drawImage(canvas, 0, 0);
        const sizes = lines.map((line) => line.fontSize).sort((a, b) => a - b);
        const bodySize = sizes[Math.floor(sizes.length / 2)] ?? 11;
        const pixels = canvas.getContext("2d", { willReadFrequently: true })!;
        const factor = canvas.width / viewport.width;
        for (const line of lines) {
          if (line.fontSize > bodySize * 1.06 && line.text.length < 150) line.bold = true;
          const samples: number[][] = [];
          for (const dx of [.15, .5, .85]) for (const dy of [-1, line.height + 1]) {
            const x = Math.max(0, Math.min(canvas.width - 1, Math.floor((line.x + line.width * dx) * factor)));
            const y = Math.max(0, Math.min(canvas.height - 1, Math.floor((line.y + dy) * factor)));
            samples.push([...pixels.getImageData(x, y, 1, 1).data].slice(0, 3));
          }
          const bg = [0, 1, 2].map((channel) => samples.map((sample) => sample[channel]).sort((a, b) => a - b)[3]);
          line.background = `rgb(${bg.join(",")})`;
          const x = Math.max(0, Math.floor(line.x * factor));
          const y = Math.max(0, Math.floor(line.y * factor));
          const width = Math.min(canvas.width - x, Math.ceil(line.width * factor));
          const height = Math.min(canvas.height - y, Math.ceil(line.height * factor));
          if (width > 0 && height > 0) {
            const data = pixels.getImageData(x, y, width, height).data;
            const colors = new Map<string, number>();
            for (let i = 0; i < data.length; i += 4) {
              if (Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]) < 180) continue;
              const color = `${data[i]},${data[i + 1]},${data[i + 2]}`;
              colors.set(color, (colors.get(color) ?? 0) + 1);
            }
            const ink = [...colors.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
            if (ink) line.color = `rgb(${ink})`;
          }
        }
        const regions = groupPageLines(lines, viewport.width);
        const allLegacyRegions = groupPageLinesLegacy(lines, viewport.width);
        const legacyKey = `1:${viewport.width}:${viewport.height}:${allLegacyRegions.map((r) => `${r.id}:${r.x}:${r.y}:${r.text}`).join("|")}`;
        const gutter = detectColumnGutter(lines, viewport.width);
        const legacyRegions = allLegacyRegions.filter((region) => gutter === null || region.lines.every((line) => line.x + line.width <= gutter) || region.lines.every((line) => line.x >= gutter)
          || regions.some((next) => next.column === "wide" && region.x >= next.x && region.x + region.width <= next.x + next.width && region.y >= next.y && region.y + region.height <= next.y + next.height));
        setLayout({
          width: viewport.width, height: viewport.height, regions,
          legacyKey, legacyRegions,
          sourceKey: `${VERSION}:${viewport.width}:${viewport.height}:${regions.map((r) => `${r.id}:${r.x}:${r.y}:${r.text}`).join("|")}`,
        });
      } catch (err) {
        if (!disposed) setError(err instanceof Error ? err.message : "无法载入 PDF 页面");
      }
    })();
    return () => { disposed = true; request.current?.abort(); visionRequest.current?.abort(); renderTask?.cancel(); void task?.destroy(); };
  }, [activePaper?.fileBlob, previewPage]);

  const jumpToRegion = useCallback((region: PageRegion) => {
    setSelected(region.id);
    leftScroll.current?.scrollTo({ top: Math.max(0, region.y * scales[0] - 80), behavior: "smooth" });
    rightScroll.current?.scrollTo({ top: Math.max(0, region.y * scales[1] - 80), behavior: "smooth" });
  }, [scales]);

  // 证据卡段落级坐标自动定位（Evidence-to-Region Pinpoint）
  useEffect(() => {
    if (!layout || !evidenceFocus || evidenceFocus.pageNumber !== previewPage) return;
    const targetQuery = evidenceFocus.anchorText || evidenceFocus.excerpt || "";
    if (!targetQuery) return;
    const matched = findBestMatchingRegion(layout.regions, targetQuery);
    if (!matched) return;
    const timer = window.setTimeout(() => {
      setFocusedRegionId(matched.id);
      jumpToRegion(matched);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [layout, evidenceFocus, previewPage, jumpToRegion]);

  const fitted = useMemo(() => {
    const context = document.createElement("canvas").getContext("2d")!;
    const bounds = translationBounds(layout?.regions ?? []);
    return layout?.regions.map((region, i) => ({
      region,
      bounds: bounds[i],
      fit: values[region.id] ? fitRegionText(values[region.id], region, (text, size) => {
        context.font = `${region.bold ? "600" : "400"} ${size}px "Noto Serif SC", "SimSun", serif`;
        return context.measureText(text).width;
      }, bounds[i]) : null,
    })) ?? [];
  }, [layout, values]);

  const saveValues = useCallback((regions: Record<string, string>) => {
    const paper = latest.current;
    if (!paper || !layout) return;
    updatePaper(paper.id, {
      layoutTranslations: {
        ...paper.layoutTranslations,
        [previewPage]: {
          version: VERSION, sourceKey: layout.sourceKey, regions,
          previous: paper.layoutTranslations?.[previewPage]?.previous,
          history: paper.layoutTranslations?.[previewPage]?.history,
        },
      },
    });
  }, [layout, previewPage, updatePaper]);

  const translate = useCallback(async () => {
    if (!layout || busy) return;
    if (!configured) { toast.error("请先在模型与 API 设置中配置 AI 服务"); return; }
    const controller = new AbortController(); request.current = controller;
    setBusy(true); setError(""); setRepairing(false);
    const existing = { ...values };
    try {
      const pending = layout.regions.filter((r) => !existing[r.id]);
      await translateRegions(pending, activePaper?.translationGlossary ?? "", controller.signal, (batch, done, total, status) => {
        if (controller.signal.aborted) return;
        setProgress([done, total]); setRepairing(status?.repairing ?? false); saveValues({ ...existing, ...batch });
      });
      toast.success("本页译文已按原版位置保存");
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "翻译失败，请重试");
    } finally { if (request.current === controller) setBusy(false); }
  }, [layout, busy, configured, values, activePaper, saveValues]);

  useEffect(() => {
    if (!autoTranslate || !configured || !layout || autoStarted.current || activePaper?.demo) return;
    if (!layout.regions.some((r) => !r.preserve && !values[r.id])) return;
    const timer = window.setTimeout(() => { autoStarted.current = true; void translate(); }, 200);
    return () => window.clearTimeout(timer);
  }, [autoTranslate, configured, layout, values, translate, activePaper?.demo]);

  const sync = (from: HTMLDivElement, to: HTMLDivElement | null) => {
    if (!to || syncing.current) return;
    syncing.current = true;
    const fromScale = Number(from.dataset.pageScale) || 1;
    const toScale = Number(to.dataset.pageScale) || 1;
    to.scrollTop = from.scrollTop * toScale / fromScale;
    to.scrollLeft = from.scrollLeft * toScale / fromScale;
    requestAnimationFrame(() => { syncing.current = false; });
  };

  const capture = () => {
    if (snipMode) return;
    const selectedRange = window.getSelection();
    if (!selectedRange?.rangeCount || selectedRange.isCollapsed || !sheet.current || !layout) return;
    const range = selectedRange.getRangeAt(0);
    if (!sheet.current.contains(range.commonAncestorContainer)) return;
    const bounds = sheet.current.getBoundingClientRect();
    const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1).map((r) => ({
      x: Math.max(0, (r.left - bounds.left) / scale), y: Math.max(0, (r.top - bounds.top) / scale),
      width: Math.min(layout.width, r.width / scale), height: r.height / scale,
    }));
    setSelection({ text: selectedRange.toString(), rects });
  };

  // 多模态区域框选处理
  const getPdfCoords = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!sheet.current || !layout) return null;
    const bounds = sheet.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(layout.width, (event.clientX - bounds.left) / scale));
    const y = Math.max(0, Math.min(layout.height, (event.clientY - bounds.top) / scale));
    return { x, y };
  };

  const handleSnipMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!snipMode) return;
    event.preventDefault();
    const pt = getPdfCoords(event);
    if (!pt) return;
    setSnipDraft({ startX: pt.x, startY: pt.y, rect: { x: pt.x, y: pt.y, width: 0, height: 0 } });
  };

  const handleSnipMouseMove = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!snipMode || !snipDraft) return;
    const pt = getPdfCoords(event);
    if (!pt) return;
    setSnipDraft({
      startX: snipDraft.startX,
      startY: snipDraft.startY,
      rect: {
        x: Math.min(snipDraft.startX, pt.x),
        y: Math.min(snipDraft.startY, pt.y),
        width: Math.abs(pt.x - snipDraft.startX),
        height: Math.abs(pt.y - snipDraft.startY),
      },
    });
  };

  const handleSnipMouseUp = () => {
    if (!snipMode || !snipDraft || !original.current || !layout) {
      setSnipDraft(null);
      return;
    }
    const { rect } = snipDraft;
    setSnipDraft(null);
    if (rect.width < 24 || rect.height < 18) return;

    const srcCanvas = original.current;
    const factorX = srcCanvas.width / layout.width;
    const factorY = srcCanvas.height / layout.height;
    const cropCanvas = document.createElement("canvas");
    cropCanvas.width = Math.max(1, Math.round(rect.width * factorX));
    cropCanvas.height = Math.max(1, Math.round(rect.height * factorY));
    const ctx = cropCanvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(
      srcCanvas,
      Math.round(rect.x * factorX),
      Math.round(rect.y * factorY),
      cropCanvas.width,
      cropCanvas.height,
      0,
      0,
      cropCanvas.width,
      cropCanvas.height,
    );
    const imageUrl = cropCanvas.toDataURL("image/png");
    setSnipMode(false);
    setVisionModal({
      imageUrl,
      question: "请解读该区域中的实验图表/表格数据趋势或公式符号含义。",
      answer: "",
      loading: false,
      error: "",
    });
  };

  const runVisionAnalysis = async () => {
    if (!visionModal || !activePaper) return;
    visionRequest.current?.abort();
    const controller = new AbortController();
    visionRequest.current = controller;
    setVisionModal((prev) => (prev ? { ...prev, loading: true, answer: "", error: "" } : null));
    try {
      const result = await analyzePdfRegionWithVision(
        visionModal.imageUrl,
        previewPage,
        activePaper.name,
        visionModal.question,
        (delta) => {
          setVisionModal((prev) => (prev ? { ...prev, answer: prev.answer + delta } : null));
        },
        controller.signal,
      );
      setVisionModal((prev) => (prev ? { ...prev, answer: result, loading: false } : null));
    } catch (err) {
      if (!controller.signal.aborted) {
        setVisionModal((prev) => (prev ? {
          ...prev,
          loading: false,
          error: err instanceof Error ? err.message : "多模态精解失败，请检查视觉模型配置",
        } : null));
      }
    }
  };

  const runPageVisionOcr = async () => {
    if (!original.current || !activePaper || ocrBusy) return;
    visionRequest.current?.abort();
    const controller = new AbortController();
    visionRequest.current = controller;
    setOcrBusy(true);
    setError("");
    try {
      const imageUrl = original.current.toDataURL("image/jpeg", 0.88);
      const extracted = await extractTextFromPageImageWithVision(imageUrl, previewPage, activePaper.name, controller.signal);
      if (controller.signal.aborted) return;
      const existingPages: IPaperPage[] = activePaper.pages?.length
        ? [...activePaper.pages]
        : Array.from({ length: activePaper.pageCount ?? previewPage }, (_, idx) => ({ pageNumber: idx + 1, text: "" }));
      const idx = existingPages.findIndex((p) => p.pageNumber === previewPage);
      if (idx >= 0) existingPages[idx] = { ...existingPages[idx], text: extracted, blocks: undefined };
      else existingPages.push({ pageNumber: previewPage, text: extracted });
      existingPages.sort((a, b) => a.pageNumber - b.pageNumber);
      const nextTextContent = existingPages.map((p) => `\n--- 第 ${p.pageNumber} 页 ---\n${p.text}`).join("");
      updatePaper(activePaper.id, {
        pages: existingPages,
        textContent: nextTextContent,
        textQuality: "good",
      });
      toast.success(`第 ${previewPage} 页视觉 OCR 完成（识别 ${extracted.length} 字符），已写入可检索文本层！可切到「文本精读」翻译或直接问答`);
    } catch (err) {
      if (!controller.signal.aborted) {
        const msg = err instanceof Error ? err.message : "视觉 OCR 失败，请检查视觉模型配置";
        setError(msg);
        toast.error(msg);
      }
    } finally {
      if (visionRequest.current === controller) setOcrBusy(false);
    }
  };

  const saveSelectionToNotes = () => {
    if (!selection || !activePaper) return;
    const snippet = `\n\n> ${selection.text.replace(/\s+/g, " ").trim()} [第${previewPage}页](#page=${previewPage})\n`;
    const nextNotes = `${activePaper.notes ?? ""}${snippet}`.trim();
    updatePaper(activePaper.id, { notes: nextNotes });
    setSelection(null);
    window.getSelection()?.removeAllRanges();
    toast.success("已带页码引用存入研读笔记");
  };

  const askSelectionInChat = () => {
    if (!selection) return;
    const text = selection.text.replace(/\s+/g, " ").trim().slice(0, 260);
    setSelection(null);
    window.getSelection()?.removeAllRanges();
    askInChat(`请结合第 ${previewPage} 页原文上下文，精准解释这段论述的含义及其依据：“${text}”`);
  };

  const translatedCount = layout?.regions.filter((r) => !r.preserve && values[r.id]).length ?? 0;
  const total = layout?.regions.filter((r) => !r.preserve).length ?? 0;
  const overflow = fitted.filter((r) => r.fit?.overflow).length;
  const hidden = fitted.filter((r) => r.fit && !r.fit.visibleLines.length);
  const marks = activePaper?.pdfHighlights?.filter((h) => h.pageNumber === previewPage) ?? [];
  const figures = activePaper?.figures ?? [];
  const visionReady = hasVisionModelConfigured();

  return <div ref={readerRoot} data-reader-focus={readerFocus} className={readerFocus ? "fixed inset-0 z-40 overflow-auto bg-background p-2 sm:p-3" : "space-y-1.5"}>
    <div data-reader-controls="true" className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-2 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <label className="mr-2 flex items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={autoTranslate} onChange={(e) => {
            setAutoTranslate(e.target.checked);
            try { localStorage.setItem("paper-rag:pdf-auto-translate", String(e.target.checked)); } catch { /* 保留会话偏好 */ }
          }} />切页自动翻译</label>
          <Button size="icon" variant="outline" aria-label="上一页" disabled={previewPage <= 1} onClick={() => openPage(previewPage - 1)}><ArrowLeft className="h-4 w-4" /></Button>
          <select className="h-9 rounded-md border bg-background px-3 text-sm" aria-label="选择论文页码" value={previewPage} onChange={(e) => openPage(Number(e.target.value))}>{Array.from({ length: activePaper?.pageCount ?? 1 }, (_, i) => <option value={i + 1} key={i}>第 {i + 1} 页 / {activePaper?.pageCount}</option>)}</select>
          <Button size="icon" variant="outline" aria-label="下一页" disabled={previewPage >= (activePaper?.pageCount ?? 1)} onClick={() => openPage(previewPage + 1)}><ArrowRight className="h-4 w-4" /></Button>
          <span className="mx-1 h-5 border-l" />
          <Button size="icon" variant="ghost" aria-label="缩小两侧页面" disabled={zoom <= .75} onClick={() => setZoom((z) => z - .25)}><Minus className="h-4 w-4" /></Button>
          <button className="text-xs tabular-nums" onClick={() => setZoom(1)} title="点击恢复适合宽度" aria-label="适合栏宽">{zoom === 1 ? "适合宽度" : `${Math.round(zoom * 100)}%`}</button>
          <Button size="icon" variant="ghost" aria-label="放大两侧页面" disabled={zoom >= 2.5} onClick={() => setZoom((z) => z + .25)}><Plus className="h-4 w-4" /></Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant={snipMode ? "default" : "outline"}
            onClick={() => {
              setSnipMode((v) => !v);
              setSelection(null);
              if (!snipMode) toast.info("在左侧原版 PDF 上拖动框选图表、表格或公式即可多模态精解");
            }}
          >
            <ScanEye className="mr-1 h-3.5 w-3.5" />{snipMode ? "退出框选" : "框选读图/公式"}
          </Button>
          <Button size="sm" variant="outline" onClick={() => readerToggleFocus(!readerFocus)}>{readerFocus ? <Minimize2 className="mr-1 h-3.5 w-3.5" /> : <Maximize2 className="mr-1 h-3.5 w-3.5" />}{readerFocus ? "退出专注" : "专注阅读"}</Button>
          <Button size="icon" variant="ghost" aria-label="重置阅读布局" title="恢复等宽、充满高度及默认缩放" onClick={() => { readerReset(); setZoom(1); }}><RotateCcw className="h-3.5 w-3.5" /></Button>
          {onTextMode && <Button size="sm" variant="ghost" className="hidden xl:inline-flex" onClick={onTextMode}>文本精读</Button>}
          <Button size="sm" variant="ghost" onClick={() => setGlossaryOpen((v) => !v)}>术语约定</Button>
          {busy ? <Button size="sm" variant="outline" onClick={() => request.current?.abort()}>取消翻译</Button>
            : <Button size="sm" disabled={!layout || !total || translatedCount === total} onClick={() => void translate()}><Languages className="mr-2 h-4 w-4" />{translatedCount > 0 && translatedCount < total ? "继续翻译本页" : translatedCount === total && total ? (activePaper?.demo ? "已载入双栏样例译文" : "本页已翻译") : error ? "重试本页翻译" : "翻译本页 · 保留版式"}</Button>}
        </div>
      </div>

      {figures.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto rounded-lg border bg-card/60 px-2.5 py-1.5 text-xs">
          <span className="flex shrink-0 items-center gap-1 font-medium text-muted-foreground">
            <ImageIcon className="h-3.5 w-3.5 text-primary" />图表/公式索引:
          </span>
          {figures.slice(0, 12).map((fig) => (
            <button
              key={fig.id}
              type="button"
              onClick={() => openEvidence(fig.pageNumber, { anchorText: fig.caption, excerpt: fig.caption })}
              className={`shrink-0 rounded-full border px-2.5 py-0.5 transition-colors hover:border-primary/50 hover:bg-primary/10 ${fig.pageNumber === previewPage ? "border-primary/40 bg-primary/10 font-medium text-primary" : "bg-background text-muted-foreground"}`}
              title={fig.caption}
            >
              {fig.label} · P.{fig.pageNumber}
            </button>
          ))}
        </div>
      )}

      {focusedRegionId && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-blue-400/50 bg-blue-50/80 px-3 py-2 text-xs text-blue-900 dark:bg-blue-950/40 dark:text-blue-100">
          <span className="flex items-center gap-2 font-medium">
            <Crosshair className="h-4 w-4 shrink-0 text-blue-600" />
            已从证据卡精准定位到第 {previewPage} 页对应原文与译文段落（蓝色脉冲框）
          </span>
          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => { setFocusedRegionId(null); clearEvidenceFocus(); }}>
            清除定位
          </Button>
        </div>
      )}

      {snipMode && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-xs text-primary">
          <span className="flex items-center gap-2 font-medium">
            <ScanEye className="h-4 w-4 shrink-0" />
            框选模式已开启：请在左侧原版 PDF 上拖拽框选任意图表、表格或公式区域进行多模态 AI 精解
          </span>
          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setSnipMode(false)}>取消</Button>
        </div>
      )}

      {glossaryOpen && <div className="rounded-lg border bg-card p-4"><label htmlFor="layout-glossary" className="mb-2 block text-sm font-medium">本篇论文的术语约定</label><Textarea id="layout-glossary" value={glossary} maxLength={3000} onChange={(e) => setGlossary(e.target.value)} placeholder="cavitation = 空化&#10;Reciprocal Rank Fusion = 倒数排名融合" /><Button className="mt-2" size="sm" onClick={() => { updatePaper(activePaper!.id, { translationGlossary: glossary }); toast.success("已保存，用于后续翻译"); }}>保存术语</Button></div>}

      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
        <span>{busy ? <span className="flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" />{repairing ? "正在自动补译缺失区域" : "正在逐区翻译"} {progress[0]}/{progress[1]}</span> : <span className="flex items-center gap-1">{total > 0 && translatedCount === total ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Languages className="h-3.5 w-3.5" />}已翻译 {translatedCount}/{total}{translatedCount < total && " · 未完成区域暂显原文"}{activePaper?.demo && " · 点击右侧任意中文段落可即时修订"}</span>}</span>
        <div className="flex flex-wrap items-center gap-3"><span className="hidden lg:inline">字号跟随原文 · 拖动中线调宽 · 双击恢复</span><label className="flex items-center gap-1">高度<select aria-label="阅读区高度" className="rounded border bg-background px-1 py-0.5" value={Math.round(readerHeightRatio * 100)} onChange={(e) => readerSetHeight(Number(e.target.value) / 100)}>{![100, 85, 70].includes(Math.round(readerHeightRatio * 100)) && <option value={Math.round(readerHeightRatio * 100)}>{Math.round(readerHeightRatio * 100)}%</option>}<option value="100">充满屏幕</option><option value="85">85%</option><option value="70">70%</option></select></label><span className="tabular-nums">原文 {Math.round(readerSplit)}% / 译文 {Math.round(100 - readerSplit)}%</span></div>
      </div>

      {error && <p role="alert" className="rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
      {stored?.previous?.version === 2 && translatedCount < total && <p className="rounded-lg border bg-card px-3 py-2 text-xs text-muted-foreground">已隔离上一版可能串栏的译文缓存。请继续翻译待完成区域，重新生成逐栏对应的译文；原缓存已备份。</p>}
      {layout && !total && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300/60 bg-amber-50/70 p-3 text-xs text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
          <span>此页未检测到内嵌文本层（疑似扫描版 PDF）。可使用多模态视觉模型一键识别本页文字写入检索层，或使用「框选读图/公式」局部精解。</span>
          <Button size="sm" variant="secondary" disabled={ocrBusy} onClick={() => void runPageVisionOcr()}>
            {ocrBusy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <ScanEye className="mr-1.5 h-3.5 w-3.5" />}
            {ocrBusy ? "视觉 OCR 识别中…" : "一键视觉 OCR 识别本页"}
          </Button>
        </div>
      )}
      {overflow > 0 && <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
        <p>{overflow} 个区域译文较长或空间不足。点击橙框可查看完整译文并修订。</p>
        {hidden.length > 0 && <details className="mt-1"><summary className="cursor-pointer">{hidden.length} 个区域保留原文，展开查看译文</summary>
          <div className="mt-1 flex flex-wrap gap-2">{hidden.map(({ region }) => <Button key={region.id} size="sm" variant="outline" disabled={busy} onClick={() => { jumpToRegion(region); setEditing(region); setDraft(values[region.id]); }}>区域 {Number(region.id.split("-").at(-1)) + 1}</Button>)}</div>
        </details>}
      </div>}

      {selection && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-card px-4 py-2 text-sm shadow-xs">
        <span className="max-w-md truncate text-muted-foreground">“{selection.text}”</span>
        <Button size="sm" variant="secondary" onClick={() => {
          const paper = latest.current!;
          updatePaper(paper.id, { pdfHighlights: [...(paper.pdfHighlights ?? []), { id: crypto.randomUUID(), pageNumber: previewPage, ...selection }] });
          setSelection(null); window.getSelection()?.removeAllRanges();
        }}><Highlighter className="mr-1 h-3.5 w-3.5" />高亮原文</Button>
        <Button size="sm" variant="outline" onClick={saveSelectionToNotes}><StickyNote className="mr-1 h-3.5 w-3.5" />存入笔记</Button>
        <Button size="sm" variant="outline" onClick={askSelectionInChat}><MessageSquarePlus className="mr-1 h-3.5 w-3.5" />向 AI 提问</Button>
        <Button size="sm" variant="ghost" onClick={() => setSelection(null)}>取消</Button>
      </div>}
    </div>

    <div ref={readerStage} className="grid rounded-lg border bg-slate-100/70 p-1.5 dark:bg-muted/30" style={{ height: readerHeight, gridTemplateColumns: `minmax(0, ${readerSplit}fr) 14px minmax(0, ${100 - readerSplit}fr)` }} data-pdf-parallel="true">
      {[false, true].map((right) => {
        const pageScale = scales[right ? 1 : 0];
        return <Fragment key={String(right)}><section className="flex min-h-0 min-w-0 flex-col" ref={right ? readerRightColumn : readerLeftColumn}>
          <div className="flex h-7 shrink-0 items-center justify-between gap-1 px-1 text-xs font-medium"><span className="truncate">{right ? translatedCount ? "中文译文 · 原版对照" : "待翻译 · 当前显示原文" : "论文原文 · 原始 PDF"}</span><span className="shrink-0 font-normal text-muted-foreground">第 {previewPage} 页</span></div>
          <div ref={right ? rightScroll : leftScroll} data-pdf-pane={right ? "translation" : "source"} data-page-scale={pageScale} style={{ scrollbarGutter: "stable" }} className="min-h-0 flex-1 overflow-auto overscroll-contain rounded bg-slate-200/40 p-2 dark:bg-muted/50"
            onScroll={(e) => sync(e.currentTarget, right ? leftScroll.current : rightScroll.current)}>
            <div style={{ width: layout ? layout.width * pageScale : "100%", height: layout ? layout.height * pageScale : 760, position: "relative", margin: "0 auto" }}>
              <div
                ref={right ? undefined : sheet}
                className={`absolute left-0 top-0 origin-top-left bg-white text-black shadow-lg ${!right && snipMode ? "cursor-crosshair select-none" : ""}`}
                style={{ width: layout?.width ?? 612, height: layout?.height ?? 792, transform: `scale(${pageScale})` }}
                onMouseDown={right ? undefined : handleSnipMouseDown}
                onMouseMove={right ? undefined : handleSnipMouseMove}
                onMouseUp={right ? undefined : (snipMode ? handleSnipMouseUp : capture)}
                onKeyUp={right ? undefined : (e) => { if (e.key === "Shift") capture(); }}
              >
                <canvas ref={right ? translated : original} className="absolute inset-0 h-full w-full" aria-label={`${right ? "译文" : "原文"} PDF 第 ${previewPage} 页背景`} />
                {!layout && <div className="absolute inset-0 flex items-center justify-center gap-2 bg-white/90 text-sm text-slate-600"><Loader2 className="h-4 w-4 animate-spin" />正在还原 PDF 页面…</div>}
                {right && fitted.flatMap(({ region, fit }) => fit?.visibleLines.length ? region.lines.flatMap((line) => [line, ...(line.scripts ?? [])]).map((line, i) => <span key={`mask-${region.id}-${i}`} aria-hidden="true" style={{ position: "absolute", left: line.x - 1, top: line.y - line.fontSize * .16, width: line.width + 2, height: line.height + line.fontSize * .32, background: line.background ?? "white", pointerEvents: "none" }} />) : [])}
                {fitted.map(({ region, fit, bounds }) => {
                  const isEvidenceHit = focusedRegionId === region.id;
                  const common = { position: "absolute" as const, left: region.x, top: region.y, width: region.width, height: region.height };
                  if (!right) return <span
                    key={region.id}
                    data-source-region={region.id}
                    data-evidence-hit={isEvidenceHit ? "true" : undefined}
                    className={isEvidenceHit ? "rounded-xs ring-2 ring-blue-500 ring-offset-2" : undefined}
                    style={{
                      ...common,
                      color: "transparent",
                      fontSize: region.fontSize,
                      lineHeight: 1,
                      cursor: snipMode ? "crosshair" : "text",
                      background: isEvidenceHit ? "rgba(59,130,246,0.16)" : undefined,
                      outline: !isEvidenceHit && selected === region.id ? "1px solid #60a5fa" : undefined,
                      pointerEvents: snipMode ? "none" : "auto",
                    }}
                    onClick={() => setSelected(region.id)}
                  >
                    {region.lines.map((line, i) => <span key={i} style={{ position: "absolute", left: line.x - region.x, top: line.y - region.y, width: line.width, height: line.height, whiteSpace: "pre", fontSize: line.fontSize }}>{renderScripts(line.text)}</span>)}
                  </span>;
                  if (!fit?.visibleLines.length) return null;
                  return <div key={region.id}>
                    <button
                      data-translated-region={region.id}
                      data-evidence-hit={isEvidenceHit ? "true" : undefined}
                      disabled={busy}
                      title={busy ? "翻译完成后可修改" : "点击编辑完整译文"}
                      onClick={() => { jumpToRegion(region); setEditing(region); setDraft(values[region.id]); }}
                      className={`m-0 cursor-text border-0 p-0 text-left hover:outline hover:outline-1 hover:outline-blue-400 ${isEvidenceHit ? "rounded-xs ring-2 ring-blue-500 ring-offset-2" : ""}`}
                      data-region-kind={region.kind}
                      data-source-font-size={region.fontSize}
                      style={{
                        ...common,
                        ...bounds,
                        display: "flex",
                        flexDirection: "column",
                        justifyContent: "flex-start",
                        alignItems: "stretch",
                        color: region.color ?? "#27313c",
                        background: isEvidenceHit ? "rgba(59,130,246,0.11)" : "transparent",
                        fontFamily: '"Noto Serif SC", "SimSun", serif',
                        fontWeight: region.bold ? 600 : 400,
                        fontSize: fit.fontSize,
                        lineHeight: `${fit.lineHeight}px`,
                        whiteSpace: "normal",
                        overflow: "hidden",
                        outline: isEvidenceHit ? undefined : fit.overflow ? "1px solid #f59e0b" : selected === region.id ? "1px solid #60a5fa" : undefined,
                      }}
                    >
                      {region.marker && <span aria-hidden="true" style={{ position: "absolute", left: 0, top: 0 }}>{/[•●▪‣◦-]/.test(region.marker) ? "•" : region.marker}</span>}
                      <span style={{ display: "block", paddingLeft: fit.hangingIndent }}>
                        {fit.visibleLines.map((line, index) => <span key={index} style={{
                          display: "block", height: fit.lineHeight, marginLeft: index === 0 && !region.marker ? region.textIndent ?? 0 : 0,
                          whiteSpace: "pre",
                        }}>{renderScripts(line)}</span>)}
                      </span>
                    </button>
                  </div>;
                })}
                {!right && marks.flatMap((mark) => mark.rects.map((rect, i) => <button key={`${mark.id}-${i}`} title="点击删除高亮" aria-label={`删除高亮：${mark.text}`} onClick={() => updatePaper(activePaper!.id, { pdfHighlights: latest.current!.pdfHighlights?.filter((h) => h.id !== mark.id) })}
                  style={{ position: "absolute", left: rect.x, top: rect.y, width: rect.width, height: rect.height, background: "rgba(250,204,21,.35)", mixBlendMode: "multiply", border: 0, padding: 0 }} />))}
                {!right && snipDraft && (
                  <div
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      left: snipDraft.rect.x,
                      top: snipDraft.rect.y,
                      width: snipDraft.rect.width,
                      height: snipDraft.rect.height,
                      border: "2px dashed #2563eb",
                      background: "rgba(37,99,235,0.15)",
                      pointerEvents: "none",
                    }}
                  />
                )}
              </div>
            </div>
          </div>
        </section>{!right && <div role="separator" tabIndex={0} aria-label="调整原文与译文宽度" aria-orientation="vertical" aria-valuemin={25} aria-valuemax={75} aria-valuenow={Math.round(readerSplit)}
          className="group flex touch-none select-none items-center justify-center rounded cursor-col-resize hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-primary" title="左右拖动调整栏宽；双击恢复等宽；方向键微调"
          onPointerDown={(e) => readerStartDrag(e, "split")} onPointerMove={readerMoveDrag} onPointerUp={readerStopDrag} onPointerCancel={readerStopDrag} onLostPointerCapture={readerStopDrag} onDoubleClick={() => readerSetSplit(50)}
          onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); readerSetSplit(readerSplit + (e.key === "ArrowLeft" ? -2 : 2)); } if (e.key === "Home") readerSetSplit(50); }}>
          <GripVertical className="h-8 w-3 text-muted-foreground/60 group-hover:text-primary" />
        </div>}</Fragment>;
      })}
    </div>

    <div role="separator" aria-label="调整阅读区高度" aria-orientation="horizontal" aria-valuemin={45} aria-valuemax={100} aria-valuenow={Math.round(readerHeightRatio * 100)} tabIndex={0}
      className="flex h-4 touch-none select-none cursor-row-resize items-center justify-center rounded hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-primary" title="上下拖动调整阅读高度；双击充满可用空间"
      onPointerDown={(e) => readerStartDrag(e, "height")} onPointerMove={readerMoveDrag} onPointerUp={readerStopDrag} onPointerCancel={readerStopDrag} onLostPointerCapture={readerStopDrag} onDoubleClick={() => readerSetHeight(1)}
      onKeyDown={(e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); readerSetHeight(readerHeightRatio + (e.key === "ArrowUp" ? -.05 : .05)); } if (e.key === "Home") readerSetHeight(1); }}><span className="h-1 w-12 rounded-full bg-muted-foreground/30" /></div>

    {editing && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-5" onClick={() => setEditing(null)}>
      <section role="dialog" aria-modal="true" aria-label="编辑对应区域译文" className="w-full max-w-2xl rounded-2xl border bg-card p-6 shadow-2xl" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === "Escape") setEditing(null); }}>
        <div className="mb-4 flex items-center justify-between"><h2 className="font-semibold">第 {previewPage} 页 · 对应区域译文</h2><Button size="icon" variant="ghost" aria-label="关闭译文编辑" onClick={() => setEditing(null)}><X className="h-4 w-4" /></Button></div>
        <p className="mb-4 max-h-40 overflow-auto rounded-lg bg-muted p-3 text-sm leading-relaxed">{renderScripts(editing.text)}</p>
        <Textarea autoFocus aria-label="对应区域译文" className="min-h-40 leading-relaxed" value={draft} onChange={(e) => setDraft(e.target.value)} />
        {inlineScripts(editing.text).length > 0 && <p className="mt-2 text-xs text-muted-foreground">请保留角标标记（sup 为上标，sub 为下标），可随对应文字调整位置。</p>}
        {!preservesInlineScripts(editing.text, draft) && <p role="alert" className="mt-2 text-xs text-destructive">请恢复原有角标后再保存。</p>}
        <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={() => setEditing(null)}>取消</Button><Button disabled={!draft.trim() || !preservesInlineScripts(editing.text, draft)} onClick={() => { saveValues({ ...values, [editing.id]: draft.trim() }); setEditing(null); toast.success("译文已保存"); }}>保存并回填</Button></div>
      </section>
    </div>}

    {visionModal && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" onClick={() => { visionRequest.current?.abort(); setVisionModal(null); }}>
        <section role="dialog" aria-modal="true" aria-label="多模态图表与公式精解" className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border bg-card p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-semibold"><ScanEye className="h-5 w-5 text-primary" />第 {previewPage} 页 · 多模态图表 / 公式区域精解</h2>
            <Button size="icon" variant="ghost" aria-label="关闭多模态精解" onClick={() => { visionRequest.current?.abort(); setVisionModal(null); }}><X className="h-4 w-4" /></Button>
          </div>
          <div className="mb-4 overflow-hidden rounded-lg border bg-slate-50 p-3 text-center">
            <img src={visionModal.imageUrl} alt="截取的论文局部图像" className="mx-auto max-h-64 rounded object-contain shadow-xs" />
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={visionModal.question}
              onChange={(e) => setVisionModal((prev) => (prev ? { ...prev, question: e.target.value } : null))}
              placeholder="输入对该图表或公式的解读问题…"
            />
            <Button onClick={() => void runVisionAnalysis()} disabled={visionModal.loading} className="shrink-0">
              {visionModal.loading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1.5 h-4 w-4" />}
              {visionModal.loading ? "正在解析…" : "视觉模型精解"}
            </Button>
          </div>
          {!visionReady && (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
              提示：需在左侧「模型与 API 设置」中选择支持视觉的供应商（如阿里云百炼 Qwen-VL、硅基流动、OpenAI 或本地 Ollama LLaVA）并填写视觉模型名。
            </p>
          )}
          {visionModal.error && <p role="alert" className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">{visionModal.error}</p>}
          {visionModal.answer && (
            <div className="mt-4 space-y-3 rounded-lg border bg-muted/40 p-4">
              <MarkdownContent>{visionModal.answer}</MarkdownContent>
              <div className="flex justify-end">
                <Button size="sm" variant="secondary" onClick={() => {
                  if (!activePaper) return;
                  const noteBlock = `\n\n### 图表/公式精解（第 ${previewPage} 页）\n\n${visionModal.answer}\n\n来源：[第${previewPage}页](#page=${previewPage})\n`;
                  updatePaper(activePaper.id, { notes: `${activePaper.notes ?? ""}${noteBlock}`.trim() });
                  toast.success("已存入研读笔记");
                }}>
                  <StickyNote className="mr-1.5 h-3.5 w-3.5" />存入研读笔记
                </Button>
              </div>
            </div>
          )}
        </section>
      </div>
    )}
  </div>;
}
