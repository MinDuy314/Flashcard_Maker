import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentSessionUser } from "@/lib/auth/session";
import { validatePasswordStrength } from "@/lib/auth/password";
import { consumePasswordResetToken } from "@/lib/auth/users";
import { requireSameOrigin } from "@/lib/security/csrf";
import { checkRateLimit, getRateLimitClientKey } from "@/lib/security/rateLimit";

const resetSchema = z.object({
  token: z.string().min(10, "Reset token is required."),
  password: z.string(),
});

export async function POST(req: Request) {
  const csrfError = requireSameOrigin(req);
  if (csrfError) return csrfError;

  const sessionUser = await getCurrentSessionUser();
  if (sessionUser?.isDemo) {
    return NextResponse.json(
      { error: "Demo sandbox sessions cannot access password reset functionality." },
      { status: 403 }
    );
  }

  const clientKey = getRateLimitClientKey(req);
  const rl = checkRateLimit(`reset:${clientKey}`, 10, 15 * 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Too many reset attempts. Retry in ${rl.retryAfterSec}s.` },
      { status: 429 }
    );
  }

  try {
    const body = await req.json();
    const parsed = resetSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid reset request." },
        { status: 400 }
      );
    }

    const pwError = validatePasswordStrength(parsed.data.password);
    if (pwError) {
      return NextResponse.json({ error: pwError }, { status: 400 });
    }

    const result = await consumePasswordResetToken(
      parsed.data.token,
      parsed.data.password
    );
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error || "Invalid or expired reset token." },
        { status: 400 }
      );
    }

    return NextResponse.json({
      ok: true,
      message: "Password updated successfully. You can now sign in.",
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to reset password." },
      { status: 500 }
    );
  }
}
