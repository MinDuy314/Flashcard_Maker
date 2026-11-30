import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { requireSameOrigin } from "@/lib/security/csrf";
import { validatePasswordStrength } from "@/lib/auth/password";
import {
  changeUserPassword,
  findUserById,
  updateUserProfile,
} from "@/lib/auth/users";

const profilePatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  preferences: z
    .object({
      preferredEngine: z.enum(["local-qwen", "ollama", "heuristic"]).optional(),
      preferredOllamaModel: z.string().trim().min(1).max(120).optional(),
      preferredLoraAdapter: z.string().trim().min(1).max(120).optional(),
      dailyStudyGoal: z.number().int().min(1).max(500).optional(),
      timezone: z.string().trim().min(1).max(80).optional(),
    })
    .optional(),
  passwordChange: z
    .object({
      currentPassword: z.string().nullable().optional(),
      newPassword: z.string(),
    })
    .optional(),
});

export async function GET() {
  const authResult = await requireAuthenticatedUser();
  if (authResult.errorResponse) return authResult.errorResponse;

  const profile = await findUserById(authResult.user.id);
  if (!profile) {
    return NextResponse.json({ error: "Profile not found." }, { status: 404 });
  }
  return NextResponse.json({ profile });
}

export async function PATCH(req: Request) {
  const csrfError = requireSameOrigin(req);
  if (csrfError) return csrfError;

  const authResult = await requireAuthenticatedUser();
  if (authResult.errorResponse) return authResult.errorResponse;

  if (authResult.user.isDemo) {
    return NextResponse.json(
      { error: "Demo sandbox accounts cannot modify server profile or credentials." },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    const parsed = profilePatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid profile update." },
        { status: 400 }
      );
    }

    if (parsed.data.passwordChange) {
      const pwErr = validatePasswordStrength(
        parsed.data.passwordChange.newPassword
      );
      if (pwErr) {
        return NextResponse.json({ error: pwErr }, { status: 400 });
      }
      const pwRes = await changeUserPassword(
        authResult.user.id,
        parsed.data.passwordChange.currentPassword ?? null,
        parsed.data.passwordChange.newPassword
      );
      if (!pwRes.ok) {
        return NextResponse.json(
          { error: pwRes.error || "Password update failed." },
          { status: 400 }
        );
      }
    }

    const updated = await updateUserProfile(authResult.user.id, {
      name: parsed.data.name,
      preferences: parsed.data.preferences,
    });

    if (!updated) {
      return NextResponse.json({ error: "Profile not found." }, { status: 404 });
    }

    return NextResponse.json({ profile: updated });
  } catch {
    return NextResponse.json(
      { error: "Unable to update profile." },
      { status: 500 }
    );
  }
}
