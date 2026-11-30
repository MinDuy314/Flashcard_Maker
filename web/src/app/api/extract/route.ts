import { NextResponse } from "next/server";

export const maxDuration = 60;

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
  try {
    const body = await req.json();
    const {
      text,
      adapter,
      mode = "local", // "local" | "ollama" | "cloud" | "heuristic"
      apiBase = process.env.LLM_API_BASE || "http://127.0.0.1:8000",
      apiKey = process.env.LLM_API_KEY || "",
      model = process.env.LLM_MODEL || "qwen2.5:3b",
    } = body;

    if (!text || typeof text !== "string" || text.trim().length === 0) {
      return NextResponse.json({ error: "Text content is required." }, { status: 400 });
    }

    // Mode 1: Fast Heuristic
    if (mode === "heuristic") {
      const cards = extractHeuristic(text);
      return NextResponse.json({
        cards,
        source: "heuristic",
        notice: cards.length === 0 ? "No structured patterns found via heuristic rules." : undefined,
      });
    }

    // Mode 2: Local / Tailscale Funnel Python Bridge (api_server.py running DocExtract.py)
    if (mode === "local") {
      const backendUrl = (process.env.BACKEND_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
      const backendSecret = process.env.BACKEND_API_SECRET || "";
      const timeoutMs = Number(process.env.BACKEND_TIMEOUT_MS || 55000);

      try {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (backendSecret) {
          headers["Authorization"] = `Bearer ${backendSecret}`;
        }

        const localRes = await fetch(`${backendUrl}/api/extract`, {
          method: "POST",
          headers,
          body: JSON.stringify({ text, ...(adapter ? { adapter } : {}) }),
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (localRes.status === 401) {
          return NextResponse.json(
            { error: "Backend authentication failed. Check BACKEND_API_SECRET on Vercel and your laptop." },
            { status: 502 }
          );
        }

        if (localRes.ok) {
          const data = await localRes.json();
          const receivedCards = Array.isArray(data.cards) ? data.cards : [];
          if (receivedCards.length > 0) {
            return NextResponse.json({ cards: receivedCards, source: data.source || "local-backend" });
          }
          // If local server returned empty, generate fallback cards
          const fallback = extractHeuristic(text);
          return NextResponse.json({
            cards: fallback.length > 0 ? fallback : [{ front: "Core Summary", back: text.trim().slice(0, 300) }],
            source: "local-backend-fallback",
          });
        }
      } catch (err: any) {
        console.warn(`Backend API at ${backendUrl} unreachable:`, err.message);
      }
      // If local server is not running, gracefully try Ollama or fallback to Heuristic
    }

    // Mode 3: Local Ollama (http://127.0.0.1:11434/api/chat -> /api/generate)
    if (mode === "ollama" || mode === "local") {
      const ollamaBase = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
      const targetModel = model || "qwen2.5:3b";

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
          signal: AbortSignal.timeout(30000),
        });

        if (ollamaRes.ok) {
          const data = await ollamaRes.json();
          const content = data.message?.content || "";
          const jsonMatch = content.match(/\[\s*\{[\s\S]*\}\s*\]/);
          if (jsonMatch) {
            const cards = JSON.parse(jsonMatch[0]);
            return NextResponse.json({ cards, source: "ollama" });
          }
        }
      } catch (err: any) {
        console.warn(`Ollama /api/chat at ${ollamaBase} unreachable:`, err.message);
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
          signal: AbortSignal.timeout(30000),
        });

        if (genRes.ok) {
          const data = await genRes.json();
          const content = data.response || "";
          const jsonMatch = content.match(/\[\s*\{[\s\S]*\}\s*\]/);
          if (jsonMatch) {
            const cards = JSON.parse(jsonMatch[0]);
            return NextResponse.json({ cards, source: "ollama" });
          }
        }
      } catch (err: any) {
        console.warn(`Ollama /api/generate at ${ollamaBase} unreachable:`, err.message);
      }
    }

    // Mode 4: Cloud OpenAI-compatible endpoint (OpenRouter, Groq, Together, DeepSeek)
    if (mode === "cloud" || (apiKey && apiKey.length > 0)) {
      try {
        const endpoint = apiBase.endsWith("/chat/completions")
          ? apiBase
          : `${apiBase.replace(/\/+$/, "")}/chat/completions`;

        const cloudRes = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: model || "qwen/qwen-2.5-7b-instruct",
            messages: [
              { role: "system", content: SYSTEM_PROMPT },
              { role: "user", content: `Document text:\n"""\n${text}\n"""` },
            ],
            temperature: 0.2,
          }),
        });

        if (cloudRes.ok) {
          const data = await cloudRes.json();
          const content = data.choices?.[0]?.message?.content || "";
          const jsonMatch = content.match(/\[\s*\{[\s\S]*\}\s*\]/);
          if (jsonMatch) {
            const cards = JSON.parse(jsonMatch[0]);
            return NextResponse.json({ cards, source: "cloud" });
          }
        }
      } catch (err: any) {
        console.error("Cloud LLM request failed:", err.message);
      }
    }

    // Final Fallback: Heuristic extraction so user always receives results
    const fallbackCards = extractHeuristic(text);
    return NextResponse.json({
      cards: fallbackCards,
      source: "heuristic-fallback",
      warning:
        "Local Qwen server (127.0.0.1:8000 / Ollama) was not detected. Extracted flashcards using fast rule-based parser.",
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || "Failed to process text." }, { status: 500 });
  }
}
