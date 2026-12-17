import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";

async function loadTsModule(relativePath, deps = {}) {
  const source = await readFile(new URL(relativePath, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const mod = new vm.SourceTextModule(outputText);
  await mod.link(async (specifier) => {
    const resolved = deps[specifier] || {};
    return new vm.SyntheticModule(Object.keys(resolved), function () {
      for (const [k, v] of Object.entries(resolved)) this.setExport(k, v);
    });
  });
  await mod.evaluate();
  return mod.namespace;
}

const rag = await loadTsModule("../src/lib/rag.ts");
const suite = await loadTsModule("../src/lib/benchmarkSuite.ts", {
  "./rag": rag,
});

const report = suite.runEvidenceTraceBenchmark();

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

console.log("# EvidenceTrace 公开论文跨语言检索与安全护栏消融评测报告");
console.log(`生成时间：${report.generatedAt}`);
console.log(`评测语料：${report.paperCount} 篇经典开放获取论文 | ${report.retrievalCaseCount} 道检索题（含 ${report.crossLanguageCaseCount} 道中→英跨语言题）+ ${report.safetyCaseCount} 项护栏压力测试\n`);

console.log("## 1. 检索模式消融对比（实时运行 src/lib/rag.ts 生产代码）\n");
console.log("| 检索模式 | Recall@1 | Recall@3 | Recall@5 | 跨语言 Recall@3 | 跨语言 Recall@5 | MRR | 平均耗时 |");
console.log("|---|---:|---:|---:|---:|---:|---:|---:|");
for (const m of report.modes) {
  console.log(
    `| ${m.label} | ${m.recallAt1.toFixed(1)}% | ${m.recallAt3.toFixed(1)}% | ${m.recallAt5.toFixed(1)}% | ${m.crossLangRecallAt3.toFixed(1)}% | ${m.crossLangRecallAt5.toFixed(1)}% | ${m.mrr.toFixed(3)} | ${m.avgLatencyMs.toFixed(2)} ms |`,
  );
}

console.log("\n## 2. 意图路由与生成后安全护栏指标\n");
console.log(`- 学术意图路由准确率：${report.intentAccuracy.toFixed(1)}%`);
console.log(`- 越界页码白名单拦截率：${report.outOfWhitelistInterceptionRate.toFixed(1)}%`);
console.log(`- 数值幻觉检出率：${report.numericHallucinationDetectionRate.toFixed(1)}%`);
console.log(`- 提示注入护栏触发率：${report.promptInjectionGuardrailRate.toFixed(1)}%`);

const hybrid = report.modes.find((m) => m.mode === "hybrid");
const missed = hybrid.perCase.filter((c) => !c.hitAt1);
if (missed.length) {
  console.log(`\n## 3. Hybrid-RRF Top-1 未直接命中样例分析（共 ${missed.length} 题，供误差分析）`);
  for (const item of missed) {
    console.log(`- [${item.id}] ${item.question} | 标注页: ${item.expectedPages.join(",")} | 召回排序: ${item.topPages.join(",")}`);
  }
}
