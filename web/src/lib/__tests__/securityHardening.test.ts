import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getSessionMock } = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  getCurrentSessionUser: () => getSessionMock(),
}));

import { POST as extractPost } from "@/app/api/extract/route";
import { handleGoogleOAuthSignIn, isGoogleProfileVerified } from "@/lib/auth/oauth";
import { buildRetentionReminderEmail, escapeHtml } from "@/lib/email/templates";
import { validateSameOriginRequest } from "@/lib/security/csrf";
import {
  getRateLimitClientKey,
  resetRateLimitsForTests,
} from "@/lib/security/rateLimit";

describe("Pre-Merge Security Hardening Suite", () => {
  const origTrustProxy = process.env.TRUST_PROXY_HEADERS;
  const origTrustCount = process.env.TRUSTED_PROXY_COUNT;
  const origAuthUrl = process.env.AUTH_URL;
  const origOllama = process.env.OLLAMA_BASE_URL;
  const origBackend = process.env.BACKEND_URL;

  beforeEach(() => {
    resetRateLimitsForTests();
    getSessionMock.mockResolvedValue(null);
    delete process.env.TRUST_PROXY_HEADERS;
    delete process.env.TRUSTED_PROXY_COUNT;
    process.env.AUTH_URL = "http://localhost:3000";
    process.env.OLLAMA_BASE_URL = "http://127.0.0.1:59998";
    process.env.BACKEND_URL = "http://127.0.0.1:59997";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetRateLimitsForTests();
    if (origTrustProxy !== undefined) process.env.TRUST_PROXY_HEADERS = origTrustProxy;
    else delete process.env.TRUST_PROXY_HEADERS;
    if (origTrustCount !== undefined) process.env.TRUSTED_PROXY_COUNT = origTrustCount;
    else delete process.env.TRUSTED_PROXY_COUNT;
    if (origAuthUrl !== undefined) process.env.AUTH_URL = origAuthUrl;
    else delete process.env.AUTH_URL;
    if (origOllama !== undefined) process.env.OLLAMA_BASE_URL = origOllama;
    else delete process.env.OLLAMA_BASE_URL;
    if (origBackend !== undefined) process.env.BACKEND_URL = origBackend;
    else delete process.env.BACKEND_URL;
  });

  describe("1. /api/extract hardening & Quick Studio preservation", () => {
    function makeExtractReq(
      body: unknown,
      headers: Record<string, string> = {}
    ): Request {
      const payload = typeof body === "string" ? body : JSON.stringify(body);
      return new Request("http://localhost:3000/api/extract", {
        method: "POST",
        headers: {
          host: "localhost:3000",
          origin: "http://localhost:3000",
          "content-type": "application/json",
          ...headers,
        },
        body: payload,
      });
    }

    it("preserves Quick Studio heuristic extraction and rejects cloud mode", async () => {
      const okRes = await extractPost(
        makeExtractReq({
          text: "Photosynthesis: Process by which plants convert light energy into chemical energy.",
          mode: "heuristic",
        })
      );
      expect(okRes.status).toBe(200);
      const okJson = await okRes.json();
      expect(okJson.source).toBe("heuristic");
      expect(okJson.cards.length).toBe(1);

      const cloudRes = await extractPost(
        makeExtractReq({
          text: "Photosynthesis: Process by which plants convert light energy into chemical energy.",
          mode: "cloud",
        })
      );
      expect(cloudRes.status).toBe(400);
    });

    it("enforces body size, text length, and JSON validation limits", async () => {
      const oversizedBody = JSON.stringify({
        text: "A".repeat(70_000),
        mode: "heuristic",
      });
      const res413 = await extractPost(
        makeExtractReq(oversizedBody, {
          "content-length": String(Buffer.byteLength(oversizedBody)),
        })
      );
      expect(res413.status).toBe(413);

      const longTextRes = await extractPost(
        makeExtractReq({
          text: "A".repeat(12_500),
          mode: "heuristic",
        })
      );
      expect(longTextRes.status).toBe(400);

      const anonLongAiRes = await extractPost(
        makeExtractReq({
          text: "B".repeat(4_500),
          mode: "ollama",
        })
      );
      expect(anonLongAiRes.status).toBe(400);

      const badJsonRes = await extractPost(makeExtractReq("{not-valid-json"));
      expect(badJsonRes.status).toBe(400);
    });

    it("rate-limits unauthenticated AI calls even when X-Forwarded-For is spoofed", async () => {
      for (let i = 0; i < 5; i++) {
        const res = await extractPost(
          makeExtractReq(
            {
              text: "Term: Short explanation long enough for heuristic fallback check.",
              mode: "ollama",
            },
            { "x-forwarded-for": `203.0.113.${i + 10}` }
          )
        );
        expect(res.status).toBe(200); // falls back locally when ollama offline
      }

      const throttled = await extractPost(
        makeExtractReq(
          {
            text: "Term: Another short explanation long enough for check.",
            mode: "ollama",
          },
          { "x-forwarded-for": "198.51.100.99" }
        )
      );
      expect(throttled.status).toBe(429);
      expect(throttled.headers.get("Retry-After")).toBeTruthy();
    });

    it("rejects cross-origin requests to /api/extract", async () => {
      const res = await extractPost(
        makeExtractReq(
          {
            text: "Term: Valid sample text for extraction check.",
            mode: "heuristic",
          },
          { origin: "https://evil.example" }
        )
      );
      expect(res.status).toBe(403);
    });
  });

  describe("2. Rate-limiter IP trust", () => {
    it("ignores X-Forwarded-For and X-Real-IP when TRUST_PROXY_HEADERS is not true", () => {
      const r1 = new Request("http://localhost:3000/api/auth/register", {
        headers: { "x-forwarded-for": "1.2.3.4", "x-real-ip": "1.2.3.4" },
      });
      const r2 = new Request("http://localhost:3000/api/auth/register", {
        headers: { "x-forwarded-for": "5.6.7.8", "x-real-ip": "5.6.7.8" },
      });
      expect(getRateLimitClientKey(r1)).toBe("direct-local");
      expect(getRateLimitClientKey(r2)).toBe("direct-local");
    });

    it("uses trusted single-IP header or rightmost X-Forwarded-For hop when TRUST_PROXY_HEADERS=true", () => {
      process.env.TRUST_PROXY_HEADERS = "true";

      const viaRealIp = new Request("https://app.example.com/api/auth/register", {
        headers: {
          "x-forwarded-for": "9.9.9.9, 198.51.100.2",
          "x-real-ip": "198.51.100.2",
        },
      });
      expect(getRateLimitClientKey(viaRealIp)).toBe("ip:198.51.100.2");

      // Without x-real-ip, rightmost hop is trusted proxy-appended IP (leftmost is spoofable)
      const viaXff = new Request("https://app.example.com/api/auth/register", {
        headers: { "x-forwarded-for": "127.0.0.1, 203.0.113.42" },
      });
      expect(getRateLimitClientKey(viaXff)).toBe("ip:203.0.113.42");
    });
  });

  describe("3. Reminder email HTML escaping & Unicode preservation", () => {
    it("escapes <script>, <img onerror=...>, and quoted attributes in HTML body", () => {
      const payloads = [
        '<script>alert("xss")</script>',
        '<img src=x onerror="alert(1)">',
        '" onmouseover="alert(\'xss\')',
      ];
      for (const payload of payloads) {
        const email = buildRetentionReminderEmail({
          itemTitle: payload,
          reconfirmDueAt: "2026-11-30T00:00:00.000Z",
          graceEndsAt: '2026-12-07" onclick="alert(1)',
          backupUrl: "https://app.example.com/backup",
        });
        expect(email.html).not.toContain("<script");
        expect(email.html).not.toContain("<img");
        expect(email.html).not.toContain('" onclick=');
        expect(email.html).not.toContain('" onmouseover=');
        expect(email.html).toContain(escapeHtml(payload));
      }
    });

    it("preserves legitimate Unicode and punctuation and strips header newlines", () => {
      const email = buildRetentionReminderEmail({
        itemTitle: "Café — 日本語 Notes (α/β): Part 1\r\nBcc: evil@example.com",
        reconfirmDueAt: "2026-11-30",
        graceEndsAt: "2026-12-07",
        backupUrl: "https://app.example.com/backup",
      });
      expect(email.subject).not.toContain("\r");
      expect(email.subject).not.toContain("\n");
      expect(email.text).toContain("Café — 日本語 Notes (α/β): Part 1");
      expect(email.html).toContain("Café — 日本語 Notes (α/β): Part 1");
    });
  });

  describe("4. Same-origin CSRF validation", () => {
    it("allows same-origin Origin, matching Referer, or explicit Sec-Fetch-Site: same-origin", () => {
      const sameOrigin = new Request("http://localhost:3000/api/profile", {
        method: "PATCH",
        headers: {
          host: "localhost:3000",
          origin: "http://localhost:3000",
        },
      });
      expect(validateSameOriginRequest(sameOrigin).ok).toBe(true);

      const sameReferer = new Request("http://localhost:3000/api/profile", {
        method: "PATCH",
        headers: {
          host: "localhost:3000",
          referer: "http://localhost:3000/settings",
        },
      });
      expect(validateSameOriginRequest(sameReferer).ok).toBe(true);

      const secFetch = new Request("http://localhost:3000/api/profile", {
        method: "PATCH",
        headers: {
          host: "localhost:3000",
          "sec-fetch-site": "same-origin",
        },
      });
      expect(validateSameOriginRequest(secFetch).ok).toBe(true);
    });

    it("rejects cross-origin, null Origin, spoofed X-Forwarded-Host, and missing Origin/Referer", () => {
      const crossOrigin = new Request("http://localhost:3000/api/profile", {
        method: "PATCH",
        headers: {
          host: "localhost:3000",
          origin: "https://attacker.example",
        },
      });
      expect(validateSameOriginRequest(crossOrigin).ok).toBe(false);

      const nullOrigin = new Request("http://localhost:3000/api/profile", {
        method: "PATCH",
        headers: {
          host: "localhost:3000",
          origin: "null",
        },
      });
      expect(validateSameOriginRequest(nullOrigin).ok).toBe(false);

      const crossSiteSecFetch = new Request("http://localhost:3000/api/profile", {
        method: "PATCH",
        headers: {
          host: "localhost:3000",
          origin: "http://localhost:3000",
          "sec-fetch-site": "cross-site",
        },
      });
      expect(validateSameOriginRequest(crossSiteSecFetch).ok).toBe(false);

      const spoofedForwardedHost = new Request("http://localhost:3000/api/profile", {
        method: "PATCH",
        headers: {
          host: "localhost:3000",
          "x-forwarded-host": "evil.example",
          origin: "https://evil.example",
        },
      });
      expect(validateSameOriginRequest(spoofedForwardedHost).ok).toBe(false);

      const missingAll = new Request("http://localhost:3000/api/profile", {
        method: "PATCH",
        headers: { host: "localhost:3000" },
      });
      expect(validateSameOriginRequest(missingAll).ok).toBe(false);
    });
  });

  describe("5. Fail-closed Google OAuth email_verified validation", () => {
    it("accepts only explicit boolean email_verified === true", async () => {
      expect(isGoogleProfileVerified({ email_verified: true })).toBe(true);
      expect(isGoogleProfileVerified({ email_verified: false })).toBe(false);
      expect(isGoogleProfileVerified({})).toBe(false);
      expect(isGoogleProfileVerified({ email_verified: "true" })).toBe(false);
      expect(isGoogleProfileVerified(null)).toBe(false);
      expect(isGoogleProfileVerified(undefined)).toBe(false);

      const upsertSpy = vi.fn(async () => ({
        id: "u-oauth-1",
        email: "verified@example.com",
        name: "Verified",
        avatarUrl: null,
        role: "user" as const,
        hasPassword: false,
        providers: ["google"],
        preferences: {
          preferredEngine: "local-qwen" as const,
          preferredOllamaModel: "qwen2.5:3b",
          preferredLoraAdapter: "base",
          dailyStudyGoal: 20,
          timezone: "UTC",
        },
        createdAt: "",
        updatedAt: "",
      }));

      for (const badProfile of [
        { email_verified: false },
        {},
        undefined,
        null,
        { email_verified: "true" },
      ]) {
        const userObj: { id?: string; email: string } = { email: "victim@example.com" };
        const ok = await handleGoogleOAuthSignIn(
          {
            user: userObj,
            account: { provider: "google", providerAccountId: "g-123" },
            profile: badProfile as Record<string, unknown> | null | undefined,
          },
          { isConfigured: () => true, upsertUser: upsertSpy }
        );
        expect(ok).toBe(false);
      }
      expect(upsertSpy).not.toHaveBeenCalled();

      const validUser: { id?: string; email: string; role?: "user" | "demo"; isDemo?: boolean } = {
        email: "verified@example.com",
      };
      const ok = await handleGoogleOAuthSignIn(
        {
          user: validUser,
          account: { provider: "google", providerAccountId: "g-123" },
          profile: { email_verified: true, name: "Verified" },
        },
        { isConfigured: () => true, upsertUser: upsertSpy }
      );
      expect(ok).toBe(true);
      expect(upsertSpy).toHaveBeenCalledTimes(1);
      expect(validUser.id).toBe("u-oauth-1");
    });
  });
});
