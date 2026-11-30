import type {
  ExtractedSegment,
  SourceReference,
  SourceType,
  TemporaryExtraction,
} from "@/types";
import { openUserDatabase } from "@/lib/storage/indexeddb";

export const TEMP_EXTRACTION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export interface IngestionSaveInput {
  sourceType: SourceType;
  title: string;
  originalFilename?: string | null;
  sourceUrl?: string | null;
  pageNumber?: number | null;
  youtubeTimestampSec?: number | null;
  sectionHeading?: string | null;
  mimeType?: string | null;
  fileSizeBytes?: number | null;
  extractedText: string;
  segments: ExtractedSegment[];
  extractedAt?: string;
}

export async function saveTemporaryExtraction(
  namespace: string,
  userId: string,
  input: IngestionSaveInput,
  nowDate = new Date()
): Promise<{ source: SourceReference; extraction: TemporaryExtraction }> {
  const db = await openUserDatabase(namespace);
  const nowIso = nowDate.toISOString();
  const expiresAt = new Date(
    nowDate.getTime() + TEMP_EXTRACTION_TTL_MS
  ).toISOString();

  const source: SourceReference = {
    id: makeId("src"),
    userId,
    sourceType: input.sourceType,
    title: input.title.trim() || "Extracted Source",
    originalFilename: input.originalFilename ?? null,
    sourceUrl: input.sourceUrl ?? null,
    pageNumber: input.pageNumber ?? null,
    youtubeTimestampSec: input.youtubeTimestampSec ?? null,
    sectionHeading: input.sectionHeading ?? null,
    extractedAt: input.extractedAt || nowIso,
    mimeType: input.mimeType ?? null,
    fileSizeBytes: input.fileSizeBytes ?? null,
    linkedDeckIds: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const extraction: TemporaryExtraction = {
    id: makeId("ext"),
    userId,
    sourceRefId: source.id,
    extractedText: input.extractedText,
    segments: input.segments,
    createdAt: nowIso,
    expiresAt,
    lastAccessedAt: nowIso,
    retentionStatus: "ephemeral_24h",
    protectedAt: null,
    lastConfirmedAt: null,
    reconfirmDueAt: null,
    graceEndsAt: null,
    archiveId: null,
  };

  const tx = db.transaction(["sources", "tempExtractions"], "readwrite");
  await tx.objectStore("sources").put(source);
  await tx.objectStore("tempExtractions").put(extraction);
  await tx.done;

  return { source, extraction };
}

/**
 * Automatically removes temporary extracted source text older than 24 hours
 * when the user has not explicitly retained or protected it.
 * Never deletes notes, decks, cards, or study history.
 */
export async function purgeExpiredTempExtractions(
  namespace: string,
  nowDate = new Date()
): Promise<number> {
  const db = await openUserDatabase(namespace);
  const nowIso = nowDate.toISOString();
  const all = await db.getAll("tempExtractions");
  let purged = 0;

  const tx = db.transaction("tempExtractions", "readwrite");
  for (const item of all) {
    if (item.retentionStatus === "ephemeral_24h" && item.expiresAt <= nowIso) {
      await tx.store.delete(item.id);
      purged += 1;
    }
  }
  await tx.done;
  return purged;
}

export interface ActiveExtractionWithSource {
  extraction: TemporaryExtraction;
  source: SourceReference | null;
}

export async function listActiveExtractions(
  namespace: string,
  nowDate = new Date()
): Promise<ActiveExtractionWithSource[]> {
  await purgeExpiredTempExtractions(namespace, nowDate);
  const db = await openUserDatabase(namespace);
  const [extractions, sources] = await Promise.all([
    db.getAll("tempExtractions"),
    db.getAll("sources"),
  ]);

  const sourceMap = new Map(sources.map((s) => [s.id, s]));
  return extractions
    .filter((e) => e.retentionStatus !== "archived")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((extraction) => ({
      extraction,
      source: sourceMap.get(extraction.sourceRefId) || null,
    }));
}

export async function getExtractionWithSource(
  namespace: string,
  extractionId: string,
  nowDate = new Date()
): Promise<ActiveExtractionWithSource | null> {
  await purgeExpiredTempExtractions(namespace, nowDate);
  const db = await openUserDatabase(namespace);
  const extraction = await db.get("tempExtractions", extractionId);
  if (!extraction || extraction.retentionStatus === "archived") return null;

  const updated: TemporaryExtraction = {
    ...extraction,
    lastAccessedAt: nowDate.toISOString(),
  };
  await db.put("tempExtractions", updated);
  const source = (await db.get("sources", extraction.sourceRefId)) || null;
  return { extraction: updated, source };
}

export async function setExtractionRetention(
  namespace: string,
  extractionId: string,
  retain: boolean,
  nowDate = new Date()
): Promise<TemporaryExtraction | null> {
  const db = await openUserDatabase(namespace);
  const existing = await db.get("tempExtractions", extractionId);
  if (!existing) return null;

  const nowIso = nowDate.toISOString();
  const updated: TemporaryExtraction = {
    ...existing,
    retentionStatus: retain ? "retained" : "ephemeral_24h",
    expiresAt: retain
      ? existing.expiresAt
      : new Date(nowDate.getTime() + TEMP_EXTRACTION_TTL_MS).toISOString(),
    lastAccessedAt: nowIso,
  };
  await db.put("tempExtractions", updated);
  return updated;
}

export async function discardTemporaryExtraction(
  namespace: string,
  extractionId: string
): Promise<void> {
  const db = await openUserDatabase(namespace);
  await db.delete("tempExtractions", extractionId);
}
