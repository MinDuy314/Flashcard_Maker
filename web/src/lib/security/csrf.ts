import { NextResponse } from "next/server";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function parseOriginSafely(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed === "null") return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

function getAllowedOrigins(req: Request): Set<string> {
  const allowed = new Set<string>();

  const authUrlOrigin = parseOriginSafely(process.env.AUTH_URL);
  if (authUrlOrigin) {
    allowed.add(authUrlOrigin);
  }

  const nextAuthOrigin = parseOriginSafely(process.env.NEXTAUTH_URL);
  if (nextAuthOrigin) {
    allowed.add(nextAuthOrigin);
  }

  const reqUrlOrigin = parseOriginSafely(req.url);
  if (reqUrlOrigin) {
    allowed.add(reqUrlOrigin);
  }

  const trustProxy = process.env.TRUST_PROXY_HEADERS?.trim() === "true";
  const forwardedHost = trustProxy
    ? req.headers.get("x-forwarded-host")?.split(",")[0]?.trim()
    : null;
  const host = (forwardedHost || req.headers.get("host") || "").trim();

  if (host && !/[\s/\\@]/.test(host)) {
    const forwardedProto = trustProxy
      ? req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase()
      : null;
    if (forwardedProto === "http" || forwardedProto === "https") {
      const origin = parseOriginSafely(`${forwardedProto}://${host}`);
      if (origin) allowed.add(origin);
    } else {
      const reqProto = reqUrlOrigin?.startsWith("https://") ? "https" : "http";
      const inferred = parseOriginSafely(`${reqProto}://${host}`);
      if (inferred) allowed.add(inferred);

      if (authUrlOrigin) {
        const authProto = authUrlOrigin.startsWith("https://") ? "https" : "http";
        const authHostInferred = parseOriginSafely(`${authProto}://${host}`);
        if (authHostInferred) allowed.add(authHostInferred);
      }
    }
  }

  return allowed;
}

/**
 * Same-origin CSRF protection for state-changing HTTP handlers.
 *
 * Policy:
 * - Rejects `Sec-Fetch-Site: cross-site`.
 * - If `Origin` is present, requires exact origin match (rejects `Origin: null`
 *   and cross-origin origins).
 * - If `Origin` is absent, validates `Referer` origin match; if both `Origin`
 *   and `Referer` are absent, allows only explicit `Sec-Fetch-Site: same-origin`
 *   and fails closed (403) otherwise so browser CSRF requests with stripped
 *   headers are rejected.
 */
export function validateSameOriginRequest(
  req: Request
): { ok: true } | { ok: false; status: 403; error: string } {
  const method = req.method.toUpperCase();
  if (SAFE_METHODS.has(method)) {
    return { ok: true };
  }

  const secFetchSite = req.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite === "cross-site") {
    return {
      ok: false,
      status: 403,
      error: "Cross-site state-changing request rejected by CSRF protection.",
    };
  }

  const allowedOrigins = getAllowedOrigins(req);

  const originHeader = req.headers.get("origin");
  if (originHeader !== null) {
    const parsedOrigin = parseOriginSafely(originHeader);
    if (!parsedOrigin || !allowedOrigins.has(parsedOrigin)) {
      return {
        ok: false,
        status: 403,
        error: "Cross-origin request rejected by CSRF protection.",
      };
    }
    return { ok: true };
  }

  const refererHeader = req.headers.get("referer");
  if (refererHeader !== null) {
    const parsedReferer = parseOriginSafely(refererHeader);
    if (!parsedReferer || !allowedOrigins.has(parsedReferer)) {
      return {
        ok: false,
        status: 403,
        error: "Cross-origin Referer rejected by CSRF protection.",
      };
    }
    return { ok: true };
  }

  if (secFetchSite === "same-origin") {
    return { ok: true };
  }

  return {
    ok: false,
    status: 403,
    error: "Missing Origin header on state-changing request.",
  };
}

export function requireSameOrigin(req: Request): NextResponse | null {
  const check = validateSameOriginRequest(req);
  if (check.ok === false) {
    return NextResponse.json({ error: check.error }, { status: check.status });
  }
  return null;
}
