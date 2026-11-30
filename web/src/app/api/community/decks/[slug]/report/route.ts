import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { requireSameOrigin } from "@/lib/security/csrf";
import { checkRateLimit } from "@/lib/security/rateLimit";
import {
  getPublicDeckBySlug,
  reportPublicDeck,
} from "@/lib/community/repository";

const reportSchema = z.object({
  reason: z.string().trim().min(3).max(120),
  details: z.string().trim().max(500).optional(),
});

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
      { error: "Demo sandbox accounts cannot submit moderation reports." },
      { status: 403 }
    );
  }

  const rl = checkRateLimit(`report:${auth.user.id}`, 10, 60 * 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Report limit reached. Try again in ${rl.retryAfterSec}s.` },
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
    const parsed = reportSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid report payload." },
        { status: 400 }
      );
    }

    const result = await reportPublicDeck({
      deckId: deck.id,
      reporterUserId: auth.user.id,
      reason: parsed.data.reason,
      details: parsed.data.details,
    });

    return NextResponse.json({
      ok: true,
      hiddenByModeration: result.hiddenByModeration,
      message: result.hiddenByModeration
        ? "Thank you. This deck has been temporarily hidden for moderation review."
        : "Report recorded for moderation review.",
    });
  } catch {
    return NextResponse.json({ error: "Failed to submit report." }, { status: 500 });
  }
}
