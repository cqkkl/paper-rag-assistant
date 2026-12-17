import {
  ArrowRight, BookOpenCheck, Crosshair, FlaskConical, LockKeyhole,
  MessageSquareQuote, PlayCircle, ShieldCheck, Sparkles, Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

interface ContestWelcomeProps {
  onUpload: () => void;
  onTryDemo?: () => void;
  onOpenBenchmark?: () => void;
}

const highlights = [
  {
    icon: Sparkles,
    title: "意图路由 + Hybrid-RRF",
    description: "6 类科研意图识别与提示注入护栏，融合词干化 BM25+、512 维语义指纹与章节先验，显著提升中英跨语言召回。",
  },
  {
    icon: Crosshair,
    title: "双栏 PDF 坐标级溯源",
    description: "先隔离双栏再回填译文，保留图表、三线表与上下标；点击证据卡直接滚动并脉冲高亮精确原文与译文段落。",
  },
  {
    icon: ShieldCheck,
    title: "声明级事实验证 + 可复现评测",
    description: "生成后逐句核验页码白名单、语义支撑度与数值一致性；内置真实公开论文基准测试台，杜绝虚标与幻觉。",
  },
];

const steps = [
  { icon: Upload, title: "双栏原位精读", description: "左原文右译文，保留图表公式与上下标，支持框选多模态读图" },
  { icon: MessageSquareQuote, title: "透明混合检索", description: "展开证据链路透视，查看意图路由、RRF 评分与声明级核验" },
  { icon: BookOpenCheck, title: "坐标回溯闭环", description: "点击证据卡精准高亮原文段落，一键转入研读笔记或跨文献对比" },
];

export function ContestWelcome({ onUpload, onTryDemo, onOpenBenchmark }: ContestWelcomeProps) {
  return (
    <div className="mx-auto max-w-5xl space-y-8 py-4 sm:py-8">
      <section className="overflow-hidden rounded-2xl border bg-gradient-to-br from-primary/10 via-background to-accent/20 px-5 py-8 text-center sm:px-10 sm:py-12">
        <Badge variant="outline" className="mb-4 bg-background/80">传智杯 AI 创新应用挑战赛 · EvidenceTrace 国赛打磨版</Badge>
        <h2 className="mx-auto max-w-3xl text-2xl font-bold tracking-tight sm:text-4xl">
          让每一条 AI 结论，都能精准回溯到双栏原文坐标
        </h2>
        <p className="mx-auto mt-4 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          EvidenceTrace 将几何感知双栏原版翻译、意图路由混合 RRF 检索、声明级数值核验与多模态图表精解整合为端到端可验证科研工作台。
        </p>
        <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
          {onTryDemo && (
            <Button size="lg" onClick={onTryDemo}>
              <PlayCircle className="mr-2 h-4 w-4" />一键体验双栏 PDF 样例<ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          )}
          <Button variant="outline" size="lg" onClick={onUpload}>
            <Upload className="mr-2 h-4 w-4" />上传自己的论文
          </Button>
          {onOpenBenchmark && (
            <Button variant="secondary" size="lg" onClick={onOpenBenchmark}>
              <FlaskConical className="mr-2 h-4 w-4" />实时运行评测基准
            </Button>
          )}
        </div>
        {onTryDemo && (
          <p className="mt-3 text-xs font-medium text-primary">
            无需 API Key · 内置真实双栏矢量 PDF（含柱状图/三线表/上标）与段落级坐标溯源演示
          </p>
        )}
        <p className="mt-2.5 flex items-center justify-center gap-1 text-xs text-muted-foreground">
          <LockKeyhole className="h-3.5 w-3.5" />纯浏览器本地存储 · 支持 DeepSeek / 百炼 Qwen-VL / 硅基流动 / 本地 Ollama 免 Key 离线推理
        </p>
      </section>

      <section>
        <div className="mb-4">
          <h3 className="text-lg font-semibold">核心技术突破</h3>
          <p className="text-sm text-muted-foreground">直击普通 AI 阅读工具“双栏错位、跨语言漏检、引用幻觉、缺乏实证”四大痛点。</p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {highlights.map(({ icon: Icon, title, description }) => (
            <Card key={title} className="bg-card/70">
              <CardContent className="pt-6">
                <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10"><Icon className="h-5 w-5 text-primary" /></div>
                <h4 className="font-semibold">{title}</h4>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section className="rounded-xl border bg-card p-5 sm:p-6">
        <h3 className="text-lg font-semibold">三步完成一次可验证深度研读</h3>
        <div className="mt-5 grid gap-4 md:grid-cols-3">
          {steps.map(({ icon: Icon, title, description }, index) => (
            <div key={title} className="flex gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">{index + 1}</div>
              <div>
                <p className="flex items-center gap-2 font-medium"><Icon className="h-4 w-4 text-primary" />{title}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
