import JSZip from "jszip";
import { z } from "zod";
import type {
  BackupManifest,
  FlashcardDeck,
  FlashcardItem,
  ReviewLogRecord,
  SourceReference,
  StudySessionRecord,
  TemporaryExtraction,
  WorkspaceFolder,
  WorkspacePage,
} from "@/types";
import { openUserDatabase } from "@/lib/storage/indexeddb";
import { sha256Hex } from "@/lib/retention/lifecycle";

export const BACKUP_FORMAT_VERSION = "1.0.0";
export const MAX_BACKUP_ZIP_BYTES = 50 * 1024 * 1024; // 50 MB compressed
export const MAX_BACKUP_UNCOMPRESSED_BYTES = 100 * 1024 * 1024; // 100 MB uncompressed
export const MAX_BACKUP_ENTRY_COUNT = 200;

const ALLOWED_BACKUP_PATHS = new Set([
  "manifest.json",
  "data/folders.json",
  "data/pages.json",
  "data/sources.json",
  "data/decks.json",
  "data/cards.json",
  "data/study_sessions.json",
  "data/review_logs.json",
  "data/retained_extractions.json",
]);

const ManifestSchema = z.object({
  formatVersion: z.literal(BACKUP_FORMAT_VERSION),
  appName: z.string().min(1),
  exportedAt: z.string().min(1),
  userId: z.string().min(1),
  includesRetainedSourceText: z.boolean(),
  counts: z.object({
    folders: z.number().int().nonnegative(),
    pages: z.number().int().nonnegative(),
    sources: z.number().int().nonnegative(),
    decks: z.number().int().nonnegative(),
    cards: z.number().int().nonnegative(),
    studySessions: z.number().int().nonnegative(),
    reviewLogs: z.number().int().nonnegative(),
    retainedExtractions: z.number().int().nonnegative(),
  }),
});

export function isSafeBackupEntryPath(entryPath: string): boolean {
  if (!entryPath || entryPath.includes("\0")) return false;
  if (entryPath.includes("\\") || entryPath.startsWith("/")) return false;
  if (/^[a-zA-Z]:/.test(entryPath)) return false;
  const parts = entryPath.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return false;
  return ALLOWED_BACKUP_PATHS.has(entryPath);
}

export async function exportFullLearningBackupZip(
  namespace: string,
  userId: string,
  options?: { includeRetainedSourceText?: boolean }
): Promise<{
  bytes: Uint8Array;
  blob: Blob;
  filename: string;
  manifest: BackupManifest;
  checksumSha256: string;
}> {
  const includeRetained = Boolean(options?.includeRetainedSourceText);
  const db = await openUserDatabase(namespace);

  const [folders, pages, sources, decks, cards, studySessions, reviewLogs, extractions] =
    await Promise.all([
      db.getAll("folders"),
      db.getAll("pages"),
      db.getAll("sources"),
      db.getAll("decks"),
      db.getAll("cards"),
      db.getAll("studySessions"),
      db.getAll("reviewLogs"),
      db.getAll("tempExtractions"),
    ]);

  const retainedExtractions = includeRetained
    ? extractions.filter(
        (e) =>
          e.retentionStatus === "retained" ||
          e.retentionStatus === "protected" ||
          e.retentionStatus === "grace_period"
      )
    : [];

  const exportedAt = new Date().toISOString();
  const manifest: BackupManifest = {
    formatVersion: BACKUP_FORMAT_VERSION,
    appName: "Flashcard AI Learning Platform",
    exportedAt,
    userId,
    includesRetainedSourceText: includeRetained,
    counts: {
      folders: folders.length,
      pages: pages.length,
      sources: sources.length,
      decks: decks.length,
      cards: cards.length,
      studySessions: studySessions.length,
      reviewLogs: reviewLogs.length,
      retainedExtractions: retainedExtractions.length,
    },
  };

  const zip = new JSZip();
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  zip.file("data/folders.json", JSON.stringify(folders, null, 2));
  zip.file("data/pages.json", JSON.stringify(pages, null, 2));
  zip.file("data/sources.json", JSON.stringify(sources, null, 2));
  zip.file("data/decks.json", JSON.stringify(decks, null, 2));
  zip.file("data/cards.json", JSON.stringify(cards, null, 2));
  zip.file("data/study_sessions.json", JSON.stringify(studySessions, null, 2));
  zip.file("data/review_logs.json", JSON.stringify(reviewLogs, null, 2));
  if (includeRetained) {
    zip.file(
      "data/retained_extractions.json",
      JSON.stringify(retainedExtractions, null, 2)
    );
  }

  const bytes = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
  });
  const checksumSha256 = await sha256Hex(bytes);
  const datePart = exportedAt.slice(0, 10);
  const filename = `flashcard-platform-backup-${datePart}.zip`;

  return {
    bytes,
    blob: new Blob([new Uint8Array(bytes)], { type: "application/zip" }),
    filename,
    manifest,
    checksumSha256,
  };
}

export interface BackupRestoreResult {
  manifest: BackupManifest;
  restoredCounts: {
    folders: number;
    pages: number;
    sources: number;
    decks: number;
    cards: number;
    studySessions: number;
    reviewLogs: number;
    retainedExtractions: number;
  };
}

export async function validateAndRestoreBackupZip(
  namespace: string,
  targetUserId: string,
  zipInput: Uint8Array | ArrayBuffer,
  mode: "merge" | "replace" = "merge"
): Promise<BackupRestoreResult> {
  const bytes =
    zipInput instanceof Uint8Array ? zipInput : new Uint8Array(zipInput);

  if (bytes.byteLength === 0) {
    throw new Error("Backup archive is empty.");
  }
  if (bytes.byteLength > MAX_BACKUP_ZIP_BYTES) {
    throw new Error("Backup archive exceeds 50 MB size limit.");
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error("Malformed or unreadable ZIP archive.");
  }

  const entryNames = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  if (entryNames.length === 0 || entryNames.length > MAX_BACKUP_ENTRY_COUNT) {
    throw new Error("Backup archive entry count is invalid or exceeds safety limits.");
  }

  for (const name of entryNames) {
    if (!isSafeBackupEntryPath(name)) {
      throw new Error(
        `Unsafe or unrecognized archive path detected: '${name}'. Restore aborted.`
      );
    }
  }

  const manifestEntry = zip.file("manifest.json");
  if (!manifestEntry) {
    throw new Error("Incompatible backup: missing manifest.json.");
  }

  let totalUncompressed = 0;
  const readJsonEntry = async <T>(path: string, required = true): Promise<T[]> => {
    const file = zip.file(path);
    if (!file) {
      if (required) {
        throw new Error(`Incomplete backup: missing '${path}'.`);
      }
      return [];
    }
    const text = await file.async("string");
    totalUncompressed += text.length;
    if (totalUncompressed > MAX_BACKUP_UNCOMPRESSED_BYTES) {
      throw new Error("Backup uncompressed size exceeds safety limit.");
    }
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) {
      throw new Error(`Invalid backup data format in '${path}': expected array.`);
    }
    return parsed as T[];
  };

  const manifestRaw = await manifestEntry.async("string");
  totalUncompressed += manifestRaw.length;
  const manifestParsed = ManifestSchema.safeParse(JSON.parse(manifestRaw));
  if (!manifestParsed.success) {
    throw new Error(
      "Incompatible or malformed backup manifest version."
    );
  }

  const folders = await readJsonEntry<WorkspaceFolder>("data/folders.json");
  const pages = await readJsonEntry<WorkspacePage>("data/pages.json");
  const sources = await readJsonEntry<SourceReference>("data/sources.json");
  const decks = await readJsonEntry<FlashcardDeck>("data/decks.json");
  const cards = await readJsonEntry<FlashcardItem>("data/cards.json");
  const studySessions = await readJsonEntry<StudySessionRecord>("data/study_sessions.json");
  const reviewLogs = await readJsonEntry<ReviewLogRecord>("data/review_logs.json");
  const retainedExtractions = await readJsonEntry<TemporaryExtraction>(
    "data/retained_extractions.json",
    false
  );

  // Structural validation on every record before touching IndexedDB
  for (const f of folders) {
    if (!f.id || !f.name) throw new Error("Invalid folder entry in backup.");
  }
  for (const p of pages) {
    if (!p.id || !p.title) throw new Error("Invalid page entry in backup.");
  }
  for (const s of sources) {
    if (!s.id || !s.title || !s.sourceType) {
      throw new Error("Invalid source reference entry in backup.");
    }
  }
  for (const d of decks) {
    if (!d.id || !d.title) throw new Error("Invalid deck entry in backup.");
  }
  for (const c of cards) {
    if (!c.id || !c.deckId || !c.front || !c.back) {
      throw new Error("Invalid flashcard entry in backup.");
    }
  }
  for (const ss of studySessions) {
    if (!ss.id || !ss.startedAt) throw new Error("Invalid study session entry in backup.");
  }
  for (const rl of reviewLogs) {
    if (!rl.id || !rl.cardId || !rl.reviewedAt) {
      throw new Error("Invalid review log entry in backup.");
    }
  }

  const db = await openUserDatabase(namespace);
  const tx = db.transaction(
    [
      "folders",
      "pages",
      "sources",
      "decks",
      "cards",
      "studySessions",
      "reviewLogs",
      "tempExtractions",
    ],
    "readwrite"
  );

  if (mode === "replace") {
    await tx.objectStore("folders").clear();
    await tx.objectStore("pages").clear();
    await tx.objectStore("sources").clear();
    await tx.objectStore("decks").clear();
    await tx.objectStore("cards").clear();
    await tx.objectStore("studySessions").clear();
    await tx.objectStore("reviewLogs").clear();
    await tx.objectStore("tempExtractions").clear();
  }

  // Re-scope imported ownership strictly to active authenticated userId
  for (const f of folders) await tx.objectStore("folders").put({ ...f, userId: targetUserId });
  for (const p of pages) await tx.objectStore("pages").put({ ...p, userId: targetUserId });
  for (const s of sources) await tx.objectStore("sources").put({ ...s, userId: targetUserId });
  for (const d of decks) {
    await tx.objectStore("decks").put({ ...d, userId: targetUserId, isPublic: false });
  }
  for (const c of cards) await tx.objectStore("cards").put({ ...c, userId: targetUserId });
  for (const ss of studySessions) {
    await tx.objectStore("studySessions").put({ ...ss, userId: targetUserId });
  }
  for (const rl of reviewLogs) {
    await tx.objectStore("reviewLogs").put({ ...rl, userId: targetUserId });
  }
  for (const ext of retainedExtractions) {
    await tx.objectStore("tempExtractions").put({ ...ext, userId: targetUserId });
  }
  await tx.done;

  return {
    manifest: manifestParsed.data as BackupManifest,
    restoredCounts: {
      folders: folders.length,
      pages: pages.length,
      sources: sources.length,
      decks: decks.length,
      cards: cards.length,
      studySessions: studySessions.length,
      reviewLogs: reviewLogs.length,
      retainedExtractions: retainedExtractions.length,
    },
  };
}
