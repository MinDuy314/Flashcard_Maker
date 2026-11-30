import { afterEach, describe, expect, it } from "vitest";
import {
  closeAllUserDatabases,
  openUserDatabase,
  resetUserDatabase,
} from "@/lib/storage/indexeddb";
import { resolveStorageNamespace } from "@/lib/storage/namespace";
import {
  computeStreaksFromDates,
  computeWorkspaceDashboard,
  createDeckWithCards,
  createFolder,
  createPage,
  deleteFolder,
  globalWorkspaceSearch,
  linkPageAndDeck,
  listDecks,
  listFolders,
  listPages,
  updateFolder,
  updatePage,
} from "@/lib/workspace/repository";

describe("Personal Workspace Repository", () => {
  const ns = resolveStorageNamespace({
    id: "workspace-test-user",
    role: "user",
    isDemo: false,
  });

  afterEach(async () => {
    await closeAllUserDatabases();
    await resetUserDatabase(ns);
  });

  it("supports nested folders, cycle prevention, and safe folder deletion", async () => {
    const root = await createFolder(ns, "workspace-test-user", { name: "Biology" });
    const child = await createFolder(ns, "workspace-test-user", {
      name: "Genetics",
      parentId: root.id,
    });

    await expect(
      updateFolder(ns, root.id, { parentId: child.id })
    ).rejects.toThrow("descendants");

    const page = await createPage(ns, "workspace-test-user", {
      title: "DNA Replication",
      folderId: child.id,
      contentMarkdown: "Helicase unwinds double-stranded DNA.",
      tags: ["Bio", "Genetics"],
    });

    // Deleting parent folder moves notes back to root instead of deleting user notes
    await deleteFolder(ns, root.id);

    const remainingFolders = await listFolders(ns);
    expect(remainingFolders.length).toBe(0);

    const pages = await listPages(ns);
    expect(pages.length).toBe(1);
    expect(pages[0].id).toBe(page.id);
    expect(pages[0].folderId).toBeNull();
  });

  it("links notes, sources, and decks and finds them via global search", async () => {
    const db = await openUserDatabase(ns);
    await db.put("sources", {
      id: "src-1",
      userId: "workspace-test-user",
      sourceType: "pdf",
      title: "Cell Bio Lecture 1",
      originalFilename: "lecture1.pdf",
      pageNumber: 3,
      extractedAt: new Date().toISOString(),
      linkedDeckIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const page = await createPage(ns, "workspace-test-user", {
      title: "Mitochondria Notes",
      contentMarkdown: "ATP synthesis occurs via oxidative phosphorylation.",
      summaryMarkdown: "Powerhouse ATP synthesis overview.",
      tags: ["cell-bio"],
      sourceRefId: "src-1",
      isFavorite: true,
    });

    const { deck } = await createDeckWithCards(ns, "workspace-test-user", {
      title: "Bio Exam Deck",
      tags: ["cell-bio"],
      cards: [
        {
          front: "Where does oxidative phosphorylation occur?",
          back: "Inner mitochondrial membrane",
          citation: { pageNumber: 3, sectionHeading: "Energy Metabolism" },
        },
      ],
    });

    await linkPageAndDeck(ns, page.id, deck.id);

    const updatedDecks = await listDecks(ns);
    expect(updatedDecks[0].sourceRefIds).toContain("src-1");

    const searchByTerm = await globalWorkspaceSearch(ns, "oxidative");
    expect(searchByTerm.pages.length).toBe(1);
    expect(searchByTerm.cards.length).toBe(1);

    const searchByTag = await globalWorkspaceSearch(ns, "", "cell-bio");
    expect(searchByTag.pages.length).toBe(1);
    expect(searchByTag.decks.length).toBe(1);
  });

  it("computes real streaks and dashboard counts from review logs", async () => {
    const streaks = computeStreaksFromDates(
      ["2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30"],
      "2026-11-30"
    );
    expect(streaks.currentStreak).toBe(4);
    expect(streaks.longestStreak).toBe(4);

    const broken = computeStreaksFromDates(["2026-11-20", "2026-11-21"], "2026-11-30");
    expect(broken.currentStreak).toBe(0);
    expect(broken.longestStreak).toBe(2);

    const page = await createPage(ns, "workspace-test-user", {
      title: "Pinned Summary",
      isPinned: true,
    });
    await updatePage(ns, page.id, { isFavorite: true });

    await createDeckWithCards(ns, "workspace-test-user", {
      title: "Due Deck",
      cards: [{ front: "Q1", back: "A1" }],
    });

    const dash = await computeWorkspaceDashboard(ns, "UTC");
    expect(dash.stats.totalCards).toBe(1);
    expect(dash.stats.cardsDueToday).toBe(1);
    expect(dash.favoritePages.length).toBe(1);
  });
});
