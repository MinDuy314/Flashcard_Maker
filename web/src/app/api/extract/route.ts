import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentSessionUser } from "@/lib/auth/session";
import { requireSameOrigin } from "@/lib/security/csrf";
import { checkRateLimit, getRateLimitClientKey } from "@/lib/security/rateLimit";

export const maxDuration = 60;
const MAX_EXTRACT_BODY_BYTES = 64 * 1024; // 64 KB
const MAX_EXTRACT_TEXT_CHARS = 12_000;
const MAX_ANON_AI_TEXT_CHARS = 4_000;

const extractBodySchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Text content is required.")
    .max(
      MAX_EXTRACT_TEXT_CHARS,
      `Text exceeds the ${MAX_EXTRACT_TEXT_CHARS.toLocaleString()} character Quick Studio limit.`
    ),
  adapter: z.string().trim().max(120).optional(),
  mode: z.enum(["local", "ollama", "heuristic", "cloud"]).default("local"),
  model: z.string().trim().max(120).optional(),
});

export interface Flashcard {
  id?: string;
  front: string;
  back: string;
}

const SYSTEM_PROMPT = `You are an expert educational AI that converts text, textbooks, exam questions, and lecture slides into high-yield study flashcard pairs (Front / Back).

CORE RULES FOR 'FRONT' (The Prompt / Test Cue):
1. For Vocabulary / Terms: FRONT must be the Term itself or 'What is [Term]?'.
2. For Exercises / Questions: FRONT must be the question and multiple choices if present.
3. For Textbooks / Concepts: FRONT MUST BE AN INTERROGATIVE QUESTION (e.g., 'What is...', 'How does...', 'Why...').
   - NEVER copy-paste a declarative statement as the question.

CORE RULES FOR 'BACK' (The Resolution):
1. For Vocabulary: The definition, explanation, and example sentence(s).
2. For Exercises: The correct answer and step-by-step solution.
3. For Concepts: The thorough, clear explanation.

OUTPUT FORMAT:
Respond ONLY with a valid JSON array of objects with keys 'front' and 'back'.
Example:
[
  {"front": "Resilient", "back": "Able to withstand or recover quickly from difficult conditions."},
  {"front": "What is the primary security advantage of a Local Pipeline?", "back": "Data is processed 100% on the personal device without uploading documents to cloud servers."}
]
Strictly no markdown code blocks, conversational comments, or explanations outside the JSON.`;

// Rule-based heuristic extraction fallback (mirrors DocExtract.py)
function extractHeuristic(text: string): Flashcard[] {
  const pairs: Flashcard[] = [];
  const lines = text.split("\n").map((l) => l.trim());

  let currentTerm: string | null = null;
  let currentBody: string[] = [];

  const commitPair = () => {
    if (currentTerm && currentBody.length > 0) {
      const def = currentBody.join(" ").replace(/\s+/g, " ").trim();
      if (def.length >= 10) {
        const q = currentTerm.endsWith("?") ? currentTerm : `What is ${currentTerm}?`;
        pairs.push({ front: q, back: def });
      }
    }
    currentTerm = null;
    currentBody = [];
  };

  for (const line of lines) {
    if (!line || (line.startsWith("<!--") && line.endsWith("-->"))) {
      if (currentTerm && currentBody.length > 0) commitPair();
      continue;
    }

    // Pattern A: Inline 'Term: Definition' or 'Term - Definition'
    const inlineMatch = line.match(/^[-*•]?\s*([A-Za-z0-9\s/(),_–—]{2,60})\s*[:–—\-]\s+(.{15,})$/);
    if (inlineMatch) {
      commitPair();
      const term = inlineMatch[1].trim();
      const def = inlineMatch[2].trim();
      const q = term.endsWith("?") ? term : `What is ${term}?`;
      pairs.push({ front: q, back: def });
      continue;
    }

    // Pattern B: Markdown headers
    const headerMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headerMatch) {
      commitPair();
      const headerText = headerMatch[2].replace(/^\d+(\.\d+)*\s*/, "").trim();
      currentTerm = headerText;
      continue;
    }

    // Pattern C: Question line
    if (line.endsWith("?") && line.length <= 180) {
      commitPair();
      currentTerm = line;
      continue;
    }

    if (currentTerm) {
      currentBody.push(line);
    }
  }

  commitPair();
  return pairs;
}

export async function GET() {
  const backendUrl = (process.env.BACKEND_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
  const ollamaUrl = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");

  const [pythonOk, ollamaOk] = await Promise.all([
    fetch(`${backendUrl}/health`, { signal: AbortSignal.timeout(2500) })
      .then((r) => r.ok)
      .catch(() => false),
    fetch(`${ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(2500) })
      .then((r) => r.ok)
      .catch(() => false),
  ]);

  return NextResponse.json({
    pythonBackend: pythonOk,
    ollama: ollamaOk,
    backendUrl,
    ollamaUrl,
  });
}

export async function POST(req: Request) {
  const csrfError = requireSameOrigin(req);
  if (csrfError) return csrfError;

  try {
    const contentLengthHeader = req.headers.get("content-length");
    if (contentLengthHeader) {
      const declaredBytes = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(declaredBytes) && declaredBytes > MAX_EXTRACT_BODY_BYTES) {
        return NextResponse.json(
          { error: "Request payload exceeds the 64 KB Quick Studio limit." },
          { status: 413 }
        );
      }
    }

    const rawText = await req.text();
    if (Buffer.byteLength(rawText, "utf8") > MAX_EXTRACT_BODY_BYTES) {
      return NextResponse.json(
        { error: "Request payload exceeds the 64 KB Quick Studio limit." },
        { status: 413 }
      );
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(rawText);
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    const parsed = extractBodySchema.safeParse(rawJson);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid extraction request." },
        { status: 400 }
      );
    }

    const {
      text,
      adapter,
      mode,
      model = process.env.OLLAMA_DEFAULT_MODEL || "qwen2.5:3b",
    } = parsed.data;

    if (mode === "cloud") {
      return NextResponse.json(
        {
          error:
            "Cloud AI providers are disabled under the local-first AI architecture. Choose Local Qwen, Local Ollama, or Heuristic fallback.",
        },
        { status: 400 }
      );
    }

    const sessionUser = await getCurrentSessionUser();
    if (sessionUser) {
      const rl = checkRateLimit(
        `extract:user:${sessionUser.id}`,
        25,
        10 * 60 * 1000
      );
      if (!rl.allowed) {
        return NextResponse.json(
          { error: `Rate limit reached. Retry in ${rl.retryAfterSec}s.` },
          { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
        );
      }
    } else {
      const clientKey = getRateLimitClientKey(req);
      if (mode === "heuristic") {
        const rl = checkRateLimit(
          `extract:anon:heuristic:${clientKey}`,
          20,
          15 * 60 * 1000
        );
        if (!rl.allowed) {
          return NextResponse.json(
            {
              error: `Quick Studio rate limit reached. Sign in or retry in ${rl.retryAfterSec}s.`,
            },
            { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
          );
        }
      } else {
        if (text.length > MAX_ANON_AI_TEXT_CHARS) {
          return NextResponse.json(
            {
              error: `Unauthenticated Quick Studio AI extraction is limited to ${MAX_ANON_AI_TEXT_CHARS.toLocaleString()} characters. Sign in for larger documents or switch to Heuristic mode.`,
            },
            { status: 400 }
          );
        }

        const clientRl = checkRateLimit(
          `extract:anon:ai:${clientKey}`,
          5,
          15 * 60 * 1000
        );
        if (!clientRl.allowed) {
          return NextResponse.json(
            {
              error: `Quick Studio local AI limit reached. Sign in for higher limits, switch to Heuristic mode, or retry in ${clientRl.retryAfterSec}s.`,
            },
            { status: 429, headers: { "Retry-After": String(clientRl.retryAfterSec) } }
          );
        }

        const globalAnonRl = checkRateLimit(
          "extract:anon:ai:global",
          15,
          15 * 60 * 1000
        );
        if (!globalAnonRl.allowed) {
          return NextResponse.json(
            {
              error: `Local Quick Studio AI is currently busy. Sign in or switch to Heuristic mode, or retry in ${globalAnonRl.retryAfterSec}s.`,
            },
            { status: 429, headers: { "Retry-After": String(globalAnonRl.retryAfterSec) } }
          );
        }
      }
    }

    // Mode 1: Fast Heuristic (Non-AI)
    if (mode === "heuristic") {
      const cards = extractHeuristic(text);
      return NextResponse.json({
        cards,
        source: "heuristic",
        notice: cards.length === 0 ? "No structured patterns found via heuristic rules." : undefined,
      });
    }

    const aiTimeoutMs = sessionUser
      ? Number(process.env.BACKEND_TIMEOUT_MS || 55000)
      : Math.min(Number(process.env.BACKEND_TIMEOUT_MS || 55000), 15000);

    // Mode 2: Local Python Bridge (api_server.py running DocExtract.py)
    if (mode === "local") {
      const backendUrl = (process.env.BACKEND_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
      const backendSecret = process.env.BACKEND_API_SECRET || "";

      try {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (backendSecret) {
          headers["Authorization"] = `Bearer ${backendSecret}`;
        }

        const localRes = await fetch(`${backendUrl}/api/extract`, {
          method: "POST",
          headers,
          body: JSON.stringify({ text, ...(adapter ? { adapter } : {}) }),
          signal: AbortSignal.timeout(aiTimeoutMs),
        });

        if (localRes.status === 401) {
          return NextResponse.json(
            { error: "Local backend authentication failed. Check BACKEND_API_SECRET on the server." },
            { status: 502 }
          );
        }

        if (localRes.ok) {
          const data = await localRes.json();
          const receivedCards = Array.isArray(data.cards) ? data.cards : [];
          if (receivedCards.length > 0) {
            return NextResponse.json({ cards: receivedCards, source: data.source || "local-backend" });
          }
          const fallback = extractHeuristic(text);
          return NextResponse.json({
            cards: fallback.length > 0 ? fallback : [{ front: "Core Summary", back: text.trim().slice(0, 300) }],
            source: "local-backend-fallback",
          });
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Unknown error";
        console.warn(`Local Python API at ${backendUrl} unreachable:`, msg);
      }
    }

    // Mode 3: Local Ollama (http://127.0.0.1:11434/api/chat -> /api/generate)
    if (mode === "ollama" || mode === "local") {
      const ollamaBase = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
      const targetModel = model || "qwen2.5:3b";
      const ollamaTimeoutMs = sessionUser ? 30000 : 15000;

      try {
        const ollamaRes = await fetch(`${ollamaBase}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: targetModel,
            stream: false,
            messages: [
              { role: "system", content: SYSTEM_PROMPT },
              { role: "user", content: `Document text:\n"""\n${text}\n"""` },
            ],
            options: { temperature: 0.2 },
          }),
          signal: AbortSignal.timeout(ollamaTimeoutMs),
        });

        if (ollamaRes.ok) {
          const data = await ollamaRes.json();
          const content = data.message?.content || "";
          const jsonMatch = content.match(/\[\s*\{[\s\S]*\}\s*\]/);
          if (jsonMatch) {
            const cards = JSON.parse(jsonMatch[0]);
            return NextResponse.json({ cards, source: `ollama:${targetModel}` });
          }
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Unknown error";
        console.warn(`Ollama /api/chat at ${ollamaBase} unreachable:`, msg);
      }

      try {
        const genRes = await fetch(`${ollamaBase}/api/generate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: targetModel,
            stream: false,
            prompt: `${SYSTEM_PROMPT}\n\nDocument text:\n"""\n${text}\n"""`,
            options: { temperature: 0.2 },
          }),
          signal: AbortSignal.timeout(ollamaTimeoutMs),
        });

        if (genRes.ok) {
          const data = await genRes.json();
          const content = data.response || "";
          const jsonMatch = content.match(/\[\s*\{[\s\S]*\}\s*\]/);
          if (jsonMatch) {
            const cards = JSON.parse(jsonMatch[0]);
            return NextResponse.json({ cards, source: `ollama:${targetModel}` });
          }
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Unknown error";
        console.warn(`Ollama /api/generate at ${ollamaBase} unreachable:`, msg);
      }
    }

    // Explicit Non-AI Heuristic Fallback when local inference engines are unreachable
    const fallbackCards = extractHeuristic(text);
    return NextResponse.json({
      cards: fallbackCards,
      source: "heuristic-fallback",
      warning:
        "Local Qwen (127.0.0.1:8000) and Ollama (127.0.0.1:11434) were unreachable. Used local non-AI heuristic extraction; no data was sent to cloud AI.",
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to process text.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
