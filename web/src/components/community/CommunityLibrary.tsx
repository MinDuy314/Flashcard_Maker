"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import type { FlashcardDeck, PublicDeckDTO } from "@/types";
import { resolveStorageNamespace } from "@/lib/storage/namespace";
import {
  createDeckWithCards,
  listCardsForDeck,
  listDecks,
} from "@/lib/workspace/repository";
import { sanitizeDeckForPublishing } from "@/lib/community/sanitize";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  Search,
  Share2,
  ShieldCheck,
  Upload,
} from "lucide-react";

export function CommunityLibrary() {
  const router = useRouter();
  const { data: session } = useSession();

  const [decks, setDecks] = useState<PublicDeckDTO[]>([]);
  const [localDecks, setLocalDecks] = useState<FlashcardDeck[]>([]);
  const [selectedLocalDeckId, setSelectedLocalDeckId] = useState("");
  const [showPublish, setShowPublish] = useState(false);

  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadDecks = useCallback(async (q = "") => {
    setLoading(true);
    try {
      const url = q.trim()
        ? `/api/community/decks?q=${encodeURIComponent(q.trim())}`
        : "/api/community/decks";
      const res = await fetch(url);
      const data = await res.json();
      setDecks(Array.isArray(data.decks) ? data.decks : []);
    } catch {
      setError("Failed to load community library.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDecks();
  }, [loadDecks]);

  useEffect(() => {
    if (!session?.user?.id || session.user.isDemo) {
      setLocalDecks([]);
      return;
    }
    const ns = resolveStorageNamespace({
      id: session.user.id,
      role: session.user.role,
      isDemo: session.user.isDemo,
    });
    void listDecks(ns).then((d) => {
      setLocalDecks(d);
      if (d.length > 0) setSelectedLocalDeckId(d[0].id);
    });
  }, [session]);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session?.user?.id || !selectedLocalDeckId) return;
    setBusy(true);
    setError(null);
    setNotice(null);

    try {
      const ns = resolveStorageNamespace({
        id: session.user.id,
        role: session.user.role,
        isDemo: session.user.isDemo,
      });
      const deck = localDecks.find((d) => d.id === selectedLocalDeckId);
      if (!deck) throw new Error("Selected deck not found.");
      const cards = await listCardsForDeck(ns, deck.id);
      if (cards.length === 0) {
        setError("Cannot publish an empty deck. Add at least 1 card first.");
        return;
      }

      // Strip all private fields client-side BEFORE network call (and server also sanitizes)
      const sanitized = sanitizeDeckForPublishing(deck, cards);

      const res = await fetch("/api/community/decks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sanitized),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to publish deck.");
        return;
      }

      setShowPublish(false);
      setNotice(
        `Published "${data.deck.title}" to Community Library (private notes, source files, and review history were excluded).`
      );
      await loadDecks(query);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Publish failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleCopyToWorkspace = async (pubDeck: PublicDeckDTO) => {
    if (!session?.user?.id) {
      router.push(`/login?callbackUrl=${encodeURIComponent("/community")}`);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);

    try {
      const res = await fetch(
        `/api/community/decks/${encodeURIComponent(pubDeck.slug)}/copy`,
        { method: "POST" }
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to copy deck.");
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
        cards: data.deck.cards.map((c: PublicDeckDTO["cards"][number]) => ({
          front: c.front,
          back: c.back,
          cardType: c.cardType,
          clozeText: c.clozeText ?? null,
          choices: c.choices ?? null,
          correctChoiceIndex: c.correctChoiceIndex ?? null,
          difficulty: c.difficulty,
          language: c.language,
        })),
      });

      setNotice(
        `Copied "${data.deck.title}" into your independent local Workspace with attribution to ${data.attribution.originAuthorName}.`
      );
      await loadDecks(query);
    } catch {
      setError("Failed to copy deck into local workspace.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 py-8 flex flex-col gap-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Globe className="w-6 h-6 text-indigo-600" />
            Community Deck Library
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Decks are private by default. Published decks exclude private notes, source text,
            citations, and study history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadDecks(query);
            }}
            className="relative"
          >
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search public decks..."
              className="pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-white w-56"
            />
          </form>

          {session?.user && !session.user.isDemo && (
            <button
              type="button"
              onClick={() => setShowPublish((v) => !v)}
              className="px-3.5 py-2 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              Publish a Deck
            </button>
          )}
        </div>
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

      {showPublish && (
        <form
          onSubmit={handlePublish}
          className="bg-white rounded-2xl border border-indigo-200 p-5 shadow-sm flex flex-col gap-3"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            Publish Deck to Public Library (Privacy-Sanitized)
          </div>
          <p className="text-xs text-slate-600">
            Only the deck title, description, tags, and card questions/answers are shared. Your
            private notes, uploaded documents, source citations, email, and review history are
            stripped before publishing.
          </p>
          {localDecks.length === 0 ? (
            <p className="text-xs text-slate-400">
              No local decks available in your Workspace yet.
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={selectedLocalDeckId}
                onChange={(e) => setSelectedLocalDeckId(e.target.value)}
                className="flex-1 min-w-[220px] px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              >
                {localDecks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {busy ? "Publishing..." : "Confirm & Publish"}
              </button>
            </div>
          )}
        </form>
      )}

      {/* Deck Grid */}
      {loading ? (
        <div className="text-sm text-slate-500 py-8">Loading public decks...</div>
      ) : decks.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-400">
          No public decks published yet. Sign in and publish a deck to share with the community.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {decks.map((deck) => (
            <div
              key={deck.id}
              className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <Link
                    href={`/community/${encodeURIComponent(deck.slug)}`}
                    className="text-base font-bold text-slate-900 hover:text-indigo-700 line-clamp-2"
                  >
                    {deck.title}
                  </Link>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 shrink-0">
                    {deck.cardCount} cards
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                  {deck.description || "Shared flashcard deck"}
                </p>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400 mt-2">
                  <span>
                    By <strong className="text-slate-600">{deck.authorName}</strong> •{" "}
                    {deck.copyCount} copies
                  </span>
                  {deck.authorUserId.startsWith("demo-community-") && (
                    <span className="px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-medium">
                      Sample
                    </span>
                  )}
                </div>
                {deck.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-2">
                    {deck.tags.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => {
                          setQuery(t);
                          void loadDecks(t);
                        }}
                        className="px-2 py-0.5 rounded-full bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-600 text-[10px] transition-colors"
                      >
                        #{t}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 text-xs">
                <Link
                  href={`/community/${encodeURIComponent(deck.slug)}`}
                  className="text-slate-600 hover:text-slate-900 flex items-center gap-1 font-medium"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Inspect
                </Link>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const url = `${window.location.origin}/community/${deck.slug}`;
                      void navigator.clipboard?.writeText(url);
                      setNotice(`Copied shareable link: ${url}`);
                    }}
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-800"
                    title="Copy shareable link"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCopyToWorkspace(deck)}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 font-medium flex items-center gap-1"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy Deck
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
