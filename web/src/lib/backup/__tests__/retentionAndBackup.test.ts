import JSZip from "jszip";
import { afterEach, describe, expect, it } from "vitest";
import {
  closeAllUserDatabases,
  openUserDatabase,
  resetUserDatabase,
} from "@/lib/storage/indexeddb";
import { resolveStorageNamespace } from "@/lib/storage/namespace";
import { createDeckWithCards, createPage, listDecks, listPages } from "@/lib/workspace/repository";
import { saveTemporaryExtraction } from "@/lib/ingestion/tempStore";
import {
  DAYS_30_MS,
  GRACE_7_DAYS_MS,
  listArchivedExports,
  protectExtraction,
  reconfirmProtectedExtraction,
  runStorageLifecycleSweep,
} from "@/lib/retention/lifecycle";
import {
  exportFullLearningBackupZip,
  isSafeBackupEntryPath,
  validateAndRestoreBackupZip,
} from "@/lib/backup/zipBackup";

describe("Storage Retention Lifecycle & ZIP Backup/Restore", () => {
  const ns = resolveStorageNamespace({
    id: "backup-test-user",
    role: "user",
    isDemo: false,
  });

  afterEach(async () => {
    await closeAllUserDatabases();
    await resetUserDatabase(ns);
  });

  it("cleans inactive >30d temporary data without ever deleting user notes, decks, or cards", async () => {
    const t0 = new Date("2026-10-01T10:00:00.000Z");

    await createPage(ns, "backup-test-user", {
      title: "Permanent Study Note",
      contentMarkdown: "Must never be deleted by temporary cleanup.",
    });
    await createDeckWithCards(ns, "backup-test-user", {
      title: "Permanent Deck",
      cards: [{ front: "Q?", back: "A!" }],
    });

    const db = await openUserDatabase(ns);
    await db.put("tempExtractions", {
      id: "ext-stale-retained",
      userId: "backup-test-user",
      sourceRefId: "src-1",
      extractedText: "Stale retained text",
      segments: [],
      createdAt: t0.toISOString(),
      expiresAt: new Date(t0.getTime() + 86400000).toISOString(),
      lastAccessedAt: t0.toISOString(),
      retentionStatus: "retained",
    });

    const t35d = new Date(t0.getTime() + DAYS_30_MS + 5 * 24 * 3600 * 1000);
    const report = await runStorageLifecycleSweep(ns, "backup-test-user", t35d);
    expect(report.cleaned30dInactiveCount).toBe(1);

    expect((await listPages(ns)).length).toBe(1);
    expect((await listDecks(ns)).length).toBe(1);
  });

  it("enforces 30-day protection, 7-day grace period, and verified ZIP archiving before deactivation", async () => {
    const t0 = new Date("2026-10-01T10:00:00.000Z");
    const { extraction } = await saveTemporaryExtraction(
      ns,
      "backup-test-user",
      {
        sourceType: "pdf",
        title: "Protected Textbook",
        extractedText: "Critical textbook excerpt for verification.",
        segments: [{ pageNumber: 1, text: "Critical textbook excerpt for verification." }],
      },
      t0
    );

    const protectedItem = await protectExtraction(ns, extraction.id, t0);
    expect(protectedItem.retentionStatus).toBe("protected");

    // Reconfirming extends deadline another 30d
    const t10d = new Date(t0.getTime() + 10 * 24 * 3600 * 1000);
    const reconfirmed = await reconfirmProtectedExtraction(ns, extraction.id, t10d);
    expect(new Date(reconfirmed.reconfirmDueAt!).getTime()).toBeGreaterThan(
      new Date(protectedItem.reconfirmDueAt!).getTime()
    );

    // Move past 30 days from reconfirm -> enters 7-day grace period
    const tGrace = new Date(t10d.getTime() + DAYS_30_MS + 1000);
    const sweep1 = await runStorageLifecycleSweep(ns, "backup-test-user", tGrace);
    expect(sweep1.enteredGraceIds).toContain(extraction.id);

    // Move past 7-day grace period -> verified ZIP archive created, active text cleared
    const tExpiredGrace = new Date(
      t10d.getTime() + DAYS_30_MS + GRACE_7_DAYS_MS + 1000
    );
    const sweep2 = await runStorageLifecycleSweep(
      ns,
      "backup-test-user",
      tExpiredGrace
    );
    expect(sweep2.archivedIds).toContain(extraction.id);

    const archives = await listArchivedExports(ns);
    expect(archives.length).toBe(1);
    expect(archives[0].verified).toBe(true);

    const db = await openUserDatabase(ns);
    const archivedItem = await db.get("tempExtractions", extraction.id);
    expect(archivedItem?.retentionStatus).toBe("archived");
    expect(archivedItem?.extractedText).toBe("");
  });

  it("exports and restores full ZIP backups safely and blocks ZIP path traversal", async () => {
    expect(isSafeBackupEntryPath("manifest.json")).toBe(true);
    expect(isSafeBackupEntryPath("../evil.json")).toBe(false);
    expect(isSafeBackupEntryPath("data/../../etc/passwd")).toBe(false);
    expect(isSafeBackupEntryPath("/abs/path.json")).toBe(false);

    await createPage(ns, "backup-test-user", {
      title: "Backup Note",
      contentMarkdown: "Full backup roundtrip check.",
    });
    await createDeckWithCards(ns, "backup-test-user", {
      title: "Backup Deck",
      cards: [{ front: "Front?", back: "Back!" }],
    });

    const exported = await exportFullLearningBackupZip(ns, "backup-test-user", {
      includeRetainedSourceText: false,
    });
    expect(exported.manifest.counts.decks).toBe(1);
    expect(exported.manifest.counts.cards).toBe(1);

    // Restore into a second user's isolated database and verify ownership re-scoping
    const nsTarget = resolveStorageNamespace({
      id: "restore-target-user",
      role: "user",
      isDemo: false,
    });
    const restored = await validateAndRestoreBackupZip(
      nsTarget,
      "restore-target-user",
      exported.bytes,
      "replace"
    );
    expect(restored.restoredCounts.decks).toBe(1);
    const targetDecks = await listDecks(nsTarget);
    expect(targetDecks[0].userId).toBe("restore-target-user");
    await closeAllUserDatabases();
    await resetUserDatabase(nsTarget);

    // Reject archive with path traversal
    const evilZip = new JSZip();
    evilZip.file("../escape.txt", "bad");
    const evilBytes = await evilZip.generateAsync({ type: "uint8array" });
    await expect(
      validateAndRestoreBackupZip(ns, "backup-test-user", evilBytes)
    ).rejects.toThrow("Unsafe or unrecognized archive path");
  });
});
