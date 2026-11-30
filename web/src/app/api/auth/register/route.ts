import { NextResponse } from "next/server";
import { z } from "zod";
import { validatePasswordStrength } from "@/lib/auth/password";
import { createUserWithPassword } from "@/lib/auth/users";
import { requireSameOrigin } from "@/lib/security/csrf";
import { checkRateLimit, getRateLimitClientKey } from "@/lib/security/rateLimit";

const registerSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address."),
  name: z
    .string()
    .trim()
    .min(1, "Display name is required.")
    .max(80, "Display name must be 80 characters or fewer."),
  password: z.string(),
});

export async function POST(req: Request) {
  const csrfError = requireSameOrigin(req);
  if (csrfError) return csrfError;

  const clientKey = getRateLimitClientKey(req);
  const rl = checkRateLimit(`register:${clientKey}`, 10, 15 * 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Too many registration attempts. Retry in ${rl.retryAfterSec}s.` },
      { status: 429 }
    );
  }

  try {
    const body = await req.json();
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid registration input." },
        { status: 400 }
      );
    }

    const pwError = validatePasswordStrength(parsed.data.password);
    if (pwError) {
      return NextResponse.json({ error: pwError }, { status: 400 });
    }

    const user = await createUserWithPassword({
      email: parsed.data.email,
      name: parsed.data.name,
      password: parsed.data.password,
    });

    return NextResponse.json({ user }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "EMAIL_EXISTS") {
      return NextResponse.json(
        { error: "An account with this email already exists." },
        { status: 409 }
      );
    }
    if (error instanceof Error && error.message.includes("demo")) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: "Unable to create account." },
      { status: 500 }
    );
  }
}
