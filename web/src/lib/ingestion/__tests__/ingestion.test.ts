import { afterEach, describe, expect, it } from "vitest";
import {
  closeAllUserDatabases,
  resetUserDatabase,
} from "@/lib/storage/indexeddb";
import { resolveStorageNamespace } from "@/lib/storage/namespace";
import {
  discardTemporaryExtraction,
  listActiveExtractions,
  purgeExpiredTempExtractions,
  saveTemporaryExtraction,
  setExtractionRetention,
  TEMP_EXTRACTION_TTL_MS,
} from "@/lib/ingestion/tempStore";
import {
  extractYouTubeVideoId,
  sanitizeFilename,
  validateUploadedFileBytes,
} from "@/lib/ingestion/validation";

describe("Knowledge Ingestion Validation & 24h Temp Lifecycle", () => {
  const ns = resolveStorageNamespace({
    id: "ingest-test-user",
    role: "user",
    isDemo: false,
  });

  afterEach(async () => {
    await closeAllUserDatabases();
    await resetUserDatabase(ns);
  });

  it("validates file extensions, magic bytes, sizes, and YouTube URLs", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");

    const badExt = validateUploadedFileBytes("script.exe", new Uint8Array([1, 2, 3]));
    expect(badExt.ok).toBe(false);

    const fakePdf = validateUploadedFileBytes("fake.pdf", new Uint8Array([0x00, 0x01]));
    expect(fakePdf.ok).toBe(false);

    const validPdf = validateUploadedFileBytes(
      "lecture.pdf",
      new TextEncoder().encode("%PDF-1.7 sample")
    );
    expect(validPdf.ok).toBe(true);

    const validDocx = validateUploadedFileBytes(
      "notes.docx",
      new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00])
    );
    expect(validDocx.ok).toBe(true);

    expect(extractYouTubeVideoId("https://www.youtube.com/watch?v=abc123XYZ00")).toBe(
      "abc123XYZ00"
    );
    expect(extractYouTubeVideoId("https://evil.com/watch?v=abc123XYZ00")).toBeNull();
  });

  it("purges ephemeral extracted text after 24 hours unless explicitly retained", async () => {
    const t0 = new Date("2026-11-30T10:00:00.000Z");
    const savedEphemeral = await saveTemporaryExtraction(
      ns,
      "ingest-test-user",
      {
        sourceType: "pdf",
        title: "Ephemeral Doc",
        extractedText: "Temporary source content",
        segments: [{ pageNumber: 1, text: "Temporary source content" }],
      },
      t0
    );

    const savedRetained = await saveTemporaryExtraction(
      ns,
      "ingest-test-user",
      {
        sourceType: "youtube",
        title: "Retained Lecture",
        sourceUrl: "https://www.youtube.com/watch?v=abc123XYZ00",
        extractedText: "[00:05] Retained transcript",
        segments: [{ startSec: 5, label: "[00:05]", text: "Retained transcript" }],
      },
      t0
    );
    await setExtractionRetention(ns, savedRetained.extraction.id, true, t0);

    // 25 hours later: ephemeral is purged, retained survives
    const t25h = new Date(t0.getTime() + TEMP_EXTRACTION_TTL_MS + 60 * 60 * 1000);
    const purgedCount = await purgeExpiredTempExtractions(ns, t25h);
    expect(purgedCount).toBe(1);

    const active = await listActiveExtractions(ns, t25h);
    expect(active.length).toBe(1);
    expect(active[0].extraction.id).toBe(savedRetained.extraction.id);

    // Explicit discard removes retained extraction immediately
    await discardTemporaryExtraction(ns, savedRetained.extraction.id);
    const afterDiscard = await listActiveExtractions(ns, t25h);
    expect(afterDiscard.length).toBe(0);
    expect(savedEphemeral.extraction.retentionStatus).toBe("ephemeral_24h");
  });
});
