import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resetDbClientForTests } from "@/lib/db/client";
import { resetMigrationCacheForTests } from "@/lib/db/migrations";
import {
  hashPassword,
  validatePasswordStrength,
  verifyPassword,
} from "@/lib/auth/password";
import {
  authenticateWithPassword,
  changeUserPassword,
  consumePasswordResetToken,
  createPasswordResetToken,
  createUserWithPassword,
  DEMO_EMAIL,
  getOrCreateDemoUser,
  updateUserProfile,
  upsertGoogleOAuthUser,
} from "@/lib/auth/users";
import {
  isGoogleOAuthEnabled,
  isProtectedPathname,
} from "@/lib/auth/auth.config";
import { sendTransactionalEmail } from "@/lib/email/transport";

describe("Authentication, Profiles & Access Control", () => {
  let tmpDir: string;
  const origDbUrl = process.env.DATABASE_URL;
  const origResend = process.env.RESEND_API_KEY;
  const origSmtp = process.env.SMTP_HOST;
  const origFrom = process.env.EMAIL_FROM;
  const origEnableGoogle = process.env.ENABLE_GOOGLE_OAUTH;
  const origGoogleId = process.env.GOOGLE_CLIENT_ID;
  const origGoogleSecret = process.env.GOOGLE_CLIENT_SECRET;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "flashcard-auth-test-"));
    process.env.DATABASE_URL = `file:${path.join(tmpDir, "test.db")}`;
    delete process.env.RESEND_API_KEY;
    delete process.env.SMTP_HOST;
    delete process.env.EMAIL_FROM;
    delete process.env.ENABLE_GOOGLE_OAUTH;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    resetDbClientForTests();
    resetMigrationCacheForTests();
  });

  afterEach(() => {
    resetDbClientForTests();
    resetMigrationCacheForTests();
    if (origDbUrl !== undefined) process.env.DATABASE_URL = origDbUrl;
    else delete process.env.DATABASE_URL;
    if (origResend !== undefined) process.env.RESEND_API_KEY = origResend;
    if (origSmtp !== undefined) process.env.SMTP_HOST = origSmtp;
    if (origFrom !== undefined) process.env.EMAIL_FROM = origFrom;
    if (origEnableGoogle !== undefined) process.env.ENABLE_GOOGLE_OAUTH = origEnableGoogle;
    else delete process.env.ENABLE_GOOGLE_OAUTH;
    if (origGoogleId !== undefined) process.env.GOOGLE_CLIENT_ID = origGoogleId;
    else delete process.env.GOOGLE_CLIENT_ID;
    if (origGoogleSecret !== undefined) process.env.GOOGLE_CLIENT_SECRET = origGoogleSecret;
    else delete process.env.GOOGLE_CLIENT_SECRET;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("validates password strength and verifies scrypt hashes", async () => {
    expect(validatePasswordStrength("short1")).not.toBeNull();
    expect(validatePasswordStrength("onlyletters")).not.toBeNull();
    expect(validatePasswordStrength("ValidPass123")).toBeNull();

    const hash = await hashPassword("ValidPass123");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(hash).not.toContain("ValidPass123");
    expect(await verifyPassword("ValidPass123", hash)).toBe(true);
    expect(await verifyPassword("WrongPass123", hash)).toBe(false);
  });

  it("registers, authenticates, rejects invalid credentials, and prevents duplicates", async () => {
    const created = await createUserWithPassword({
      email: "Learner@Example.COM",
      name: "Test Learner",
      password: "Password123",
    });

    expect(created.email).toBe("learner@example.com");
    expect(created.role).toBe("user");
    expect(created.hasPassword).toBe(true);

    await expect(
      createUserWithPassword({
        email: "learner@example.com",
        name: "Duplicate",
        password: "Password123",
      })
    ).rejects.toThrow("EMAIL_EXISTS");

    const authed = await authenticateWithPassword("learner@example.com", "Password123");
    expect(authed?.id).toBe(created.id);

    const invalid = await authenticateWithPassword("learner@example.com", "WrongPassword1");
    expect(invalid).toBeNull();
  });

  it("isolates the demo sandbox account from password auth and edits", async () => {
    const demo = await getOrCreateDemoUser();
    expect(demo.role).toBe("demo");
    expect(demo.email).toBe(DEMO_EMAIL);

    await expect(
      createUserWithPassword({
        email: DEMO_EMAIL,
        name: "Fake",
        password: "Password123",
      })
    ).rejects.toThrow();

    expect(await authenticateWithPassword(DEMO_EMAIL, "anything")).toBeNull();

    const pwRes = await changeUserPassword(demo.id, null, "NewPassword123");
    expect(pwRes.ok).toBe(false);
  });

  it("keeps Google OAuth disabled unless ENABLE_GOOGLE_OAUTH=true and preserves linking helper", async () => {
    expect(isGoogleOAuthEnabled()).toBe(false);
    process.env.GOOGLE_CLIENT_ID = "id";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
    expect(isGoogleOAuthEnabled()).toBe(false);
    process.env.ENABLE_GOOGLE_OAUTH = "true";
    expect(isGoogleOAuthEnabled()).toBe(true);

    const oauthUser = await upsertGoogleOAuthUser({
      providerAccountId: "google-sub-999",
      email: "oauth.user@example.com",
      name: "OAuth User",
      avatarUrl: null,
    });
    expect(oauthUser.providers).toContain("google");
    expect(oauthUser.hasPassword).toBe(false);

    const updated = await updateUserProfile(oauthUser.id, {
      name: "Updated Name",
      preferences: {
        preferredEngine: "ollama",
        preferredOllamaModel: "qwen2.5:7b",
        dailyStudyGoal: 40,
      },
    });
    expect(updated?.name).toBe("Updated Name");
    expect(updated?.preferences.preferredEngine).toBe("ollama");
    expect(updated?.preferences.dailyStudyGoal).toBe(40);
  });

  it("enforces single-use password reset tokens and honest unconfigured email status", async () => {
    const user = await createUserWithPassword({
      email: "reset@example.com",
      name: "Reset User",
      password: "OldPassword1",
    });

    const emailResult = await sendTransactionalEmail({
      to: user.email,
      subject: "Test",
      text: "Test",
      html: "<p>Test</p>",
    });
    expect(emailResult.delivered).toBe(false);
    expect(emailResult.provider).toBe("none");

    const tokenRes = await createPasswordResetToken(user.email);
    expect(tokenRes).not.toBeNull();

    const consumed = await consumePasswordResetToken(
      tokenRes!.rawToken,
      "NewPassword2"
    );
    expect(consumed.ok).toBe(true);

    // Reuse must fail
    const reused = await consumePasswordResetToken(
      tokenRes!.rawToken,
      "AnotherPass3"
    );
    expect(reused.ok).toBe(false);

    expect(await authenticateWithPassword(user.email, "OldPassword1")).toBeNull();
    expect((await authenticateWithPassword(user.email, "NewPassword2"))?.id).toBe(
      user.id
    );
  });

  it("classifies protected and public routes accurately", () => {
    expect(isProtectedPathname("/workspace")).toBe(true);
    expect(isProtectedPathname("/workspace/folder-1")).toBe(true);
    expect(isProtectedPathname("/settings")).toBe(true);
    expect(isProtectedPathname("/study")).toBe(true);
    expect(isProtectedPathname("/ingest")).toBe(true);
    expect(isProtectedPathname("/backup")).toBe(true);
    expect(isProtectedPathname("/")).toBe(false);
    expect(isProtectedPathname("/login")).toBe(false);
    expect(isProtectedPathname("/register")).toBe(false);
    expect(isProtectedPathname("/community")).toBe(false);
  });
});
