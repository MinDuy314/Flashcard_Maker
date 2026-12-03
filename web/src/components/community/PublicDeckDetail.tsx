"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import type { PublicDeckDTO } from "@/types";
import type { CommunityCommentDTO } from "@/lib/community/repository";
import { resolveStorageNamespace } from "@/lib/storage/namespace";
import { createDeckWithCards } from "@/lib/workspace/repository";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  Flag,
  MessageSquare,
  Trash2,
} from "lucide-react";

export function PublicDeckDetail({ slug }: { slug: string }) {
  const router = useRouter();
  const { data: session } = useSession();

  const [deck, setDeck] = useState<PublicDeckDTO | null>(null);
  const [comments, setComments] = useState<CommunityCommentDTO[]>([]);
  const [commentBody, setCommentBody] = useState("");
  const [reportReason, setReportReason] = useState("");
  const [showReport, setShowReport] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [deckRes, commRes] = await Promise.all([
        fetch(`/api/community/decks/${encodeURIComponent(slug)}`),
        fetch(`/api/community/decks/${encodeURIComponent(slug)}/comments`),
      ]);
      if (!deckRes.ok) {
        setDeck(null);
        return;
      }
      const d = await deckRes.json();
      setDeck(d.deck);
      if (commRes.ok) {
        const c = await commRes.json();
        setComments(c.comments || []);
      }
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCopy = async () => {
    if (!deck) return;
    if (!session?.user?.id) {
      router.push(`/login?callbackUrl=${encodeURIComponent(`/community/${slug}`)}`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/community/decks/${encodeURIComponent(slug)}/copy`,
        { method: "POST" }
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to copy deck.");
        return;
      }
      const ns = resolveStorageNamespace({
        id: session.user.id,
        role: session.user.role,
        isDemo: session.user.isDemo,
      });
      await createDeckWithCards(ns, session.user.id, {
        title: `${data.deck.title} (Copy)`,
        description: data.deck.description,
        tags: data.deck.tags,
        originDeckId: data.attribution.originDeckId,
        originAuthorName: data.attribution.originAuthorName,
        cards: data.deck.cards,
      });
      setNotice("Deck copied to your personal Workspace!");
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const handleComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentBody.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/community/decks/${encodeURIComponent(slug)}/comments`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ body: commentBody }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to post comment.");
        return;
      }
      setCommentBody("");
      setComments((prev) => [data.comment, ...prev]);
    } finally {
      setBusy(false);
    }
  };

  const handleReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportReason.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/community/decks/${encodeURIComponent(slug)}/report`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: reportReason }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to submit report.");
        return;
      }
      setShowReport(false);
      setReportReason("");
      setNotice(data.message);
      if (data.hiddenByModeration) {
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUnpublish = async () => {
    if (!window.confirm("Unpublish this deck from the public library?")) return;
    const res = await fetch(`/api/community/decks/${encodeURIComponent(slug)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      router.push("/community");
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Unable to unpublish.");
    }
  };

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12 text-sm text-slate-500">
        Loading shared deck...
      </div>
    );
  }

  if (!deck) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12 text-center">
        <p className="text-sm text-slate-600">
          This public deck was not found or is hidden pending moderation review.
        </p>
        <Link href="/community" className="text-xs text-indigo-600 underline mt-2 inline-block">
          Back to Community Library
        </Link>
      </div>
    );
  }

  const isAuthor = session?.user?.id === deck.authorUserId;

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 flex flex-col gap-6">
      <Link
        href="/community"
        className="text-xs text-slate-500 hover:text-slate-900 flex items-center gap-1"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Back to Community Library
      </Link>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{deck.title}</h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
              <span>
                Published by <strong>{deck.authorName}</strong> • {deck.cardCount} cards •{" "}
                {deck.copyCount} copies
              </span>
              {deck.authorUserId.startsWith("demo-community-") && (
                <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-medium">
                  Sample Community Author
                </span>
              )}
            </div>
            {deck.originAuthorName && (
              <p className="text-[11px] text-indigo-600 mt-1">
                Adapted from {deck.originAuthorName}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCopy()}
              className="px-3.5 py-2 rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 font-medium flex items-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5" /> Copy to Workspace
            </button>
            {session?.user && (
              <button
                type="button"
                onClick={() => setShowReport((v) => !v)}
                className="px-3 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center gap-1"
              >
                <Flag className="w-3.5 h-3.5" /> Report
              </button>
            )}
            {isAuthor && (
              <button
                type="button"
                onClick={() => void handleUnpublish()}
                className="px-3 py-2 rounded-xl border border-red-200 text-red-600 hover:bg-red-50 flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Unpublish
              </button>
            )}
          </div>
        </div>

        {deck.description && <p className="text-xs text-slate-600">{deck.description}</p>}

        {showReport && (
          <form
            onSubmit={handleReport}
            className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center gap-2 text-xs"
          >
            <input
              type="text"
              required
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder="Reason for reporting (spam, harmful content, etc.)"
              className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-3 py-1.5 rounded-lg bg-amber-800 text-white font-medium"
            >
              Submit Report
            </button>
          </form>
        )}

        {/* Cards Preview (sanitized public content) */}
        <div className="flex flex-col gap-2 pt-2 border-t border-slate-100">
          {deck.cards.map((c, idx) => (
            <div
              key={idx}
              className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/40 text-xs flex flex-col gap-1"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-semibold text-slate-900">
                  {idx + 1}. {c.front}
                </span>
                <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-600 shrink-0">
                  {c.cardType}
                </span>
              </div>
              {c.cardType === "mcq" && Array.isArray(c.choices) && c.choices.length > 0 && (
                <ul className="pl-4 list-disc text-slate-500 my-1 space-y-0.5">
                  {c.choices.map((choice, cIdx) => (
                    <li
                      key={cIdx}
                      className={
                        cIdx === c.correctChoiceIndex ? "font-medium text-emerald-700" : ""
                      }
                    >
                      {choice}
                    </li>
                  ))}
                </ul>
              )}
              <span className="text-slate-600">{c.back}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Comments */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm flex flex-col gap-4">
        <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
          <MessageSquare className="w-4 h-4 text-indigo-600" />
          Community Feedback ({comments.length})
        </h2>

        {session?.user && !session.user.isDemo && (
          <form onSubmit={handleComment} className="flex gap-2">
            <input
              type="text"
              value={commentBody}
              onChange={(e) => setCommentBody(e.target.value)}
              placeholder="Share constructive feedback on this deck..."
              className="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-200"
            />
            <button
              type="submit"
              disabled={busy || !commentBody.trim()}
              className="px-4 py-2 rounded-xl text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Post
            </button>
          </form>
        )}

        {comments.length === 0 ? (
          <p className="text-xs text-slate-400">No comments yet.</p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {comments.map((cm) => (
              <div
                key={cm.id}
                className="p-3 rounded-xl bg-slate-50 border border-slate-100 text-xs"
              >
                <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                  <strong className="text-slate-800">{cm.authorName}</strong>
                  <span>{new Date(cm.createdAt).toLocaleDateString()}</span>
                </div>
                <p className="text-slate-700">{cm.body}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
