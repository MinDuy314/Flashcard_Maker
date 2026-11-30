import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { generateFlashcardsLocal } from "@/lib/ai/generation";
import { LocalAIUnavailableError } from "@/lib/ai/localClient";
import { requireSameOrigin } from "@/lib/security/csrf";

export const maxDuration = 60;

const requestSchema = z.object({
  text: z.string().trim().min(10, "Provide at least 10 characters of study material."),
  mode: z.enum(["quick", "advanced"]).default("quick"),
  engine: z.enum(["local-qwen", "ollama", "heuristic"]).default("local-qwen"),
  ollamaModel: z.string().trim().optional(),
  loraAdapter: z.string().trim().optional(),
  difficulty: z.enum(["beginner", "intermediate", "advanced"]).optional(),
  cardCount: z.number().int().min(1).max(30).optional(),
  cardTypes: z.array(z.enum(["qa", "definition", "cloze", "mcq"])).optional(),
  language: z.string().trim().min(2).max(20).optional(),
  focusTopics: z.string().trim().max(400).optional(),
  includeCitations: z.boolean().optional(),
  sourceRefId: z.string().optional(),
  sourceTitle: z.string().optional(),
  segments: z
    .array(
      z.object({
        label: z.string().optional(),
        pageNumber: z.number().int().positive().optional(),
        startSec: z.number().nonnegative().optional(),
        endSec: z.number().nonnegative().optional(),
        sectionHeading: z.string().optional(),
        text: z.string(),
      })
    )
    .optional(),
});

export async function POST(req: Request) {
  const csrfError = requireSameOrigin(req);
  if (csrfError) return csrfError;

  const auth = await requireAuthenticatedUser();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid generation request." },
        { status: 400 }
      );
    }

    const result = await generateFlashcardsLocal({
      text: parsed.data.text,
      mode: parsed.data.mode,
      engine: parsed.data.engine,
      ollamaModel: parsed.data.ollamaModel,
      loraAdapter: parsed.data.loraAdapter,
      difficulty: parsed.data.difficulty,
      cardCount: parsed.data.cardCount,
      cardTypes: parsed.data.cardTypes,
      language: parsed.data.language,
      focusTopics: parsed.data.focusTopics,
      includeCitations: parsed.data.includeCitations,
      sourceRefId: parsed.data.sourceRefId,
      sourceTitle: parsed.data.sourceTitle,
      segments: parsed.data.segments?.map((s) => ({
        label: s.label,
        pageNumber: s.pageNumber,
        startSec: s.startSec,
        endSec: s.endSec,
        sectionHeading: s.sectionHeading,
        text: s.text,
      })),
    });

    return NextResponse.json({
      cards: result.cards,
      engineUsed: result.engineUsed,
      rejectedCount: result.rejectedCount,
      localOnly: true,
    });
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
    return NextResponse.json(
      { error: "Flashcard generation failed." },
      { status: 500 }
    );
  }
}
