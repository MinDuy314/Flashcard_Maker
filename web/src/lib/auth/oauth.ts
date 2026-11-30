import type { UserProfile } from "@/types";
import { isGoogleOAuthConfigured } from "./auth.config";
import { upsertGoogleOAuthUser } from "./users";

export function isGoogleProfileVerified(
  profile: Record<string, unknown> | null | undefined
): boolean {
  return profile?.email_verified === true;
}

export async function handleGoogleOAuthSignIn(
  input: {
    user: {
      id?: string;
      email?: string | null;
      name?: string | null;
      image?: string | null;
      role?: "user" | "demo";
      isDemo?: boolean;
    };
    account: {
      provider?: string;
      providerAccountId?: string;
    } | null | undefined;
    profile: Record<string, unknown> | null | undefined;
  },
  deps: {
    isConfigured?: () => boolean;
    upsertUser?: (args: {
      providerAccountId: string;
      email: string;
      name?: string | null;
      avatarUrl?: string | null;
    }) => Promise<UserProfile>;
  } = {}
): Promise<boolean> {
  if (input.account?.provider !== "google") {
    return true;
  }

  const isConfigured = deps.isConfigured ?? isGoogleOAuthConfigured;
  if (!isConfigured() || !input.user.email || !input.account.providerAccountId) {
    return false;
  }

  // Fail closed: require explicit boolean email_verified === true
  if (!isGoogleProfileVerified(input.profile)) {
    return false;
  }

  const upsert = deps.upsertUser ?? upsertGoogleOAuthUser;
  const linked = await upsert({
    providerAccountId: input.account.providerAccountId,
    email: input.user.email,
    name:
      input.user.name ??
      (typeof input.profile?.name === "string" ? input.profile.name : undefined),
    avatarUrl: input.user.image ?? null,
  });

  input.user.id = linked.id;
  input.user.role = linked.role;
  input.user.isDemo = false;
  return true;
}
