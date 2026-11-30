import { afterEach, describe, expect, it } from "vitest";
import {
  closeAllUserDatabases,
  openUserDatabase,
  resetUserDatabase,
} from "@/lib/storage/indexeddb";
import {
  DEMO_NAMESPACE,
  resolveStorageNamespace,
  StorageAuthorizationError,
} from "@/lib/storage/namespace";
import {
  ensureDemoWorkspaceSeeded,
  resetDemoWorkspace,
} from "@/lib/storage/demoSeeder";
import type { FlashcardDeck } from "@/types";

describe("Local-First IndexedDB Account Isolation", () => {
  const createdNamespaces: string[] = [];

  afterEach(async () => {
    await closeAllUserDatabases();
    for (const ns of createdNamespaces) {
      await resetUserDatabase(ns);
    }
    createdNamespaces.length = 0;
  });

  it("rejects unauthenticated access to local storage namespaces", () => {
    expect(() => resolveStorageNamespace(null)).toThrow(StorageAuthorizationError);
    expect(() => resolveStorageNamespace(undefined)).toThrow(StorageAuthorizationError);
  });

  it("isolates User A, User B, and Demo Sandbox into separate IndexedDB databases", async () => {
    const nsA = resolveStorageNamespace({ id: "user-alpha", role: "user", isDemo: false });
    const nsB = resolveStorageNamespace({ id: "user-beta", role: "user", isDemo: false });
    const nsDemo = resolveStorageNamespace({ id: "demo-1", role: "demo", isDemo: true });
    createdNamespaces.push(nsA, nsB, nsDemo);

    expect(nsA).not.toBe(nsB);
    expect(nsDemo).toBe(DEMO_NAMESPACE);
    expect(nsA).not.toBe(nsDemo);

    const dbA = await openUserDatabase(nsA);
    const dbB = await openUserDatabase(nsB);

    const deckA: FlashcardDeck = {
      id: "deck-private-a",
      userId: "user-alpha",
      folderId: null,
      title: "Alpha Private Deck",
      description: "Private to Alpha",
      sourceRefIds: [],
      tags: [],
      isFavorite: false,
      isPublic: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await dbA.put("decks", deckA);

    expect(await dbA.get("decks", "deck-private-a")).toBeDefined();
    expect(await dbB.get("decks", "deck-private-a")).toBeUndefined();
  });

  it("seeds demo workspace only inside the isolated demo namespace and resets to initial state", async () => {
    const nsReal = resolveStorageNamespace({ id: "real-user-1", role: "user", isDemo: false });
    const nsDemo = resolveStorageNamespace({ id: "demo-sandbox-user", role: "demo", isDemo: true });
    createdNamespaces.push(nsReal, nsDemo);

    expect(await ensureDemoWorkspaceSeeded(nsReal, "real-user-1")).toBe(false);
    expect(await ensureDemoWorkspaceSeeded(nsDemo, "demo-sandbox-user")).toBe(true);

    const dbDemo = await openUserDatabase(nsDemo);
    await dbDemo.put("decks", {
      id: "temp-demo-custom",
      userId: "demo-sandbox-user",
      folderId: null,
      title: "Temporary Custom Demo Deck",
      description: "",
      sourceRefIds: [],
      tags: [],
      isFavorite: false,
      isPublic: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    expect((await dbDemo.getAll("decks")).length).toBe(2);

    await expect(resetDemoWorkspace(nsReal, "real-user-1")).rejects.toThrow(
      StorageAuthorizationError
    );

    const resetOk = await resetDemoWorkspace(nsDemo, "demo-sandbox-user");
    expect(resetOk).toBe(true);

    const dbDemoReset = await openUserDatabase(nsDemo);
    const resetDecks = await dbDemoReset.getAll("decks");
    expect(resetDecks.length).toBe(1);
    expect(resetDecks[0].id).toBe("demo-deck-ml");

    const dbReal = await openUserDatabase(nsReal);
    expect((await dbReal.getAll("decks")).length).toBe(0);
  });
});
