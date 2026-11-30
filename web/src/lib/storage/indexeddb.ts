import { openDB, deleteDB, type DBSchema, type IDBPDatabase } from "idb";
import type {
  ArchivedExportRecord,
  FlashcardDeck,
  FlashcardItem,
  ReviewLogRecord,
  SourceReference,
  StudySessionRecord,
  TemporaryExtraction,
  WorkspaceFolder,
  WorkspacePage,
} from "@/types";
import { getDatabaseName } from "./namespace";

export const INDEXEDDB_SCHEMA_VERSION = 1;

export interface PlatformDBSchema extends DBSchema {
  folders: {
    key: string;
    value: WorkspaceFolder;
    indexes: { by_parent: string; by_updated: string };
  };
  pages: {
    key: string;
    value: WorkspacePage;
    indexes: { by_folder: string; by_updated: string; by_last_opened: string };
  };
  sources: {
    key: string;
    value: SourceReference;
    indexes: { by_type: string; by_extracted_at: string };
  };
  tempExtractions: {
    key: string;
    value: TemporaryExtraction;
    indexes: { by_expires_at: string; by_status: string; by_source: string };
  };
  decks: {
    key: string;
    value: FlashcardDeck;
    indexes: { by_folder: string; by_updated: string };
  };
  cards: {
    key: string;
    value: FlashcardItem;
    indexes: { by_deck: string; by_due: string };
  };
  studySessions: {
    key: string;
    value: StudySessionRecord;
    indexes: { by_deck: string; by_started_at: string };
  };
  reviewLogs: {
    key: string;
    value: ReviewLogRecord;
    indexes: { by_deck: string; by_card: string; by_reviewed_at: string };
  };
  archives: {
    key: string;
    value: ArchivedExportRecord;
    indexes: { by_created_at: string; by_kind: string };
  };
  meta: {
    key: string;
    value: { key: string; value: unknown; updatedAt: string };
  };
}

const openHandles = new Map<string, Promise<IDBPDatabase<PlatformDBSchema>>>();

function ensureIndexedDBAvailable(): void {
  if (typeof indexedDB === "undefined") {
    throw new Error("IndexedDB is not available in this environment.");
  }
}

export async function openUserDatabase(
  namespace: string
): Promise<IDBPDatabase<PlatformDBSchema>> {
  ensureIndexedDBAvailable();
  const dbName = getDatabaseName(namespace);

  const cached = openHandles.get(dbName);
  if (cached) {
    return cached;
  }

  const handlePromise = openDB<PlatformDBSchema>(dbName, INDEXEDDB_SCHEMA_VERSION, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        const folders = db.createObjectStore("folders", { keyPath: "id" });
        folders.createIndex("by_parent", "parentId");
        folders.createIndex("by_updated", "updatedAt");

        const pages = db.createObjectStore("pages", { keyPath: "id" });
        pages.createIndex("by_folder", "folderId");
        pages.createIndex("by_updated", "updatedAt");
        pages.createIndex("by_last_opened", "lastOpenedAt");

        const sources = db.createObjectStore("sources", { keyPath: "id" });
        sources.createIndex("by_type", "sourceType");
        sources.createIndex("by_extracted_at", "extractedAt");

        const tempExtractions = db.createObjectStore("tempExtractions", {
          keyPath: "id",
        });
        tempExtractions.createIndex("by_expires_at", "expiresAt");
        tempExtractions.createIndex("by_status", "retentionStatus");
        tempExtractions.createIndex("by_source", "sourceRefId");

        const decks = db.createObjectStore("decks", { keyPath: "id" });
        decks.createIndex("by_folder", "folderId");
        decks.createIndex("by_updated", "updatedAt");

        const cards = db.createObjectStore("cards", { keyPath: "id" });
        cards.createIndex("by_deck", "deckId");
        cards.createIndex("by_due", "fsrs.due");

        const sessions = db.createObjectStore("studySessions", {
          keyPath: "id",
        });
        sessions.createIndex("by_deck", "deckId");
        sessions.createIndex("by_started_at", "startedAt");

        const logs = db.createObjectStore("reviewLogs", { keyPath: "id" });
        logs.createIndex("by_deck", "deckId");
        logs.createIndex("by_card", "cardId");
        logs.createIndex("by_reviewed_at", "reviewedAt");

        const archives = db.createObjectStore("archives", { keyPath: "id" });
        archives.createIndex("by_created_at", "createdAt");
        archives.createIndex("by_kind", "kind");

        db.createObjectStore("meta", { keyPath: "key" });
      }
    },
    terminated() {
      openHandles.delete(dbName);
    },
  });

  openHandles.set(dbName, handlePromise);
  const db = await handlePromise;
  await db.put("meta", {
    key: "schema_version",
    value: INDEXEDDB_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
  });
  return db;
}

export async function closeAllUserDatabases(): Promise<void> {
  const entries = Array.from(openHandles.entries());
  openHandles.clear();
  for (const [, promise] of entries) {
    try {
      const db = await promise;
      db.close();
    } catch {
      // ignore close errors
    }
  }
}

export async function resetUserDatabase(namespace: string): Promise<void> {
  ensureIndexedDBAvailable();
  const dbName = getDatabaseName(namespace);
  const existing = openHandles.get(dbName);
  if (existing) {
    openHandles.delete(dbName);
    try {
      const db = await existing;
      db.close();
    } catch {
      // ignore
    }
  }
  await deleteDB(dbName);
}

export interface StorageEstimateInfo {
  supported: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
  percentUsed: number | null;
  persisted: boolean | null;
}

export async function getStorageQuotaEstimate(): Promise<StorageEstimateInfo> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
    return {
      supported: false,
      usageBytes: null,
      quotaBytes: null,
      percentUsed: null,
      persisted: null,
    };
  }
  try {
    const estimate = await navigator.storage.estimate();
    const usage = estimate.usage ?? null;
    const quota = estimate.quota ?? null;
    const percentUsed =
      usage !== null && quota !== null && quota > 0
        ? Math.round((usage / quota) * 10000) / 100
        : null;
    const persisted = navigator.storage.persisted
      ? await navigator.storage.persisted()
      : null;
    return {
      supported: true,
      usageBytes: usage,
      quotaBytes: quota,
      percentUsed,
      persisted,
    };
  } catch {
    return {
      supported: false,
      usageBytes: null,
      quotaBytes: null,
      percentUsed: null,
      persisted: null,
    };
  }
}
