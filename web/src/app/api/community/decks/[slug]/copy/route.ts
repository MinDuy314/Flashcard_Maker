import { NextResponse } from "next/server";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { incrementPublicDeckCopy } from "@/lib/community/repository";

export async function POST(
  _req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const auth = await requireAuthenticatedUser();
  if (auth.errorResponse) return auth.errorResponse;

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
