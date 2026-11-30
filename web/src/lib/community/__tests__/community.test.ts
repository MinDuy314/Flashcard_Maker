import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resetDbClientForTests } from "@/lib/db/client";
import { resetMigrationCacheForTests } from "@/lib/db/migrations";
import { createUserWithPassword } from "@/lib/auth/users";
import { checkRateLimit, resetRateLimitsForTests } from "@/lib/security/rateLimit";
import {
  addDeckComment,
  deletePublicDeck,
  getPublicDeckBySlug,
  incrementPublicDeckCopy,
  listDeckComments,
  listPublicDecks,
  publishPublicDeck,
  reportPublicDeck,
  sanitizeDeckForPublishing,
} from "@/lib/community/repository";

describe("Community Library, Privacy Sanitization & Moderation", () => {
  let tmpDir: string;
  const origDbUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "flashcard-community-test-"));
    process.env.DATABASE_URL = `file:${path.join(tmpDir, "test.db")}`;
    resetDbClientForTests();
    resetMigrationCacheForTests();
    resetRateLimitsForTests();
  });

  afterEach(() => {
    resetDbClientForTests();
    resetMigrationCacheForTests();
    if (origDbUrl !== undefined) process.env.DATABASE_URL = origDbUrl;
    else delete process.env.DATABASE_URL;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("strips private source refs, citations, and FSRS state when publishing", () => {
    const privateDeck = {
      id: "deck-1",
      userId: "user-1",
      folderId: "secret-folder",
      title: "Neuroscience",
      description: "Synaptic plasticity",
      sourceRefIds: ["private-pdf-1"],
      tags: ["neuro"],
      isFavorite: true,
      isPublic: false,
      originDeckId: null,
      originAuthorName: null,
      createdAt: "",
      updatedAt: "",
    };

    const privateCards = [
      {
        id: "c1",
        deckId: "deck-1",
        userId: "user-1",
        cardType: "qa" as const,
        front: "What is LTP?",
        back: "Long-term potentiation of synaptic transmission.",
        difficulty: "intermediate" as const,
        language: "en",
        citation: {
          sourceRefId: "private-pdf-1",
          pageNumber: 12,
          excerpt: "Private textbook excerpt",
        },
        fsrs: {
          due: "",
          stability: 10,
          difficulty: 5,
          elapsedDays: 1,
          scheduledDays: 4,
          reps: 3,
          lapses: 0,
          state: 2 as const,
        },
        mastered: true,
        createdAt: "",
        updatedAt: "",
      },
    ];

    const sanitized = sanitizeDeckForPublishing(privateDeck, privateCards);
    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain("private-pdf-1");
    expect(serialized).not.toContain("Private textbook excerpt");
    expect(serialized).not.toContain("secret-folder");
    expect(serialized).not.toContain("stability");
    expect(sanitized.cards.length).toBe(1);
  });

  it("supports publish, search, copy attribution, comments, author permissions, and report moderation", async () => {
    const author = await createUserWithPassword({
      email: "author@example.com",
      name: "Author One",
      password: "Password123",
    });
    const r1 = await createUserWithPassword({
      email: "rep1@example.com",
      name: "Reporter 1",
      password: "Password123",
    });
    const r2 = await createUserWithPassword({
      email: "rep2@example.com",
      name: "Reporter 2",
      password: "Password123",
    });
    const r3 = await createUserWithPassword({
      email: "rep3@example.com",
      name: "Reporter 3",
      password: "Password123",
    });

    const pub = await publishPublicDeck({
      authorUserId: author.id,
      authorName: author.name,
      deck: {
        title: "Public Biology Deck",
        description: "Core cell bio concepts",
        tags: ["biology"],
        originDeckId: null,
        originAuthorName: null,
      },
      cards: [
        {
          cardType: "qa",
          front: "What is osmosis?",
          back: "Diffusion of water across a semipermeable membrane.",
          difficulty: "beginner",
          language: "en",
        },
      ],
    });

    const found = await listPublicDecks({ query: "osmosis" });
    expect(found.length).toBe(0); // search checks title/description/author/tags
    const foundByTag = await listPublicDecks({ tag: "biology" });
    expect(foundByTag.length).toBe(1);

    const copied = await incrementPublicDeckCopy(pub.slug);
    expect(copied?.copyCount).toBe(1);

    await addDeckComment({
      deckId: pub.id,
      userId: r1.id,
      authorName: r1.name,
      body: "Clear and concise!",
    });
    expect((await listDeckComments(pub.id)).length).toBe(1);

    // Non-author cannot delete
    const denied = await deletePublicDeck(pub.slug, r1.id);
    expect(denied.ok).toBe(false);
    expect(denied.status).toBe(403);

    // 3 distinct reports auto-hide deck from discovery
    await reportPublicDeck({ deckId: pub.id, reporterUserId: r1.id, reason: "spam" });
    await reportPublicDeck({ deckId: pub.id, reporterUserId: r2.id, reason: "spam" });
    const mod = await reportPublicDeck({
      deckId: pub.id,
      reporterUserId: r3.id,
      reason: "spam",
    });
    expect(mod.hiddenByModeration).toBe(true);
    expect(await getPublicDeckBySlug(pub.slug)).toBeNull();
  });

  it("enforces sliding-window rate limits", () => {
    const t0 = 1_700_000_000_000;
    expect(checkRateLimit("u1", 2, 60_000, t0).allowed).toBe(true);
    expect(checkRateLimit("u1", 2, 60_000, t0 + 1000).allowed).toBe(true);
    const blocked = checkRateLimit("u1", 2, 60_000, t0 + 2000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
  });
});
