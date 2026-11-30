import NextAuth from "next-auth";
import { authConfig } from "@/lib/auth/auth.config";

export const { auth: middleware } = NextAuth(authConfig);

export const config = {
  matcher: [
    "/workspace/:path*",
    "/ingest/:path*",
    "/generate/:path*",
    "/study/:path*",
    "/analytics/:path*",
    "/backup/:path*",
    "/settings/:path*",
    "/profile/:path*",
  ],
};
