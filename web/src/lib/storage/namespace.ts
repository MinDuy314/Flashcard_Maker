import type { SessionUser } from "@/types";

export class StorageAuthorizationError extends Error {
  constructor(message = "Authentication required to access local learning storage.") {
    super(message);
    this.name = "StorageAuthorizationError";
  }
}

export const DEMO_NAMESPACE = "demo_sandbox";

/**
 * Resolves a strict, collision-free local IndexedDB namespace for the active user.
 * Demo accounts are always isolated in `demo_sandbox`, separate from real user accounts.
 */
export function resolveStorageNamespace(
  user: Pick<SessionUser, "id" | "role" | "isDemo"> | null | undefined
): string {
  if (!user || !user.id) {
    throw new StorageAuthorizationError();
  }
  if (user.isDemo || user.role === "demo") {
    return DEMO_NAMESPACE;
  }
  const safeId = user.id.replace(/[^a-zA-Z0-9_-]/g, "_");
  if (!safeId) {
    throw new StorageAuthorizationError("Invalid user identifier for local storage.");
  }
  return `user_${safeId}`;
}

export function getDatabaseName(namespace: string): string {
  return `flashcard_platform__${namespace}`;
}
