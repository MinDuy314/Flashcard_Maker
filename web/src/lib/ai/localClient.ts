import type { LocalEnginePreference } from "@/types";

export class LocalAIUnavailableError extends Error {
  code: string;
  engine: LocalEnginePreference;
  statusCode: number;

  constructor(
    message: string,
    engine: LocalEnginePreference,
    code = "LOCAL_AI_UNAVAILABLE",
    statusCode = 503
  ) {
    super(message);
    this.name = "LocalAIUnavailableError";
    this.engine = engine;
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface LocalModelHealthReport {
  localAiAvailable: boolean;
  cloudAiEnabled: false;
  pythonQwen: {
    reachable: boolean;
    llmReady: boolean;
    model: string | null;
    availableAdapters: string[];
    markitdownAvailable: boolean;
    pymupdfAvailable: boolean;
    youtubeAvailable: boolean;
  };
  ollama: {
    reachable: boolean;
    models: string[];
  };
}

export async function checkLocalModelHealth(): Promise<LocalModelHealthReport> {
  const backendUrl = (
    process.env.BACKEND_URL || "http://127.0.0.1:8000"
  ).replace(/\/+$/, "");
  const ollamaUrl = (
    process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434"
  ).replace(/\/+$/, "");

  const [pyRes, olRes] = await Promise.all([
    fetch(`${backendUrl}/health`, { signal: AbortSignal.timeout(2500) })
      .then(async (r) => (r.ok ? r.json() : null))
      .catch(() => null),
    fetch(`${ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(2500) })
      .then(async (r) => (r.ok ? r.json() : null))
      .catch(() => null),
  ]);

  const pythonReachable = Boolean(pyRes && pyRes.status === "healthy");
  const pythonLlmReady = Boolean(
    pythonReachable && (pyRes.mlx_available || pyRes.transformers_available)
  );
  const ollamaModels: string[] = Array.isArray(olRes?.models)
    ? olRes.models
        .map((m: { name?: string }) => m?.name)
        .filter((n: unknown): n is string => typeof n === "string")
    : [];
  const ollamaReachable = Boolean(olRes);

  return {
    localAiAvailable: pythonLlmReady || ollamaReachable,
    cloudAiEnabled: false,
    pythonQwen: {
      reachable: pythonReachable,
      llmReady: pythonLlmReady,
      model: typeof pyRes?.model === "string" ? pyRes.model : null,
      availableAdapters: Array.isArray(pyRes?.available_adapters)
        ? pyRes.available_adapters
        : [],
      markitdownAvailable: Boolean(pyRes?.markitdown_available),
      pymupdfAvailable: Boolean(pyRes?.pymupdf_available),
      youtubeAvailable: Boolean(pyRes?.youtube_transcript_available),
    },
    ollama: {
      reachable: ollamaReachable,
      models: ollamaModels,
    },
  };
}

export interface LocalCompletionRequest {
  engine: "local-qwen" | "ollama";
  systemPrompt: string;
  userPrompt: string;
  ollamaModel?: string;
  loraAdapter?: string;
  maxTokens?: number;
}

/**
 * Executes inference strictly against local engines (Python Qwen or local Ollama).
 * Never routes to cloud AI services.
 */
export async function runLocalCompletion(
  req: LocalCompletionRequest
): Promise<{ content: string; engineUsed: string }> {
  if (req.engine === "local-qwen") {
    const backendUrl = (
      process.env.BACKEND_URL || "http://127.0.0.1:8000"
    ).replace(/\/+$/, "");
    const backendSecret = process.env.BACKEND_API_SECRET || "";
    const timeoutMs = Number(process.env.BACKEND_TIMEOUT_MS || 55000);

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (backendSecret) {
        headers["Authorization"] = `Bearer ${backendSecret}`;
      }

      const res = await fetch(`${backendUrl}/api/ai/chat`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          systemPrompt: req.systemPrompt,
          userPrompt: req.userPrompt,
          adapter: req.loraAdapter,
          maxTokens: req.maxTokens ?? 1400,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.status === 401) {
        throw new LocalAIUnavailableError(
          "Local Python backend rejected BACKEND_API_SECRET.",
          "local-qwen",
          "BACKEND_AUTH_FAILED",
          502
        );
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new LocalAIUnavailableError(
          data.error || "Local Qwen server could not complete inference.",
          "local-qwen",
          "LOCAL_QWEN_UNAVAILABLE",
          res.status === 503 ? 503 : 502
        );
      }

      if (typeof data.content !== "string" || !data.content.trim()) {
        throw new LocalAIUnavailableError(
          "Local Qwen returned an empty response.",
          "local-qwen",
          "EMPTY_MODEL_RESPONSE",
          502
        );
      }

      return {
        content: data.content,
        engineUsed: typeof data.source === "string" ? data.source : "local-qwen",
      };
    } catch (err) {
      if (err instanceof LocalAIUnavailableError) throw err;
      throw new LocalAIUnavailableError(
        `Local Qwen server (${backendUrl}) is unreachable. Start \`python api_server.py\` or switch to Local Ollama / Heuristic fallback.`,
        "local-qwen",
        "LOCAL_QWEN_OFFLINE",
        503
      );
    }
  }

  // Local Ollama
  const ollamaBase = (
    process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434"
  ).replace(/\/+$/, "");
  const model =
    req.ollamaModel?.trim() ||
    process.env.OLLAMA_DEFAULT_MODEL ||
    "qwen2.5:3b";

  try {
    const res = await fetch(`${ollamaBase}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: "system", content: req.systemPrompt },
          { role: "user", content: req.userPrompt },
        ],
        options: { temperature: 0.2 },
      }),
      signal: AbortSignal.timeout(45000),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new LocalAIUnavailableError(
        `Local Ollama (${model}) returned HTTP ${res.status}: ${errBody.slice(0, 160)}`,
        "ollama",
        "OLLAMA_ERROR",
        502
      );
    }

    const data = await res.json();
    const content = data?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw new LocalAIUnavailableError(
        `Local Ollama (${model}) returned an empty response.`,
        "ollama",
        "EMPTY_MODEL_RESPONSE",
        502
      );
    }

    return { content, engineUsed: `ollama:${model}` };
  } catch (err) {
    if (err instanceof LocalAIUnavailableError) throw err;
    throw new LocalAIUnavailableError(
      `Local Ollama daemon (${ollamaBase}) is unreachable. Start Ollama or switch to Local Qwen / Heuristic fallback.`,
      "ollama",
      "OLLAMA_OFFLINE",
      503
    );
  }
}
