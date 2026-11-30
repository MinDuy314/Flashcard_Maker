import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { extractYouTubeVideoId } from "@/lib/ingestion/validation";
import { requireSameOrigin } from "@/lib/security/csrf";

export const maxDuration = 60;

const youtubeSchema = z.object({
  url: z.string().trim().min(1, "YouTube URL is required."),
  languages: z.array(z.string().trim().min(1)).optional(),
});

export async function POST(req: Request) {
  const csrfError = requireSameOrigin(req);
  if (csrfError) return csrfError;

  const auth = await requireAuthenticatedUser();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = youtubeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid YouTube request." },
        { status: 400 }
      );
    }

    const videoId = extractYouTubeVideoId(parsed.data.url);
    if (!videoId) {
      return NextResponse.json(
        {
          error:
            "Invalid YouTube URL. Supported formats: youtube.com/watch?v=..., youtu.be/..., youtube.com/shorts/...",
          code: "INVALID_YOUTUBE_URL",
        },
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

      const res = await fetch(`${backendUrl}/api/ingest/youtube`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          url: parsed.data.url,
          ...(parsed.data.languages ? { languages: parsed.data.languages } : {}),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return NextResponse.json(
          {
            error: data.error || "Unable to fetch YouTube transcript.",
            code: data.code || "TRANSCRIPT_EXTRACTION_FAILED",
            availableLanguages: data.availableLanguages,
          },
          { status: res.status >= 400 && res.status < 600 ? res.status : 502 }
        );
      }

      return NextResponse.json({
        ...data,
        extractedAt: new Date().toISOString(),
      });
    } catch {
      return NextResponse.json(
        {
          error:
            "Local Python ingestion service is offline. Start `python api_server.py` (or `python start.py`) to extract YouTube captions.",
          code: "BACKEND_OFFLINE",
        },
        { status: 503 }
      );
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "YouTube ingestion failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
