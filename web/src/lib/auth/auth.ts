import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { z } from "zod";
import {
  authConfig,
  isDemoModeEnabled,
} from "./auth.config";
import { handleGoogleOAuthSignIn } from "./oauth";
import {
  authenticateWithPassword,
  getOrCreateDemoUser,
} from "./users";

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  trustHost: true,
  providers: [
    ...authConfig.providers,
    Credentials({
      id: "credentials",
      name: "Email and Password",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(rawCredentials) {
        const parsed = credentialsSchema.safeParse(rawCredentials);
        if (!parsed.success) return null;

        const user = await authenticateWithPassword(
          parsed.data.email,
          parsed.data.password
        );
        if (!user) return null;

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          isDemo: false,
        };
      },
    }),
    ...(isDemoModeEnabled()
      ? [
          Credentials({
            id: "demo",
            name: "Demo Sandbox",
            credentials: {},
            async authorize() {
              if (!isDemoModeEnabled()) return null;
              const demo = await getOrCreateDemoUser();
              return {
                id: demo.id,
                email: demo.email,
                name: demo.name,
                role: "demo" as const,
                isDemo: true,
              };
            },
          }),
        ]
      : []),
  ],
  callbacks: {
    ...authConfig.callbacks,
    async signIn({ user, account, profile }) {
      return handleGoogleOAuthSignIn({
        user,
        account,
        profile: profile as Record<string, unknown> | null | undefined,
      });
    },
  },
});
