import { NextResponse } from "next/server";
import { z } from "zod";
import { validatePasswordStrength } from "@/lib/auth/password";
import { consumePasswordResetToken } from "@/lib/auth/users";

const resetSchema = z.object({
  token: z.string().min(10, "Reset token is required."),
  password: z.string(),
});

export async function POST(req: Request) {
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
