/**
 * In-memory sliding-window rate limiter.
 *
 * Deployment limitation:
 * - State is stored in process memory (`Map`). It resets when the Node process
 *   restarts and is NOT shared across multiple worker processes or serverless
 *   instances (e.g., Vercel multi-region lambdas). For multi-instance hosting,
 *   replace this store with a shared backend (Redis / LibSQL).
 */
const buckets = new Map<string, number[]>();
const MAX_BUCKETS = 10_000;

function pruneExpiredBuckets(nowMs: number, windowMs: number): void {
  if (buckets.size <= MAX_BUCKETS) return;
  const cutoff = nowMs - windowMs;
  for (const [k, timestamps] of buckets.entries()) {
    const active = timestamps.filter((t) => t > cutoff);
    if (active.length === 0) {
      buckets.delete(k);
    } else {
      buckets.set(k, active);
    }
  }
}

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
  nowMs = Date.now()
): { allowed: boolean; retryAfterSec: number } {
  pruneExpiredBuckets(nowMs, windowMs);
  const cutoff = nowMs - windowMs;
  const timestamps = (buckets.get(key) || []).filter((t) => t > cutoff);

  if (timestamps.length >= maxRequests) {
    const oldest = timestamps[0] || nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    buckets.set(key, timestamps);
    return { allowed: false, retryAfterSec };
  }

  timestamps.push(nowMs);
  buckets.set(key, timestamps);
  return { allowed: true, retryAfterSec: 0 };
}

function normalizeCandidateIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  // Accept IPv4, IPv6, or IPv4-mapped IPv6 characters only
  if (!/^[0-9a-fA-F:.]+$/.test(trimmed)) return null;
  return trimmed;
}

/**
 * Resolves a rate-limit client key without blindly trusting spoofable headers.
 *
 * Trusted-proxy assumption:
 * - Proxy forwarding headers (`x-real-ip`, `cf-connecting-ip`,
 *   `x-vercel-forwarded-for`, `x-forwarded-for`) are ONLY consulted when
 *   `TRUST_PROXY_HEADERS=true` is explicitly configured in the server
 *   environment, which asserts that a trusted reverse proxy strips/overwrites
 *   client-supplied forwarding headers before reaching Next.js.
 * - When `TRUST_PROXY_HEADERS` is not `"true"` (local development or direct
 *   exposure), forwarding headers are ignored and a shared non-spoofable key
 *   (`"direct-local"`) is used so callers cannot bypass limits by rotating
 *   arbitrary `X-Forwarded-For` values.
 */
export function getRateLimitClientKey(req: Request): string {
  if (process.env.TRUST_PROXY_HEADERS?.trim() !== "true") {
    return "direct-local";
  }

  const singleIpHeaders = [
    req.headers.get("cf-connecting-ip"),
    req.headers.get("x-vercel-forwarded-for")?.split(",").pop(),
    req.headers.get("x-real-ip"),
  ];
  for (const candidate of singleIpHeaders) {
    const normalized = normalizeCandidateIp(candidate);
    if (normalized) return `ip:${normalized}`;
  }

  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff
      .split(",")
      .map((s) => normalizeCandidateIp(s))
      .filter((s): s is string => Boolean(s));
    if (parts.length > 0) {
      const trustedHops = Math.max(
        1,
        Number.parseInt(process.env.TRUSTED_PROXY_COUNT || "1", 10) || 1
      );
      const idx = Math.max(0, parts.length - trustedHops);
      return `ip:${parts[idx]}`;
    }
  }

  return "proxy-unknown";
}

export function resetRateLimitsForTests(): void {
  buckets.clear();
}
