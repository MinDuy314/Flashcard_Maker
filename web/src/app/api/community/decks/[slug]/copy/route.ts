import { NextResponse } from "next/server";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { requireSameOrigin } from "@/lib/security/csrf";
import { incrementPublicDeckCopy } from "@/lib/community/repository";
import { ensureDemoCommunitySeeded } from "@/lib/community/demoSeeder";

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const csrfError = requireSameOrigin(req);
  if (csrfError) return csrfError;

  const auth = await requireAuthenticatedUser();
  if (auth.errorResponse) return auth.errorResponse;

  await ensureDemoCommunitySeeded();
  const { slug } = await context.params;
  const deck = await incrementPublicDeckCopy(slug);
  if (!deck) {
    return NextResponse.json({ error: "Public deck not found." }, { status: 404 });
  }

  return NextResponse.json({
    deck,
    attribution: {
      originDeckId: deck.id,
      originAuthorName: deck.authorName,
    },
  });
}
