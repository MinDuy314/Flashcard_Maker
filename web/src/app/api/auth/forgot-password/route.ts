import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentSessionUser } from "@/lib/auth/session";
import { createPasswordResetToken, DEMO_EMAIL } from "@/lib/auth/users";
import { buildPasswordResetEmail } from "@/lib/email/templates";
import { requireSameOrigin } from "@/lib/security/csrf";
import { checkRateLimit } from "@/lib/security/rateLimit";
import {
  getEmailTransportStatus,
  sendTransactionalEmail,
} from "@/lib/email/transport";

const forgotSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address."),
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

  try {
    const body = await req.json();
    const parsed = forgotSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid email." },
        { status: 400 }
      );
    }

    if (parsed.data.email.toLowerCase() === DEMO_EMAIL) {
      return NextResponse.json(
        { error: "Demo sandbox accounts do not support password resets." },
        { status: 403 }
      );
    }

    const rl = checkRateLimit(
      `forgot:${parsed.data.email.toLowerCase()}`,
      5,
      15 * 60 * 1000
    );
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many reset requests. Retry in ${rl.retryAfterSec}s.` },
        { status: 429 }
      );
    }

    const transport = getEmailTransportStatus();
    if (!transport.configured) {
      return NextResponse.json(
        {
          delivered: false,
          emailConfigured: false,
          message:
            "Password recovery email could not be sent because no email provider (RESEND_API_KEY or SMTP_HOST) is configured on this server.",
        },
        { status: 503 }
      );
    }

    const tokenResult = await createPasswordResetToken(parsed.data.email);
    if (!tokenResult) {
      // Do not enumerate whether an email exists when transport is configured
      return NextResponse.json({
        delivered: true,
        emailConfigured: true,
        message:
          "If an account exists for that email, a password reset link has been sent.",
      });
    }

    const origin =
      process.env.AUTH_URL?.trim() ||
      new URL(req.url).origin ||
      "http://localhost:3000";
    const resetUrl = `${origin.replace(/\/+$/, "")}/reset-password?token=${encodeURIComponent(tokenResult.rawToken)}`;

    const resetEmail = buildPasswordResetEmail({ resetUrl });
    const delivery = await sendTransactionalEmail({
      to: tokenResult.user.email,
      ...resetEmail,
    });

    if (!delivery.delivered) {
      return NextResponse.json(
        {
          delivered: false,
          emailConfigured: true,
          message: `Password reset email delivery could not be confirmed: ${delivery.reason || "Unknown error"}`,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      delivered: true,
      emailConfigured: true,
      message:
        "If an account exists for that email, a password reset link has been sent.",
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to process password reset request." },
      { status: 500 }
    );
  }
}
