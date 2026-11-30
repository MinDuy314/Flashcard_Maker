"use client";

import React, { useEffect, useRef } from "react";
import { SessionProvider, useSession } from "next-auth/react";
import { closeAllUserDatabases } from "@/lib/storage/indexeddb";
import { ensureDemoWorkspaceSeeded } from "@/lib/storage/demoSeeder";
import { resolveStorageNamespace } from "@/lib/storage/namespace";

function StorageLifecycleSync({ children }: { children: React.ReactNode }) {
  const { data: session, status } = useSession();
  const prevUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (status === "loading") return;

    const currentUserId = session?.user?.id ?? null;
    if (prevUserIdRef.current !== currentUserId) {
      // Close any previously opened IndexedDB handles when switching accounts or signing out
      void closeAllUserDatabases();
      prevUserIdRef.current = currentUserId;
    }

    if (session?.user?.id && session.user.isDemo) {
      const ns = resolveStorageNamespace({
        id: session.user.id,
        role: session.user.role,
        isDemo: session.user.isDemo,
      });
      void ensureDemoWorkspaceSeeded(ns, session.user.id);
    }
  }, [session, status]);

  return <>{children}</>;
}

export function AuthSessionProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <SessionProvider>
      <StorageLifecycleSync>{children}</StorageLifecycleSync>
    </SessionProvider>
  );
}
