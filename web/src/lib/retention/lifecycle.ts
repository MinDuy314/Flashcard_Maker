import JSZip from "jszip";
import type {
  ArchivedExportRecord,
  SourceReference,
  TemporaryExtraction,
} from "@/types";
import { openUserDatabase } from "@/lib/storage/indexeddb";
import { purgeExpiredTempExtractions } from "@/lib/ingestion/tempStore";

export const DAYS_30_MS = 30 * 24 * 60 * 60 * 1000;
export const GRACE_7_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("WebCrypto SubtleCrypto is required for SHA-256 verification.");
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await subtle.digest("SHA-256", copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function verifyProtectedZipReadable(
  bytes: Uint8Array,
  expectedItemId: string
): Promise<boolean> {
  try {
    const zip = await JSZip.loadAsync(bytes);
    const manifestEntry = zip.file("manifest.json");
    const textEntry = zip.file("extracted_text.txt");
    if (!manifestEntry || !textEntry) return false;

    const manifestRaw = await manifestEntry.async("string");
    const manifest = JSON.parse(manifestRaw);
    if (manifest?.itemId !== expectedItemId) return false;

    await textEntry.async("string");
    return true;
  } catch {
    return false;
  }
}

export async function protectExtraction(
  namespace: string,
  extractionId: string,
  nowDate = new Date()
): Promise<TemporaryExtraction> {
  const db = await openUserDatabase(namespace);
  const existing = await db.get("tempExtractions", extractionId);
  if (!existing) throw new Error("Extraction not found.");
  if (existing.retentionStatus === "archived") {
    throw new Error("Archived items cannot be protected until re-imported.");
  }

  const nowIso = nowDate.toISOString();
  const reconfirmDueAt = new Date(nowDate.getTime() + DAYS_30_MS).toISOString();
  const graceEndsAt = new Date(
    nowDate.getTime() + DAYS_30_MS + GRACE_7_DAYS_MS
  ).toISOString();

  const updated: TemporaryExtraction = {
    ...existing,
    retentionStatus: "protected",
    protectedAt: existing.protectedAt || nowIso,
    lastConfirmedAt: nowIso,
    reconfirmDueAt,
    graceEndsAt,
    lastAccessedAt: nowIso,
  };
  await db.put("tempExtractions", updated);
  return updated;
}

export async function reconfirmProtectedExtraction(
  namespace: string,
  extractionId: string,
  nowDate = new Date()
): Promise<TemporaryExtraction> {
  return protectExtraction(namespace, extractionId, nowDate);
}

export interface LifecycleSweepReport {
  purged24hCount: number;
  cleaned30dInactiveCount: number;
  enteredGraceIds: string[];
  archivedIds: string[];
  archiveErrors: Array<{ itemId: string; error: string }>;
}

/**
 * Evaluates retention rules across tempExtractions:
 * 1. Purges expired 24h ephemeral items.
 * 2. Cleans non-protected temporary items inactive > 30 days.
 *    NEVER touches user-owned notes, summaries, decks, cards, or study history.
 * 3. Transitions overdue protected items into 7-day grace_period.
 * 4. Archives grace-expired protected items into verified ZIPs before clearing active text.
 */
export async function runStorageLifecycleSweep(
  namespace: string,
  userId: string,
  nowDate = new Date()
): Promise<LifecycleSweepReport> {
  const purged24hCount = await purgeExpiredTempExtractions(namespace, nowDate);

  const db = await openUserDatabase(namespace);
  const [items, sources] = await Promise.all([
    db.getAll("tempExtractions"),
    db.getAll("sources"),
  ]);
  const sourceMap = new Map<string, SourceReference>(
    sources.map((s) => [s.id, s])
  );

  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();

  let cleaned30dInactiveCount = 0;
  const enteredGraceIds: string[] = [];
  const archivedIds: string[] = [];
  const archiveErrors: Array<{ itemId: string; error: string }> = [];

  for (const item of items) {
    if (item.retentionStatus === "archived") continue;

    // 30-day inactivity cleanup ONLY for non-protected temporary extractions
    if (item.retentionStatus === "retained") {
      const lastUsedMs = new Date(item.lastAccessedAt || item.createdAt).getTime();
      if (nowMs - lastUsedMs > DAYS_30_MS) {
        await db.delete("tempExtractions", item.id);
        cleaned30dInactiveCount += 1;
      }
      continue;
    }

    // Protected / Grace Period evaluation
    if (
      item.retentionStatus === "protected" ||
      item.retentionStatus === "grace_period"
    ) {
      const reconfirmDueIso = item.reconfirmDueAt;
      const graceEndsIso = item.graceEndsAt;

      if (graceEndsIso && nowIso >= graceEndsIso) {
        // Archive -> Verify -> Preserve Archive -> Only then delete active text
        try {
          const source = sourceMap.get(item.sourceRefId) || null;
          const zip = new JSZip();
          zip.file(
            "manifest.json",
            JSON.stringify(
              {
                formatVersion: "1.0.0",
                kind: "protected_auto_archive",
                itemId: item.id,
                sourceRefId: item.sourceRefId,
                archivedAt: nowIso,
                originalTitle: source?.title || "Protected Source",
              },
              null,
              2
            )
          );
          zip.file("source.json", JSON.stringify(source, null, 2));
          zip.file("segments.json", JSON.stringify(item.segments, null, 2));
          zip.file("extracted_text.txt", item.extractedText);

          const zipBytes = await zip.generateAsync({
            type: "uint8array",
            compression: "DEFLATE",
          });
          const verified = await verifyProtectedZipReadable(zipBytes, item.id);
          if (!verified) {
            throw new Error("Archive readability verification failed.");
          }

          const checksumSha256 = await sha256Hex(zipBytes);
          const safeTitle = (source?.title || item.id)
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, "_")
            .slice(0, 48);
          const archiveId = makeId("arch");
          const archiveRecord: ArchivedExportRecord = {
            id: archiveId,
            userId,
            kind: "protected_auto_archive",
            title: source?.title || "Protected Source Archive",
            filename: `${safeTitle}_protected_archive.zip`,
            sizeBytes: zipBytes.byteLength,
            checksumSha256,
            itemIds: [item.id],
            verified: true,
            blob: new Blob([new Uint8Array(zipBytes)], {
              type: "application/zip",
            }),
            createdAt: nowIso,
          };

          const tx = db.transaction(["archives", "tempExtractions"], "readwrite");
          await tx.objectStore("archives").put(archiveRecord);
          await tx.objectStore("tempExtractions").put({
            ...item,
            extractedText: "",
            segments: [],
            retentionStatus: "archived",
            archiveId,
            lastAccessedAt: nowIso,
          });
          await tx.done;

          archivedIds.push(item.id);
        } catch (err) {
          // Do NOT delete active data if ZIP creation or verification fails!
          archiveErrors.push({
            itemId: item.id,
            error: err instanceof Error ? err.message : "Archiving failed",
          });
        }
      } else if (
        reconfirmDueIso &&
        nowIso >= reconfirmDueIso &&
        item.retentionStatus === "protected"
      ) {
        await db.put("tempExtractions", {
          ...item,
          retentionStatus: "grace_period",
        });
        enteredGraceIds.push(item.id);
      }
    }
  }

  return {
    purged24hCount,
    cleaned30dInactiveCount,
    enteredGraceIds,
    archivedIds,
    archiveErrors,
  };
}

export async function listArchivedExports(
  namespace: string
): Promise<ArchivedExportRecord[]> {
  const db = await openUserDatabase(namespace);
  const all = await db.getAll("archives");
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
