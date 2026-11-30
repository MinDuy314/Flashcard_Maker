import JSZip from "jszip";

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

function startsWithBytes(bytes: Uint8Array, prefix: number[]): boolean {
  if (bytes.byteLength < prefix.length) return false;
  return prefix.every((b, idx) => bytes[idx] === b);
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
    if (!startsWithBytes(bytes, [0x50, 0x4b])) {
      return {
        ok: false,
        error: `Invalid ${ext.toUpperCase()} archive signature.`,
      };
    }
  }

  if (ext === ".doc" || ext === ".ppt") {
    const isOle2 = startsWithBytes(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const isRtf = ext === ".doc" && startsWithBytes(bytes, [0x7b, 0x5c, 0x72, 0x74, 0x66]);
    if (!isOle2 && !isRtf) {
      return {
        ok: false,
        error: `Invalid legacy ${ext.toUpperCase()} binary signature.`,
      };
    }
  }

  if (ext === ".txt" || ext === ".md") {
    // Reject binary executables/archives disguised as .txt or .md
    const sample = bytes.subarray(0, Math.min(bytes.byteLength, 8192));
    if (sample.includes(0x00)) {
      return {
        ok: false,
        error: `Binary content detected inside ${ext} file.`,
      };
    }
    if (
      startsWithBytes(bytes, [0x7f, 0x45, 0x4c, 0x46]) || // ELF
      startsWithBytes(bytes, [0x4d, 0x5a]) || // PE/EXE
      startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46]) || // PDF
      startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) // ZIP
    ) {
      return {
        ok: false,
        error: `Binary signature disguised as ${ext} text file is not allowed.`,
      };
    }
  }

  return { ok: true, safeName, ext };
}

/**
 * Full content-based validation including OOXML internal structure inspection
 * for .docx and .pptx files.
 */
export async function validateUploadedFileContent(
  fileName: string,
  bytes: Uint8Array
): Promise<{ ok: true; safeName: string; ext: string } | { ok: false; error: string }> {
  const base = validateUploadedFileBytes(fileName, bytes);
  if (!base.ok) return base;

  if (base.ext === ".docx" || base.ext === ".pptx") {
    try {
      const zip = await JSZip.loadAsync(bytes);
      const hasContentTypes = Boolean(zip.file("[Content_Types].xml"));
      const hasExpectedRoot =
        base.ext === ".docx"
          ? Boolean(zip.file("word/document.xml"))
          : Boolean(zip.file("ppt/presentation.xml"));
      if (!hasContentTypes || !hasExpectedRoot) {
        return {
          ok: false,
          error: `File does not contain valid ${base.ext.toUpperCase()} internal document structure.`,
        };
      }
    } catch {
      return {
        ok: false,
        error: `Malformed or unreadable ${base.ext.toUpperCase()} archive.`,
      };
    }
  }

  return base;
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
