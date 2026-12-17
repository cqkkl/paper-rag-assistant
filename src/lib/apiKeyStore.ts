import type { AiProviderId, IAiProviderConfig } from "./types";

// API Key 与多模型兼容端点本地存储管理
const NS = "paper-rag-assistant";
const KEY_NAME = "deepseek-api-key";
const REMEMBER_NAME = "remember-api-key";
const PROVIDER_CONFIG_NAME = "ai-provider-config";
export const API_KEY_CHANGED_EVENT = "paper-rag:api-key-changed";

export interface AiProviderPreset extends IAiProviderConfig {
  name: string;
  description: string;
  keyPlaceholder: string;
}

export const AI_PROVIDER_PRESETS: Record<AiProviderId, AiProviderPreset> = {
  deepseek: {
    providerId: "deepseek",
    name: "DeepSeek 官方",
    description: "性价比高，适合英文论文翻译与学术问答",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    visionModel: "",
    embeddingModel: "",
    requiresKey: true,
    keyPlaceholder: "sk-...",
  },
  qwen: {
    providerId: "qwen",
    name: "阿里云百炼 / 通义千问",
    description: "支持 Qwen-Plus、Qwen-VL 图表精解与 text-embedding-v3 稠密向量",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
    visionModel: "qwen-vl-plus",
    embeddingModel: "text-embedding-v3",
    requiresKey: true,
    keyPlaceholder: "sk-...",
  },
  siliconflow: {
    providerId: "siliconflow",
    name: "硅基流动 SiliconFlow",
    description: "聚合 DeepSeek-V3、Qwen2.5-VL 视觉与 BGE-M3 多语言稠密向量",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "deepseek-ai/DeepSeek-V3",
    visionModel: "Qwen/Qwen2.5-VL-72B-Instruct",
    embeddingModel: "BAAI/bge-m3",
    requiresKey: true,
    keyPlaceholder: "sk-...",
  },
  openai: {
    providerId: "openai",
    name: "OpenAI 兼容接口",
    description: "标准 OpenAI 对话、视觉与 text-embedding-3 向量接口",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    visionModel: "gpt-4o",
    embeddingModel: "text-embedding-3-small",
    requiresKey: true,
    keyPlaceholder: "sk-...",
  },
  ollama: {
    providerId: "ollama",
    name: "本地 Ollama（离线隐私）",
    description: "零外发、免 Key，支持本地对话、LLaVA 视觉与 nomic-embed-text 向量",
    baseUrl: "http://localhost:11434/v1",
    model: "qwen2.5:7b",
    visionModel: "llava:latest",
    embeddingModel: "nomic-embed-text",
    requiresKey: false,
    keyPlaceholder: "本地 Ollama 无需填写 Key（可留空）",
  },
  custom: {
    providerId: "custom",
    name: "自定义 OpenAI 兼容端点",
    description: "适配校内推理节点、vLLM、OneAPI 或企业网关",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    visionModel: "",
    embeddingModel: "",
    requiresKey: true,
    keyPlaceholder: "sk-...",
  },
};

export function getDefaultProviderConfig(providerId: AiProviderId = "deepseek"): IAiProviderConfig {
  const preset = AI_PROVIDER_PRESETS[providerId] ?? AI_PROVIDER_PRESETS.deepseek;
  return {
    providerId: preset.providerId,
    baseUrl: preset.baseUrl,
    model: preset.model,
    visionModel: preset.visionModel,
    embeddingModel: preset.embeddingModel,
    requiresKey: preset.requiresKey,
  };
}

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "") || AI_PROVIDER_PRESETS.deepseek.baseUrl;
}

export function getProviderConfig(): IAiProviderConfig {
  try {
    const raw = sessionStorage.getItem(`${NS}:${PROVIDER_CONFIG_NAME}`)
      || localStorage.getItem(`${NS}:${PROVIDER_CONFIG_NAME}`);
    if (!raw) return getDefaultProviderConfig("deepseek");
    const parsed = JSON.parse(raw) as Partial<IAiProviderConfig>;
    const providerId: AiProviderId = parsed.providerId && parsed.providerId in AI_PROVIDER_PRESETS
      ? parsed.providerId
      : "deepseek";
    const fallback = getDefaultProviderConfig(providerId);
    return {
      providerId,
      baseUrl: normalizeBaseUrl(parsed.baseUrl || fallback.baseUrl),
      model: parsed.model?.trim() || fallback.model,
      visionModel: parsed.visionModel !== undefined ? parsed.visionModel.trim() : fallback.visionModel,
      embeddingModel: parsed.embeddingModel !== undefined ? parsed.embeddingModel.trim() : fallback.embeddingModel,
      requiresKey: typeof parsed.requiresKey === "boolean" ? parsed.requiresKey : fallback.requiresKey,
    };
  } catch {
    return getDefaultProviderConfig("deepseek");
  }
}

export function setProviderConfig(config: IAiProviderConfig, remember = isApiKeyRemembered()): void {
  try {
    const normalized: IAiProviderConfig = {
      ...config,
      baseUrl: normalizeBaseUrl(config.baseUrl),
      model: config.model.trim() || getDefaultProviderConfig(config.providerId).model,
      visionModel: config.visionModel?.trim() || "",
      embeddingModel: config.embeddingModel?.trim() || "",
    };
    const serialized = JSON.stringify(normalized);
    sessionStorage.removeItem(`${NS}:${PROVIDER_CONFIG_NAME}`);
    localStorage.removeItem(`${NS}:${PROVIDER_CONFIG_NAME}`);
    if (remember) {
      localStorage.setItem(`${NS}:${PROVIDER_CONFIG_NAME}`, serialized);
    } else {
      sessionStorage.setItem(`${NS}:${PROVIDER_CONFIG_NAME}`, serialized);
    }
    window.dispatchEvent(new Event(API_KEY_CHANGED_EVENT));
  } catch {
    // 隐私模式静默失败
  }
}

export function getApiKey(): string {
  try {
    return sessionStorage.getItem(`${NS}:${KEY_NAME}`)
      || localStorage.getItem(`${NS}:${KEY_NAME}`)
      || "";
  } catch {
    return "";
  }
}

export function setApiKey(key: string, remember = false): void {
  try {
    sessionStorage.removeItem(`${NS}:${KEY_NAME}`);
    localStorage.removeItem(`${NS}:${KEY_NAME}`);
    if (remember) {
      if (key) localStorage.setItem(`${NS}:${KEY_NAME}`, key);
      localStorage.setItem(`${NS}:${REMEMBER_NAME}`, "true");
    } else {
      if (key) sessionStorage.setItem(`${NS}:${KEY_NAME}`, key);
      localStorage.removeItem(`${NS}:${REMEMBER_NAME}`);
    }
    window.dispatchEvent(new Event(API_KEY_CHANGED_EVENT));
  } catch {
    // 隐私模式静默失败
  }
}

export function clearApiKey(): void {
  try {
    sessionStorage.removeItem(`${NS}:${KEY_NAME}`);
    localStorage.removeItem(`${NS}:${KEY_NAME}`);
    localStorage.removeItem(`${NS}:${REMEMBER_NAME}`);
    window.dispatchEvent(new Event(API_KEY_CHANGED_EVENT));
  } catch {
    // 隐私模式静默失败
  }
}

export function isApiKeyRemembered(): boolean {
  try {
    return localStorage.getItem(`${NS}:${REMEMBER_NAME}`) === "true";
  } catch {
    return false;
  }
}

export function hasApiKey(): boolean {
  const config = getProviderConfig();
  if (!config.requiresKey) return true;
  return getApiKey().length > 10;
}

export function hasVisionModelConfigured(): boolean {
  const config = getProviderConfig();
  return hasApiKey() && Boolean(config.visionModel?.trim());
}
