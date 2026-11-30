"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import type { SessionUser, SourceType } from "@/types";
import { resolveStorageNamespace } from "@/lib/storage/namespace";
import {
  discardTemporaryExtraction,
  listActiveExtractions,
  saveTemporaryExtraction,
  setExtractionRetention,
  type ActiveExtractionWithSource,
} from "@/lib/ingestion/tempStore";
import { createPage } from "@/lib/workspace/repository";
import {
  AlertCircle,
  BookmarkCheck,
  CheckCircle2,
  Clock,
  FileText,
  FileUp,
  Layers,
  RefreshCw,
  Sparkles,
  Trash2,
  Youtube,
} from "lucide-react";

interface IngestWorkbenchProps {
  user: SessionUser;
}

export function IngestWorkbench({ user }: IngestWorkbenchProps) {
  const router = useRouter();
  const { data: session } = useSession();
  const activeUser = session?.user?.id
    ? {
        id: session.user.id,
        email: session.user.email,
        name: session.user.name,
        role: session.user.role,
        isDemo: session.user.isDemo,
      }
    : user;

  const namespace = resolveStorageNamespace(activeUser);

  const [items, setItems] = useState<ActiveExtractionWithSource[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [youtubeLang, setYoutubeLang] = useState("");
  const [uploading, setUploading] = useState(false);
  const [fetchingYt, setFetchingYt] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const active = await listActiveExtractions(namespace);
    setItems(active);
    if (active.length > 0 && !selectedId) {
      setSelectedId(active[0].extraction.id);
    }
  }, [namespace, selectedId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setNotice(null);
    setUploading(true);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/ingest/document", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Document extraction failed.");
        return;
      }

      const saved = await saveTemporaryExtraction(namespace, activeUser.id, {
        sourceType: (data.sourceType || "txt") as SourceType,
        title: data.title || file.name,
        originalFilename: data.originalFilename || file.name,
        pageNumber: data.pageCount ?? null,
        mimeType: data.mimeType ?? file.type ?? null,
        fileSizeBytes: data.fileSizeBytes ?? file.size,
        extractedText: data.text || "",
        segments: Array.isArray(data.segments) ? data.segments : [],
        extractedAt: data.extractedAt,
      });

      await refresh();
      setSelectedId(saved.extraction.id);
      setNotice(
        `Extracted ${data.charCount || saved.extraction.extractedText.length} characters via ${data.extractor}. Original file was discarded; extracted text expires in 24 hours unless retained.`
      );
    } catch {
      setError("Failed to upload or extract document.");
    } finally {
      setUploading(false);
    }
  };

  const handleYouTubeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!youtubeUrl.trim()) return;
    setError(null);
    setNotice(null);
    setFetchingYt(true);

    try {
      const languages = youtubeLang
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await fetch("/api/ingest/youtube", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: youtubeUrl.trim(),
          ...(languages.length > 0 ? { languages } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const extra =
          Array.isArray(data.availableLanguages) && data.availableLanguages.length > 0
            ? ` Available caption languages: ${data.availableLanguages.join(", ")}.`
            : "";
        setError((data.error || "YouTube transcript extraction failed.") + extra);
        return;
      }

      const saved = await saveTemporaryExtraction(namespace, activeUser.id, {
        sourceType: "youtube",
        title: data.title || `YouTube (${data.videoId})`,
        sourceUrl: data.sourceUrl,
        youtubeTimestampSec: data.segments?.[0]?.startSec ?? 0,
        extractedText: data.text || "",
        segments: Array.isArray(data.segments) ? data.segments : [],
        extractedAt: data.extractedAt,
      });

      await refresh();
      setSelectedId(saved.extraction.id);
      setYoutubeUrl("");
      setNotice(
        `Extracted ${data.segments?.length || 0} timestamped caption segment(s) (${data.language}${data.isGenerated ? ", auto-generated" : ""}). Choose your next step below.`
      );
    } catch {
      setError("Unable to retrieve YouTube transcript.");
    } finally {
      setFetchingYt(false);
    }
  };

  const selected = items.find((i) => i.extraction.id === selectedId) || items[0] || null;

  const handleSaveAsNote = async (item: ActiveExtractionWithSource) => {
    const title = item.source?.title || "Imported Notes";
    await createPage(namespace, activeUser.id, {
      title,
      contentMarkdown: item.extraction.extractedText,
      sourceRefId: item.source?.id ?? null,
      tags: item.source ? [item.source.sourceType] : [],
    });
    setNotice(`Saved "${title}" as a permanent note in your Workspace.`);
  };

  const handleToggleRetain = async (item: ActiveExtractionWithSource) => {
    const nextRetain = item.extraction.retentionStatus === "ephemeral_24h";
    await setExtractionRetention(namespace, item.extraction.id, nextRetain);
    await refresh();
    setNotice(
      nextRetain
        ? "Source text marked as explicitly retained (exempt from 24h auto-purge)."
        : "Source text reverted to 24-hour temporary retention."
    );
  };

  const handleDiscard = async (extractionId: string) => {
    await discardTemporaryExtraction(namespace, extractionId);
    setSelectedId(null);
    await refresh();
    setNotice("Extracted source text discarded from local storage.");
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 flex flex-col gap-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Knowledge Ingestion</h1>
          <p className="text-xs text-slate-500 mt-1">
            Upload documents (MarkItDown + PyMuPDF) or extract YouTube transcripts locally.
            Original uploads are discarded after extraction; extracted text auto-expires after 24
            hours unless retained.
          </p>
        </div>
        <Link
          href="/workspace"
          className="text-xs font-medium text-indigo-600 hover:text-indigo-800 shrink-0"
        >
          Go to Workspace →
        </Link>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      {/* Ingestion Inputs Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Document Upload Card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <FileUp className="w-4 h-4 text-indigo-600" />
            <h2 className="text-sm font-semibold text-slate-900">Upload Document</h2>
          </div>
          <p className="text-xs text-slate-500">
            Supported: <code>.pdf</code>, <code>.docx</code>, <code>.doc</code>,{" "}
            <code>.pptx</code>, <code>.ppt</code>, <code>.txt</code>, <code>.md</code> (max 25 MB).
          </p>
          <label className="mt-1 border-2 border-dashed border-slate-200 hover:border-indigo-400 rounded-xl p-6 text-center cursor-pointer transition-colors bg-slate-50/50">
            <input
              type="file"
              accept=".pdf,.docx,.doc,.pptx,.ppt,.txt,.md"
              disabled={uploading}
              onChange={(e) => void handleFileUpload(e.target.files?.[0])}
              className="hidden"
            />
            {uploading ? (
              <span className="text-xs font-medium text-indigo-600 flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin" />
                Extracting text with MarkItDown...
              </span>
            ) : (
              <span className="text-xs text-slate-600 font-medium">
                Click to select a document to extract
              </span>
            )}
          </label>
        </div>

        {/* YouTube Transcript Card */}
        <form
          onSubmit={handleYouTubeSubmit}
          className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col gap-3"
        >
          <div className="flex items-center gap-2">
            <Youtube className="w-4 h-4 text-red-600" />
            <h2 className="text-sm font-semibold text-slate-900">YouTube Captions / Transcript</h2>
          </div>
          <p className="text-xs text-slate-500">
            Retrieves available captions with timestamps without downloading the video. Transcript
            processing &amp; AI generation remain 100% local.
          </p>
          <input
            type="url"
            required
            value={youtubeUrl}
            onChange={(e) => setYoutubeUrl(e.target.value)}
            placeholder="https://www.youtube.com/watch?v=..."
            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={youtubeLang}
              onChange={(e) => setYoutubeLang(e.target.value)}
              placeholder="Optional language code (e.g. en, vi)"
              className="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-200"
            />
            <button
              type="submit"
              disabled={fetchingYt || !youtubeUrl.trim()}
              className="px-4 py-2 rounded-xl text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {fetchingYt ? "Fetching..." : "Extract Transcript"}
            </button>
          </div>
        </form>
      </div>

      {/* Extracted Preview & Explicit User Decision Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Sidebar: Recent Temporary Extractions */}
        <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Extracted Queue ({items.length})
          </h3>
          {items.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              No active extracted sources. Upload a file or paste a YouTube URL above.
            </p>
          ) : (
            items.map((item) => (
              <button
                key={item.extraction.id}
                type="button"
                onClick={() => setSelectedId(item.extraction.id)}
                className={`p-3 rounded-xl border text-left transition-colors flex flex-col gap-1 ${
                  selected?.extraction.id === item.extraction.id
                    ? "border-indigo-400 bg-indigo-50/50"
                    : "border-slate-200 hover:bg-slate-50"
                }`}
              >
                <span className="text-xs font-semibold text-slate-900 truncate">
                  {item.source?.title || "Extracted Content"}
                </span>
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span className="uppercase">{item.source?.sourceType || "text"}</span>
                  <span>
                    {item.extraction.retentionStatus === "ephemeral_24h"
                      ? "Expires in ≤24h"
                      : item.extraction.retentionStatus}
                  </span>
                </div>
              </button>
            ))
          )}
        </div>

        {/* Preview & Explicit Next Actions */}
        <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 p-6 shadow-sm flex flex-col gap-4">
          {!selected ? (
            <div className="py-16 text-center text-slate-400 text-xs">
              Select or extract a source to preview content and choose your next action.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    {selected.source?.title}
                  </h2>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 mt-1">
                    {selected.source?.originalFilename && (
                      <span>File: {selected.source.originalFilename}</span>
                    )}
                    {selected.source?.sourceUrl && (
                      <a
                        href={selected.source.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-indigo-600 underline"
                      >
                        {selected.source.sourceUrl}
                      </a>
                    )}
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {selected.extraction.retentionStatus === "ephemeral_24h"
                        ? `Auto-deletes: ${new Date(selected.extraction.expiresAt).toLocaleString()}`
                        : `Status: ${selected.extraction.retentionStatus}`}
                    </span>
                  </div>
                </div>
              </div>

              {/* Explicit Action Bar */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    router.push(
                      `/generate?extractionId=${encodeURIComponent(selected.extraction.id)}`
                    )
                  }
                  className="px-3 py-2 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Generate Flashcards
                </button>

                <button
                  type="button"
                  onClick={() =>
                    router.push(
                      `/generate?extractionId=${encodeURIComponent(
                        selected.extraction.id
                      )}&action=summary`
                    )
                  }
                  className="px-3 py-2 rounded-xl text-xs font-medium border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 flex items-center gap-1.5"
                >
                  <Layers className="w-3.5 h-3.5" />
                  Create Summary
                </button>

                <button
                  type="button"
                  onClick={() => void handleSaveAsNote(selected)}
                  className="px-3 py-2 rounded-xl text-xs font-medium border border-slate-200 text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Save Notes to Workspace
                </button>

                <button
                  type="button"
                  onClick={() => void handleToggleRetain(selected)}
                  className="px-3 py-2 rounded-xl text-xs font-medium border border-slate-200 text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
                >
                  <BookmarkCheck className="w-3.5 h-3.5" />
                  {selected.extraction.retentionStatus === "ephemeral_24h"
                    ? "Retain Source Text"
                    : "Revert to 24h TTL"}
                </button>

                <button
                  type="button"
                  onClick={() => void handleDiscard(selected.extraction.id)}
                  className="px-3 py-2 rounded-xl text-xs font-medium border border-red-200 text-red-600 hover:bg-red-50 flex items-center gap-1.5 ml-auto"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Discard
                </button>
              </div>

              {/* Segments / Extracted Preview */}
              <div className="max-h-[420px] overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/50 p-4 flex flex-col gap-3">
                {selected.extraction.segments.length > 0 ? (
                  selected.extraction.segments.map((seg, i) => (
                    <div key={i} className="text-xs text-slate-700 leading-relaxed">
                      {(seg.label || seg.sectionHeading || seg.pageNumber) && (
                        <span className="inline-block font-mono text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded mr-2">
                          {seg.label ||
                            (seg.pageNumber
                              ? `Page ${seg.pageNumber}`
                              : seg.sectionHeading)}
                        </span>
                      )}
                      <span className="whitespace-pre-wrap">{seg.text}</span>
                    </div>
                  ))
                ) : (
                  <pre className="text-xs text-slate-700 whitespace-pre-wrap font-mono">
                    {selected.extraction.extractedText}
                  </pre>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
