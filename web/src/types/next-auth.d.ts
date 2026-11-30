import type { DefaultSession } from "next-auth";
import type { UserRole } from "./platform";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      email: string;
      name: string;
      role: UserRole;
      isDemo: boolean;
    } & DefaultSession["user"];
  }

  interface User {
    id: string;
    email: string;
    name: string;
    role: UserRole;
    isDemo: boolean;
  }
}
