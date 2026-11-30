import { NextResponse } from "next/server";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { checkLocalModelHealth } from "@/lib/ai/localClient";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAuthenticatedUser();
  if (auth.errorResponse) return auth.errorResponse;

  const health = await checkLocalModelHealth();
  return NextResponse.json(health);
}
