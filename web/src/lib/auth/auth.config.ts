import type { NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";
import type { UserRole } from "@/types";

export const PROTECTED_ROUTE_PREFIXES = [
  "/workspace",
  "/ingest",
  "/generate",
  "/study",
  "/analytics",
  "/backup",
  "/settings",
  "/profile",
];

export function isProtectedPathname(pathname: string): boolean {
  return PROTECTED_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() &&
      process.env.GOOGLE_CLIENT_SECRET?.trim()
  );
}

/**
 * Google OAuth is deferred from the initial launch. It stays disabled unless
 * BOTH `ENABLE_GOOGLE_OAUTH=true` and valid client credentials are configured.
 */
export function isGoogleOAuthEnabled(): boolean {
  return (
    process.env.ENABLE_GOOGLE_OAUTH?.trim() === "true" &&
    isGoogleOAuthConfigured()
  );
}

export function isDemoModeEnabled(): boolean {
  return process.env.ENABLE_DEMO_MODE !== "false";
}

export const authConfig = {
  secret: process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET,
  session: {
    strategy: "jwt",
    maxAge: 7 * 24 * 60 * 60, // 7 days
  },
  pages: {
    signIn: "/login",
  },
  providers: [
    ...(isGoogleOAuthEnabled()
      ? [
          Google({
            clientId: process.env.GOOGLE_CLIENT_ID!.trim(),
            clientSecret: process.env.GOOGLE_CLIENT_SECRET!.trim(),
          }),
        ]
      : []),
  ],
  callbacks: {
    authorized({ auth, request: { nextUrl } }) {
      const isLoggedIn = Boolean(auth?.user?.id);
      if (isProtectedPathname(nextUrl.pathname)) {
        if (!isLoggedIn) {
          const loginUrl = new URL("/login", nextUrl.origin);
          loginUrl.searchParams.set("callbackUrl", nextUrl.pathname + nextUrl.search);
          return Response.redirect(loginUrl);
        }
      }
      return true;
    },
    jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
        token.role = user.role;
        token.isDemo = user.isDemo;
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        const role: UserRole = token.role === "demo" ? "demo" : "user";
        session.user.id = typeof token.sub === "string" ? token.sub : "";
        session.user.role = role;
        session.user.isDemo = Boolean(token.isDemo) || role === "demo";
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
