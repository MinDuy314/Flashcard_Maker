import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { generateSummaryLocal } from "@/lib/ai/generation";
import { LocalAIUnavailableError } from "@/lib/ai/localClient";
import { requireSameOrigin } from "@/lib/security/csrf";

export const maxDuration = 60;

const summarizeSchema = z.object({
  text: z.string().trim().min(20, "Provide at least 20 characters to summarize."),
  title: z.string().trim().max(160).optional(),
  engine: z.enum(["local-qwen", "ollama", "heuristic"]).default("local-qwen"),
  ollamaModel: z.string().trim().optional(),
  loraAdapter: z.string().trim().optional(),
});

export async function POST(req: Request) {
  const csrfError = requireSameOrigin(req);
  if (csrfError) return csrfError;

  const auth = await requireAuthenticatedUser();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = summarizeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid summarize request." },
        { status: 400 }
      );
    }

    const res = await generateSummaryLocal({
      text: parsed.data.text,
      title: parsed.data.title,
      engine: parsed.data.engine,
      ollamaModel: parsed.data.ollamaModel,
      loraAdapter: parsed.data.loraAdapter,
    });
    return NextResponse.json({ ...res, localOnly: true });
  } catch (err) {
    if (err instanceof LocalAIUnavailableError) {
      return NextResponse.json(
        {
          error: err.message,
          code: err.code,
          engine: err.engine,
          allowHeuristicFallback: true,
        },
        { status: err.statusCode }
      );
    }
    return NextResponse.json({ error: "Summarization failed." }, { status: 500 });
  }
}
