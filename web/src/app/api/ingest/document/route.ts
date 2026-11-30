import { NextResponse } from "next/server";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { validateUploadedFileContent } from "@/lib/ingestion/validation";
import { requireSameOrigin } from "@/lib/security/csrf";

export const maxDuration = 60;

export async function POST(req: Request) {
  const csrfError = requireSameOrigin(req);
  if (csrfError) return csrfError;

  const auth = await requireAuthenticatedUser();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const formData = await req.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Please attach a document file to upload." },
        { status: 400 }
      );
    }

    const arrayBuf = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuf);
    const validation = await validateUploadedFileContent(file.name, bytes);

    if (!validation.ok) {
      return NextResponse.json(
        { error: "error" in validation ? validation.error : "Invalid upload." },
        { status: 400 }
      );
    }

    const backendUrl = (
      process.env.BACKEND_URL || "http://127.0.0.1:8000"
    ).replace(/\/+$/, "");
    const backendSecret = process.env.BACKEND_API_SECRET || "";
    const timeoutMs = Number(process.env.BACKEND_TIMEOUT_MS || 55000);

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (backendSecret) {
        headers["Authorization"] = `Bearer ${backendSecret}`;
      }

      const contentBase64 = Buffer.from(bytes).toString("base64");
      const res = await fetch(`${backendUrl}/api/ingest/file`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          filename: validation.safeName,
          contentBase64,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return NextResponse.json(
          { error: data.error || `Document extraction failed (HTTP ${res.status}).` },
          { status: res.status >= 400 && res.status < 600 ? res.status : 502 }
        );
      }

      return NextResponse.json({
        ...data,
        mimeType: file.type || null,
        extractedAt: new Date().toISOString(),
      });
    } catch {
      // If Python backend is offline, allow safe UTF-8 extraction for plain .txt / .md only
      if (validation.ext === ".txt" || validation.ext === ".md") {
        const text = Buffer.from(bytes).toString("utf-8");
        const title = validation.safeName.replace(/\.[^.]+$/, "");
        return NextResponse.json({
          title,
          originalFilename: validation.safeName,
          sourceType: validation.ext.slice(1),
          extractor: "nextjs_utf8_fallback",
          text,
          segments: [{ text }],
          pageCount: null,
          charCount: text.length,
          fileSizeBytes: bytes.byteLength,
          mimeType: file.type || "text/plain",
          extractedAt: new Date().toISOString(),
        });
      }

      return NextResponse.json(
        {
          error:
            "Local Python ingestion service (MarkItDown / PyMuPDF) is offline. Start `python api_server.py` (or `python start.py`) to process PDF, DOCX, and PPTX files.",
        },
        { status: 503 }
      );
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Upload failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
