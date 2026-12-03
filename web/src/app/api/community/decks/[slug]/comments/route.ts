import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { requireSameOrigin } from "@/lib/security/csrf";
import { checkRateLimit } from "@/lib/security/rateLimit";
import {
  addDeckComment,
  getPublicDeckBySlug,
  listDeckComments,
} from "@/lib/community/repository";
import { ensureDemoCommunitySeeded } from "@/lib/community/demoSeeder";

const commentSchema = z.object({
  body: z
    .string()
    .trim()
    .min(2, "Comment cannot be empty.")
    .max(600, "Comment must be 600 characters or fewer."),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  await ensureDemoCommunitySeeded();
  const { slug } = await context.params;
  const deck = await getPublicDeckBySlug(slug);
  if (!deck) {
    return NextResponse.json({ error: "Deck not found." }, { status: 404 });
  }
  const comments = await listDeckComments(deck.id);
  return NextResponse.json({ comments });
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const csrfError = requireSameOrigin(req);
  if (csrfError) return csrfError;

  const auth = await requireAuthenticatedUser();
  if (auth.errorResponse) return auth.errorResponse;

  if (auth.user.isDemo) {
    return NextResponse.json(
      { error: "Demo sandbox accounts cannot post public comments." },
      { status: 403 }
    );
  }

  const rl = checkRateLimit(`comment:${auth.user.id}`, 20, 10 * 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Too many comments. Try again in ${rl.retryAfterSec}s.` },
      { status: 429 }
    );
  }

  const { slug } = await context.params;
  const deck = await getPublicDeckBySlug(slug);
  if (!deck) {
    return NextResponse.json({ error: "Deck not found." }, { status: 404 });
  }

  try {
    const body = await req.json();
    const parsed = commentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid comment." },
        { status: 400 }
      );
    }

    const comment = await addDeckComment({
      deckId: deck.id,
      userId: auth.user.id,
      authorName: auth.user.name,
      body: parsed.data.body,
    });
    return NextResponse.json({ comment }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Failed to post comment." }, { status: 500 });
  }
}
