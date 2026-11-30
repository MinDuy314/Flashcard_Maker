import { NextResponse } from "next/server";
import type { SessionUser } from "@/types";
import { auth } from "./auth";

export async function getCurrentSessionUser(): Promise<SessionUser | null> {
  const session = await auth();
  if (!session?.user?.id || !session.user.email) {
    return null;
  }
  const role = session.user.role === "demo" ? "demo" : "user";
  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name || session.user.email.split("@")[0],
    role,
    isDemo: Boolean(session.user.isDemo) || role === "demo",
  };
}

export async function requireAuthenticatedUser(): Promise<
  { user: SessionUser; errorResponse?: never } | { user?: never; errorResponse: NextResponse }
> {
  const user = await getCurrentSessionUser();
  if (!user) {
    return {
      errorResponse: NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      ),
    };
  }
  return { user };
}
