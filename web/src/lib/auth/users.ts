import crypto from "node:crypto";
import type { UserPreferences, UserProfile, UserRole } from "@/types";
import { getDbClient } from "@/lib/db/client";
import { ensureDatabaseMigrated } from "@/lib/db/migrations";
import {
  generateOpaqueToken,
  hashOpaqueToken,
  hashPassword,
  verifyPassword,
} from "./password";

export const DEMO_EMAIL = "demo@local.flashcard-platform.test";
export const DEMO_USER_ID = "demo-sandbox-user";
export const DEMO_COMMUNITY_EMAIL_SUFFIX = "@demo.flashcard-platform.test";

export function isReservedDemoEmail(email: string): boolean {
  const normalized = normalizeEmail(email);
  return (
    normalized === DEMO_EMAIL ||
    normalized.endsWith(DEMO_COMMUNITY_EMAIL_SUFFIX)
  );
}

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  preferredEngine: "local-qwen",
  preferredOllamaModel: "qwen2.5:3b",
  preferredLoraAdapter: "base",
  dailyStudyGoal: 20,
  timezone: "UTC",
};

interface DbUserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string | null;
  avatar_url: string | null;
  role: string;
  preferences_json: string;
  created_at: string;
  updated_at: string;
}

function parsePreferences(raw: string | null | undefined): UserPreferences {
  if (!raw) return { ...DEFAULT_USER_PREFERENCES };
  try {
    const parsed = JSON.parse(raw);
    return {
      preferredEngine:
        parsed.preferredEngine === "ollama" ||
        parsed.preferredEngine === "heuristic" ||
        parsed.preferredEngine === "local-qwen"
          ? parsed.preferredEngine
          : DEFAULT_USER_PREFERENCES.preferredEngine,
      preferredOllamaModel:
        typeof parsed.preferredOllamaModel === "string" && parsed.preferredOllamaModel.trim()
          ? parsed.preferredOllamaModel.trim()
          : DEFAULT_USER_PREFERENCES.preferredOllamaModel,
      preferredLoraAdapter:
        typeof parsed.preferredLoraAdapter === "string" && parsed.preferredLoraAdapter.trim()
          ? parsed.preferredLoraAdapter.trim()
          : DEFAULT_USER_PREFERENCES.preferredLoraAdapter,
      dailyStudyGoal:
        typeof parsed.dailyStudyGoal === "number" &&
        parsed.dailyStudyGoal >= 1 &&
        parsed.dailyStudyGoal <= 500
          ? Math.round(parsed.dailyStudyGoal)
          : DEFAULT_USER_PREFERENCES.dailyStudyGoal,
      timezone:
        typeof parsed.timezone === "string" && parsed.timezone.trim()
          ? parsed.timezone.trim()
          : DEFAULT_USER_PREFERENCES.timezone,
    };
  } catch {
    return { ...DEFAULT_USER_PREFERENCES };
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

async function getProvidersForUser(userId: string, hasPassword: boolean): Promise<string[]> {
  const db = getDbClient();
  const res = await db.execute({
    sql: "SELECT provider FROM oauth_accounts WHERE user_id = ?",
    args: [userId],
  });
  const providers = res.rows.map((r) => String(r.provider));
  if (hasPassword && !providers.includes("credentials")) {
    providers.unshift("credentials");
  }
  return providers;
}

function rowToProfile(row: DbUserRow, providers: string[]): UserProfile {
  const role: UserRole = row.role === "demo" ? "demo" : "user";
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarUrl: row.avatar_url,
    role,
    hasPassword: Boolean(row.password_hash),
    providers,
    preferences: parsePreferences(row.preferences_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function findUserByEmail(
  email: string
): Promise<(UserProfile & { passwordHash: string | null }) | null> {
  await ensureDatabaseMigrated();
  const db = getDbClient();
  const normalized = normalizeEmail(email);
  const res = await db.execute({
    sql: "SELECT * FROM users WHERE email = ? LIMIT 1",
    args: [normalized],
  });
  const row = res.rows[0] as unknown as DbUserRow | undefined;
  if (!row) return null;
  const providers = await getProvidersForUser(row.id, Boolean(row.password_hash));
  return {
    ...rowToProfile(row, providers),
    passwordHash: row.password_hash,
  };
}

export async function findUserById(userId: string): Promise<UserProfile | null> {
  await ensureDatabaseMigrated();
  const db = getDbClient();
  const res = await db.execute({
    sql: "SELECT * FROM users WHERE id = ? LIMIT 1",
    args: [userId],
  });
  const row = res.rows[0] as unknown as DbUserRow | undefined;
  if (!row) return null;
  const providers = await getProvidersForUser(row.id, Boolean(row.password_hash));
  return rowToProfile(row, providers);
}

export async function createUserWithPassword(input: {
  email: string;
  name: string;
  password: string;
}): Promise<UserProfile> {
  await ensureDatabaseMigrated();
  const db = getDbClient();
  const email = normalizeEmail(input.email);
  if (isReservedDemoEmail(email)) {
    throw new Error("Reserved demo email cannot be registered.");
  }

  const existing = await findUserByEmail(email);
  if (existing) {
    throw new Error("EMAIL_EXISTS");
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const passwordHash = await hashPassword(input.password);
  const name = input.name.trim() || email.split("@")[0];

  await db.execute({
    sql: `INSERT INTO users (id, email, name, password_hash, avatar_url, role, preferences_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, NULL, 'user', ?, ?, ?)`,
    args: [
      id,
      email,
      name,
      passwordHash,
      JSON.stringify(DEFAULT_USER_PREFERENCES),
      now,
      now,
    ],
  });

  const created = await findUserById(id);
  if (!created) throw new Error("Failed to read created user.");
  return created;
}

export async function authenticateWithPassword(
  email: string,
  password: string
): Promise<UserProfile | null> {
  const normalized = normalizeEmail(email);
  if (isReservedDemoEmail(normalized)) {
    return null;
  }
  const user = await findUserByEmail(normalized);
  if (!user || !user.passwordHash || user.role === "demo") {
    return null;
  }
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) {
    return null;
  }
  const { passwordHash: _ignored, ...profile } = user;
  void _ignored;
  return profile;
}

export async function upsertGoogleOAuthUser(input: {
  providerAccountId: string;
  email: string;
  name?: string | null;
  avatarUrl?: string | null;
}): Promise<UserProfile> {
  await ensureDatabaseMigrated();
  const db = getDbClient();
  const email = normalizeEmail(input.email);
  if (isReservedDemoEmail(email)) {
    throw new Error("Reserved demo email cannot be linked via OAuth.");
  }

  const now = new Date().toISOString();

  // Check if OAuth account already linked
  const linked = await db.execute({
    sql: "SELECT user_id FROM oauth_accounts WHERE provider = 'google' AND provider_account_id = ? LIMIT 1",
    args: [input.providerAccountId],
  });

  let userId: string | null = linked.rows[0]?.user_id
    ? String(linked.rows[0].user_id)
    : null;

  if (!userId) {
    const existingByEmail = await findUserByEmail(email);
    if (existingByEmail) {
      userId = existingByEmail.id;
    } else {
      userId = crypto.randomUUID();
      await db.execute({
        sql: `INSERT INTO users (id, email, name, password_hash, avatar_url, role, preferences_json, created_at, updated_at)
              VALUES (?, ?, ?, NULL, ?, 'user', ?, ?, ?)`,
        args: [
          userId,
          email,
          input.name?.trim() || email.split("@")[0],
          input.avatarUrl ?? null,
          JSON.stringify(DEFAULT_USER_PREFERENCES),
          now,
          now,
        ],
      });
    }

    await db.execute({
      sql: `INSERT OR IGNORE INTO oauth_accounts (id, user_id, provider, provider_account_id, created_at)
            VALUES (?, ?, 'google', ?, ?)`,
      args: [crypto.randomUUID(), userId, input.providerAccountId, now],
    });
  }

  const profile = await findUserById(userId);
  if (!profile) {
    throw new Error("Failed to resolve OAuth user profile.");
  }
  return profile;
}

export async function getOrCreateDemoUser(): Promise<UserProfile> {
  await ensureDatabaseMigrated();
  const db = getDbClient();
  const existing = await findUserById(DEMO_USER_ID);
  if (existing) {
    return existing;
  }

  const now = new Date().toISOString();
  await db.execute({
    sql: `INSERT OR IGNORE INTO users (id, email, name, password_hash, avatar_url, role, preferences_json, created_at, updated_at)
          VALUES (?, ?, ?, NULL, NULL, 'demo', ?, ?, ?)`,
    args: [
      DEMO_USER_ID,
      DEMO_EMAIL,
      "Demo Learner (Sandbox)",
      JSON.stringify(DEFAULT_USER_PREFERENCES),
      now,
      now,
    ],
  });

  const created = await findUserById(DEMO_USER_ID);
  if (!created) throw new Error("Failed to initialize demo sandbox user.");
  return created;
}

export async function updateUserProfile(
  userId: string,
  updates: {
    name?: string;
    preferences?: Partial<UserPreferences>;
  }
): Promise<UserProfile | null> {
  const existing = await findUserById(userId);
  if (!existing) return null;

  const nextName =
    typeof updates.name === "string" && updates.name.trim()
      ? updates.name.trim().slice(0, 80)
      : existing.name;

  const nextPrefs = parsePreferences(
    JSON.stringify({
      ...existing.preferences,
      ...(updates.preferences || {}),
    })
  );

  const now = new Date().toISOString();
  const db = getDbClient();
  await db.execute({
    sql: "UPDATE users SET name = ?, preferences_json = ?, updated_at = ? WHERE id = ?",
    args: [nextName, JSON.stringify(nextPrefs), now, userId],
  });

  return findUserById(userId);
}

export async function changeUserPassword(
  userId: string,
  currentPassword: string | null,
  newPassword: string
): Promise<{ ok: boolean; error?: string }> {
  await ensureDatabaseMigrated();
  const db = getDbClient();
  const res = await db.execute({
    sql: "SELECT id, role, password_hash FROM users WHERE id = ? LIMIT 1",
    args: [userId],
  });
  const row = res.rows[0] as unknown as
    | { id: string; role: string; password_hash: string | null }
    | undefined;

  if (!row) return { ok: false, error: "User not found." };
  if (row.role === "demo") {
    return { ok: false, error: "Demo sandbox password cannot be modified." };
  }

  if (row.password_hash) {
    if (!currentPassword) {
      return { ok: false, error: "Current password is required." };
    }
    const matches = await verifyPassword(currentPassword, row.password_hash);
    if (!matches) {
      return { ok: false, error: "Current password is incorrect." };
    }
  }

  const nextHash = await hashPassword(newPassword);
  await db.execute({
    sql: "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
    args: [nextHash, new Date().toISOString(), userId],
  });
  return { ok: true };
}

export async function createPasswordResetToken(
  email: string
): Promise<{ rawToken: string; user: UserProfile } | null> {
  const normalized = normalizeEmail(email);
  if (isReservedDemoEmail(normalized)) {
    return null;
  }

  const user = await findUserByEmail(normalized);
  if (!user || user.role === "demo") {
    return null;
  }

  const db = getDbClient();
  const { rawToken, tokenHash } = generateOpaqueToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 60 * 60 * 1000).toISOString();

  await db.execute({
    sql: `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, used_at, created_at)
          VALUES (?, ?, ?, ?, NULL, ?)`,
    args: [crypto.randomUUID(), user.id, tokenHash, expiresAt, now.toISOString()],
  });

  const { passwordHash: _ignored, ...profile } = user;
  void _ignored;
  return { rawToken, user: profile };
}

export async function consumePasswordResetToken(
  rawToken: string,
  newPassword: string
): Promise<{ ok: boolean; error?: string }> {
  await ensureDatabaseMigrated();
  const db = getDbClient();
  const tokenHash = hashOpaqueToken(rawToken);
  const nowIso = new Date().toISOString();

  const res = await db.execute({
    sql: `SELECT id, user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ? LIMIT 1`,
    args: [tokenHash],
  });
  const row = res.rows[0] as unknown as
    | { id: string; user_id: string; expires_at: string; used_at: string | null }
    | undefined;

  if (!row) {
    return { ok: false, error: "Invalid or expired password reset token." };
  }
  if (row.used_at) {
    return { ok: false, error: "This password reset link has already been used." };
  }
  if (row.expires_at <= nowIso) {
    return { ok: false, error: "This password reset link has expired." };
  }

  const nextHash = await hashPassword(newPassword);
  await db.execute({
    sql: "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
    args: [nextHash, nowIso, row.user_id],
  });
  await db.execute({
    sql: "UPDATE password_reset_tokens SET used_at = ? WHERE id = ?",
    args: [nowIso, row.id],
  });

  return { ok: true };
}
