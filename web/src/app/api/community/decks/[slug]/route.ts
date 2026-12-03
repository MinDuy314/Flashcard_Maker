import { NextResponse } from "next/server";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { requireSameOrigin } from "@/lib/security/csrf";
import {
  deletePublicDeck,
  getPublicDeckBySlug,
} from "@/lib/community/repository";
import { ensureDemoCommunitySeeded } from "@/lib/community/demoSeeder";

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  await ensureDemoCommunitySeeded();
  const { slug } = await context.params;
  const deck = await getPublicDeckBySlug(slug);
  if (!deck) {
    return NextResponse.json({ error: "Public deck not found." }, { status: 404 });
  }
  return NextResponse.json({ deck });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const csrfError = requireSameOrigin(req);
  if (csrfError) return csrfError;

  const auth = await requireAuthenticatedUser();
  if (auth.errorResponse) return auth.errorResponse;

  const { slug } = await context.params;
  const res = await deletePublicDeck(slug, auth.user.id);
  if (!res.ok) {
    return NextResponse.json(
      { error: res.error || "Unable to unpublish deck." },
      { status: res.status || 400 }
    );
  }
  return NextResponse.json({ ok: true });
}
