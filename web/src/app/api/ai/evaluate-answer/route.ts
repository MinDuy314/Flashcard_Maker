import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { evaluateTypedAnswerLocal } from "@/lib/ai/evaluateAnswer";
import { LocalAIUnavailableError } from "@/lib/ai/localClient";
import { requireSameOrigin } from "@/lib/security/csrf";

export const maxDuration = 45;

const evaluateSchema = z.object({
  question: z.string().trim().min(1),
  referenceAnswer: z.string().trim().min(1),
  userAnswer: z.string().trim().min(1, "Please enter an answer before evaluating."),
  engine: z.enum(["local-qwen", "ollama"]).default("local-qwen"),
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
    const parsed = evaluateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid evaluation input." },
        { status: 400 }
      );
    }

    const res = await evaluateTypedAnswerLocal({
      question: parsed.data.question,
      referenceAnswer: parsed.data.referenceAnswer,
      userAnswer: parsed.data.userAnswer,
      engine: parsed.data.engine,
      ollamaModel: parsed.data.ollamaModel,
      loraAdapter: parsed.data.loraAdapter,
    });
    return NextResponse.json({
      ...res,
      localOnly: true,
    });
  } catch (err) {
    if (err instanceof LocalAIUnavailableError) {
      return NextResponse.json(
        {
          error: err.message,
          code: err.code,
          fallbackMode: "self_rate",
        },
        { status: err.statusCode }
      );
    }
    return NextResponse.json(
      { error: "Unable to evaluate answer." },
      { status: 500 }
    );
  }
}
