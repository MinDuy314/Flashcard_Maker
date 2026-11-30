export const ALLOWED_INGEST_EXTENSIONS = [
  ".pdf",
  ".docx",
  ".doc",
  ".pptx",
  ".ppt",
  ".txt",
  ".md",
] as const;

export const MAX_INGEST_FILE_BYTES = 25 * 1024 * 1024; // 25 MB

export function sanitizeFilename(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() || "upload";
  return base.replace(/[\x00-\x1f\x7f]/g, "").trim() || "upload";
}

export function getFileExtension(fileName: string): string {
  const idx = fileName.lastIndexOf(".");
  return idx >= 0 ? fileName.slice(idx).toLowerCase() : "";
}

export function validateUploadedFileBytes(
  fileName: string,
  bytes: Uint8Array
): { ok: true; safeName: string; ext: string } | { ok: false; error: string } {
  const safeName = sanitizeFilename(fileName);
  const ext = getFileExtension(safeName);

  if (
    !ALLOWED_INGEST_EXTENSIONS.includes(
      ext as (typeof ALLOWED_INGEST_EXTENSIONS)[number]
    )
  ) {
    return {
      ok: false,
      error: `Unsupported file format '${ext || "(none)"}'. Supported: ${ALLOWED_INGEST_EXTENSIONS.join(", ")}`,
    };
  }

  if (bytes.byteLength === 0) {
    return { ok: false, error: "Uploaded file is empty." };
  }

  if (bytes.byteLength > MAX_INGEST_FILE_BYTES) {
    return {
      ok: false,
      error: "File exceeds the 25 MB upload limit.",
    };
  }

  // Magic-byte verification for PDF and OOXML (.docx/.pptx)
  if (ext === ".pdf") {
    const header = Buffer.from(bytes.subarray(0, 5)).toString("ascii");
    if (header !== "%PDF-") {
      return {
        ok: false,
        error: "Invalid PDF signature. The file does not appear to be a valid PDF.",
      };
    }
  }

  if (ext === ".docx" || ext === ".pptx") {
    if (
      bytes.byteLength < 4 ||
      bytes[0] !== 0x50 ||
      bytes[1] !== 0x4b
    ) {
      return {
        ok: false,
        error: `Invalid ${ext.toUpperCase()} archive signature.`,
      };
    }
  }

  return { ok: true, safeName, ext };
}

export function extractYouTubeVideoId(url: string): string | null {
  if (typeof url !== "string") return null;
  const raw = url.trim();
  const patterns = [
    /^https?:\/\/(?:www\.|m\.)?youtube\.com\/watch\?(?:[^#]*&)?v=([A-Za-z0-9_-]{11})(?:[&#]|$)/,
    /^https?:\/\/youtu\.be\/([A-Za-z0-9_-]{11})(?:[?#]|$)/,
    /^https?:\/\/(?:www\.)?youtube\.com\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})(?:[?#]|$)/,
  ];
  for (const pat of patterns) {
    const m = raw.match(pat);
    if (m) return m[1];
  }
  return null;
}
