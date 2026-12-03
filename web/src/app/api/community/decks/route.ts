import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { requireSameOrigin } from "@/lib/security/csrf";
import { checkRateLimit } from "@/lib/security/rateLimit";
import {
  listPublicDecks,
  publishPublicDeck,
} from "@/lib/community/repository";
import { ensureDemoCommunitySeeded } from "@/lib/community/demoSeeder";

export const dynamic = "force-dynamic";

const publishSchema = z.object({
  title: z.string().trim().min(2).max(140),
  description: z.string().trim().max(500).default(""),
  tags: z.array(z.string().trim().max(40)).max(10).default([]),
  originDeckId: z.string().nullable().optional(),
  originAuthorName: z.string().nullable().optional(),
  cards: z
    .array(
      z.object({
        cardType: z.enum(["qa", "definition", "cloze", "mcq"]).default("qa"),
        front: z.string().trim().min(1).max(1000),
        back: z.string().trim().min(1).max(2000),
        clozeText: z.string().nullable().optional(),
        choices: z.array(z.string()).nullable().optional(),
        correctChoiceIndex: z.number().int().nullable().optional(),
        difficulty: z.enum(["beginner", "intermediate", "advanced"]).default("intermediate"),
        language: z.string().default("en"),
      })
    )
    .min(1, "Deck must contain at least 1 card to publish.")
    .max(300),
});

export async function GET(req: Request) {
  await ensureDemoCommunitySeeded();
  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q") || undefined;
  const tag = searchParams.get("tag") || undefined;
  const decks = await listPublicDecks({ query: q, tag });
  return NextResponse.json({ decks });
}

export async function POST(req: Request) {
  const csrfError = requireSameOrigin(req);
  if (csrfError) return csrfError;

  const auth = await requireAuthenticatedUser();
  if (auth.errorResponse) return auth.errorResponse;

  if (auth.user.isDemo) {
    return NextResponse.json(
      { error: "Demo sandbox accounts cannot publish to the public library." },
      { status: 403 }
    );
  }

  const rl = checkRateLimit(`publish:${auth.user.id}`, 10, 60 * 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Publish rate limit reached. Try again in ${rl.retryAfterSec}s.` },
      { status: 429 }
    );
  }

  try {
    const body = await req.json();
    const parsed = publishSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid deck payload." },
        { status: 400 }
      );
    }

    const published = await publishPublicDeck({
      authorUserId: auth.user.id,
      authorName: auth.user.name,
      deck: {
        title: parsed.data.title,
        description: parsed.data.description,
        tags: parsed.data.tags,
        originDeckId: parsed.data.originDeckId ?? null,
        originAuthorName: parsed.data.originAuthorName ?? null,
      },
      cards: parsed.data.cards.map((c) => ({
        cardType: c.cardType,
        front: c.front,
        back: c.back,
        clozeText: c.clozeText ?? null,
        choices: c.choices ?? null,
        correctChoiceIndex: c.correctChoiceIndex ?? null,
        difficulty: c.difficulty,
        language: c.language,
      })),
    });

    return NextResponse.json({ deck: published }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to publish deck." },
      { status: 400 }
    );
  }
}
