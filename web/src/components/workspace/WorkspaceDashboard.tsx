"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import type {
  FlashcardItem,
  SessionUser,
  WorkspacePage,
} from "@/types";
import { ensureDemoWorkspaceSeeded } from "@/lib/storage/demoSeeder";
import { resolveStorageNamespace } from "@/lib/storage/namespace";
import {
  computeWorkspaceDashboard,
  createDeckWithCards,
  createFolder,
  createPage,
  deleteCard,
  deleteDeck,
  deleteFolder,
  deletePage,
  globalWorkspaceSearch,
  linkPageAndDeck,
  listCardsForDeck,
  markPageOpened,
  updateDeck,
  updateFolder,
  updatePage,
  upsertCard,
  type GlobalSearchResults,
  type WorkspaceDashboardData,
} from "@/lib/workspace/repository";
import { FolderTree } from "./FolderTree";
import { PageEditor } from "./PageEditor";
import { DeckDetailPanel } from "./DeckDetailPanel";
import {
  BookOpen,
  Clock,
  FilePlus,
  FileText,
  Flame,
  GraduationCap,
  Layers,
  LayoutDashboard,
  Plus,
  Search,
  Star,
  Target,
  Upload,
} from "lucide-react";

interface WorkspaceDashboardProps {
  user: SessionUser;
}

export function WorkspaceDashboard({ user }: WorkspaceDashboardProps) {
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

  const [dashboard, setDashboard] = useState<WorkspaceDashboardData | null>(null);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [selectedView, setSelectedView] = useState<
    | { kind: "dashboard" }
    | { kind: "page"; id: string }
    | { kind: "deck"; id: string }
  >({ kind: "dashboard" });
  const [deckCards, setDeckCards] = useState<FlashcardItem[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<GlobalSearchResults | null>(
    null
  );
  const [loading, setLoading] = useState(true);

  const refreshDashboard = useCallback(async () => {
    if (activeUser.isDemo) {
      await ensureDemoWorkspaceSeeded(namespace, activeUser.id);
    }
    const data = await computeWorkspaceDashboard(namespace);
    setDashboard(data);
  }, [activeUser.id, activeUser.isDemo, namespace]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    refreshDashboard()
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshDashboard]);

  useEffect(() => {
    if (selectedView.kind !== "deck") {
      setDeckCards([]);
      return;
    }
    void listCardsForDeck(namespace, selectedView.id).then(setDeckCards);
  }, [namespace, selectedView, dashboard]);

  useEffect(() => {
    if (!searchQuery.trim() && !activeTag) {
      setSearchResults(null);
      return;
    }
    let active = true;
    void globalWorkspaceSearch(namespace, searchQuery, activeTag).then((res) => {
      if (active) setSearchResults(res);
    });
    return () => {
      active = false;
    };
  }, [namespace, searchQuery, activeTag, dashboard]);

  const handleOpenPage = async (pageId: string) => {
    await markPageOpened(namespace, pageId);
    setSelectedView({ kind: "page", id: pageId });
    await refreshDashboard();
  };

  const handleCreatePage = async () => {
    const page = await createPage(namespace, activeUser.id, {
      title: "New Study Note",
      folderId: selectedFolderId,
      contentMarkdown: "# Study Notes\n\n",
    });
    await refreshDashboard();
    setSelectedView({ kind: "page", id: page.id });
  };

  const handleCreateDeck = async () => {
    const { deck } = await createDeckWithCards(namespace, activeUser.id, {
      title: "New Flashcard Deck",
      folderId: selectedFolderId,
      tags: activeTag ? [activeTag] : [],
    });
    await refreshDashboard();
    setSelectedView({ kind: "deck", id: deck.id });
  };

  const handleCreateLinkedDeckFromPage = async (page: WorkspacePage) => {
    const { deck } = await createDeckWithCards(namespace, activeUser.id, {
      title: `${page.title} — Deck`,
      folderId: page.folderId,
      tags: page.tags,
      sourceRefIds: page.sourceRefId ? [page.sourceRefId] : [],
    });
    await linkPageAndDeck(namespace, page.id, deck.id);
    await refreshDashboard();
    setSelectedView({ kind: "deck", id: deck.id });
  };

  if (loading || !dashboard) {
    return (
      <div className="max-w-7xl mx-auto px-4 py-10 text-sm text-slate-500">
        Loading your local workspace...
      </div>
    );
  }

  const visiblePages = selectedFolderId
    ? dashboard.pages.filter((p) => p.folderId === selectedFolderId)
    : dashboard.pages;
  const visibleDecks = selectedFolderId
    ? dashboard.decks.filter((d) => d.folderId === selectedFolderId)
    : dashboard.decks;

  const activePage =
    selectedView.kind === "page"
      ? dashboard.pages.find((p) => p.id === selectedView.id) || null
      : null;
  const activeDeck =
    selectedView.kind === "deck"
      ? dashboard.decks.find((d) => d.id === selectedView.id) || null
      : null;

  return (
    <div className="max-w-7xl mx-auto px-4 py-6">
      {/* Top Action & Global Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-5 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Learning Workspace</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Organize folders, notes, sources, and flashcard decks locally in IndexedDB.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search notes, decks, cards, tags..."
              className="pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-white w-64 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <button
            type="button"
            onClick={handleCreatePage}
            className="px-3 py-2 rounded-xl text-xs font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
          >
            <FilePlus className="w-3.5 h-3.5 text-indigo-600" />
            New Note
          </button>

          <button
            type="button"
            onClick={handleCreateDeck}
            className="px-3 py-2 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            New Deck
          </button>

          <Link
            href="/ingest"
            className="px-3 py-2 rounded-xl text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />
            Ingest Source
          </Link>
        </div>
      </div>

      {/* Main Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 mt-6">
        {/* Left Sidebar */}
        <aside className="lg:col-span-3 flex flex-col gap-5">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col gap-4">
            <button
              type="button"
              onClick={() => setSelectedView({ kind: "dashboard" })}
              className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 ${
                selectedView.kind === "dashboard"
                  ? "bg-indigo-600 text-white"
                  : "bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              <LayoutDashboard className="w-4 h-4" />
              Dashboard Overview
            </button>

            <FolderTree
              folders={dashboard.folders}
              selectedFolderId={selectedFolderId}
              onSelectFolder={(id) => {
                setSelectedFolderId(id);
                setSelectedView({ kind: "dashboard" });
              }}
              onCreateFolder={async (parentId, name) => {
                await createFolder(namespace, activeUser.id, { parentId, name });
                await refreshDashboard();
              }}
              onRenameFolder={async (id, name) => {
                await updateFolder(namespace, id, { name });
                await refreshDashboard();
              }}
              onDeleteFolder={async (id) => {
                await deleteFolder(namespace, id);
                if (selectedFolderId === id) setSelectedFolderId(null);
                await refreshDashboard();
              }}
            />

            {/* Tags Filter */}
            {dashboard.allTags.length > 0 && (
              <div className="pt-3 border-t border-slate-100">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-2">
                  Tags
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {dashboard.allTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setActiveTag(activeTag === tag ? null : tag)}
                      className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors ${
                        activeTag === tag
                          ? "bg-indigo-600 text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Notes & Decks Quick Tree */}
            <div className="pt-3 border-t border-slate-100 flex flex-col gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Notes ({visiblePages.length})
              </span>
              {visiblePages.slice(0, 8).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => void handleOpenPage(p.id)}
                  className={`text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-2 truncate ${
                    selectedView.kind === "page" && selectedView.id === p.id
                      ? "bg-indigo-50 text-indigo-700 font-semibold"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <FileText className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                  <span className="truncate">{p.title}</span>
                </button>
              ))}

              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mt-2">
                Decks ({visibleDecks.length})
              </span>
              {visibleDecks.slice(0, 8).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setSelectedView({ kind: "deck", id: d.id })}
                  className={`text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 ${
                    selectedView.kind === "deck" && selectedView.id === d.id
                      ? "bg-indigo-50 text-indigo-700 font-semibold"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <Layers className="w-3.5 h-3.5 shrink-0 text-indigo-500" />
                    <span className="truncate">{d.title}</span>
                  </span>
                  <span className="text-[11px] text-slate-400 shrink-0">
                    {dashboard.cardCountByDeck[d.id] || 0}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Main Content Column */}
        <section className="lg:col-span-9 flex flex-col gap-5">
          {/* Global Search Results Banner */}
          {searchResults && (
            <div className="bg-white rounded-2xl border border-indigo-200 p-5 shadow-sm flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">
                  Search Results {searchQuery ? `for "${searchQuery}"` : ""}{" "}
                  {activeTag ? `(#${activeTag})` : ""}
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setActiveTag(null);
                  }}
                  className="text-xs text-slate-500 hover:text-slate-800"
                >
                  Clear filter
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {searchResults.pages.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => void handleOpenPage(p.id)}
                    className="p-3 rounded-xl border border-slate-200 hover:border-indigo-300 text-left"
                  >
                    <span className="font-semibold text-slate-900 block">
                      Note: {p.title}
                    </span>
                    <span className="text-slate-500 line-clamp-1">
                      {p.summaryMarkdown || p.contentMarkdown || "Empty note"}
                    </span>
                  </button>
                ))}
                {searchResults.decks.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setSelectedView({ kind: "deck", id: d.id })}
                    className="p-3 rounded-xl border border-slate-200 hover:border-indigo-300 text-left"
                  >
                    <span className="font-semibold text-slate-900 block">
                      Deck: {d.title}
                    </span>
                    <span className="text-slate-500 line-clamp-1">
                      {d.description || `${dashboard.cardCountByDeck[d.id] || 0} cards`}
                    </span>
                  </button>
                ))}
                {searchResults.cards.slice(0, 6).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedView({ kind: "deck", id: c.deckId })}
                    className="p-3 rounded-xl border border-slate-200 hover:border-indigo-300 text-left"
                  >
                    <span className="font-semibold text-indigo-700 block">
                      Card Match: {c.front}
                    </span>
                    <span className="text-slate-500 line-clamp-1">{c.back}</span>
                  </button>
                ))}
                {searchResults.pages.length === 0 &&
                  searchResults.decks.length === 0 &&
                  searchResults.cards.length === 0 && (
                    <p className="text-slate-400">No matching notes, decks, or cards found.</p>
                  )}
              </div>
            </div>
          )}

          {/* Active Page Editor */}
          {activePage ? (
            <PageEditor
              page={activePage}
              folders={dashboard.folders}
              decks={dashboard.decks}
              sources={dashboard.sources}
              onSave={async (id, updates) => {
                await updatePage(namespace, id, updates);
                await refreshDashboard();
              }}
              onDelete={async (id) => {
                await deletePage(namespace, id);
                setSelectedView({ kind: "dashboard" });
                await refreshDashboard();
              }}
              onCreateLinkedDeck={handleCreateLinkedDeckFromPage}
              onSelectDeck={(deckId) => setSelectedView({ kind: "deck", id: deckId })}
            />
          ) : activeDeck ? (
            <DeckDetailPanel
              deck={activeDeck}
              cards={deckCards}
              folders={dashboard.folders}
              sources={dashboard.sources}
              onUpdateDeck={async (id, updates) => {
                await updateDeck(namespace, id, updates);
                await refreshDashboard();
              }}
              onUpsertCard={async (deckId, card) => {
                await upsertCard(namespace, activeUser.id, deckId, card);
                await refreshDashboard();
              }}
              onDeleteCard={async (cardId) => {
                await deleteCard(namespace, cardId);
                await refreshDashboard();
              }}
              onDeleteDeck={async (deckId) => {
                await deleteDeck(namespace, deckId);
                setSelectedView({ kind: "dashboard" });
                await refreshDashboard();
              }}
            />
          ) : (
            /* Main Dashboard View */
            <div className="flex flex-col gap-5">
              {/* Real Learning Stats Row */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Cards Due</span>
                    <GraduationCap className="w-4 h-4 text-indigo-600" />
                  </div>
                  <p className="text-2xl font-bold text-slate-900 mt-1">
                    {dashboard.stats.cardsDueToday}
                  </p>
                  <Link
                    href="/study"
                    className="text-[11px] text-indigo-600 hover:underline mt-1 inline-block"
                  >
                    Start review session →
                  </Link>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Daily Streak</span>
                    <Flame className="w-4 h-4 text-amber-500" />
                  </div>
                  <p className="text-2xl font-bold text-slate-900 mt-1">
                    {dashboard.stats.dailyStreak}d
                  </p>
                  <span className="text-[11px] text-slate-400">
                    Best: {dashboard.stats.longestStreak}d
                  </span>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Accuracy</span>
                    <Target className="w-4 h-4 text-emerald-600" />
                  </div>
                  <p className="text-2xl font-bold text-slate-900 mt-1">
                    {dashboard.stats.accuracyPercent}%
                  </p>
                  <span className="text-[11px] text-slate-400">
                    {dashboard.stats.reviewsToday} reviews today
                  </span>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Mastered</span>
                    <BookOpen className="w-4 h-4 text-indigo-600" />
                  </div>
                  <p className="text-2xl font-bold text-slate-900 mt-1">
                    {dashboard.stats.masteredCards}/{dashboard.stats.totalCards}
                  </p>
                  <span className="text-[11px] text-slate-400">
                    {dashboard.decks.length} deck(s)
                  </span>
                </div>
              </div>

              {/* Decks & Due Queue */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-sm font-semibold text-slate-900">Flashcard Decks</h2>
                  <button
                    type="button"
                    onClick={handleCreateDeck}
                    className="text-xs font-medium text-indigo-600 hover:text-indigo-800"
                  >
                    + Create deck
                  </button>
                </div>

                {visibleDecks.length === 0 ? (
                  <p className="text-xs text-slate-400 py-6 text-center">
                    No decks in this folder yet. Create a deck or ingest a document to generate
                    flashcards.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {visibleDecks.map((deck) => (
                      <div
                        key={deck.id}
                        className="p-4 rounded-xl border border-slate-200 hover:border-indigo-300 transition-colors flex flex-col justify-between gap-3"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedView({ kind: "deck", id: deck.id })
                              }
                              className="text-sm font-semibold text-slate-900 hover:text-indigo-700 text-left truncate"
                            >
                              {deck.title}
                            </button>
                            {deck.isFavorite && (
                              <Star className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            )}
                          </div>
                          <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                            {deck.description || "Personal flashcard deck"}
                          </p>
                        </div>

                        <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-100">
                          <span className="text-slate-500">
                            {dashboard.cardCountByDeck[deck.id] || 0} cards •{" "}
                            <strong className="text-indigo-700">
                              {dashboard.dueCountByDeck[deck.id] || 0} due
                            </strong>
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedView({ kind: "deck", id: deck.id })
                              }
                              className="text-slate-600 hover:text-slate-900 font-medium"
                            >
                              Open
                            </button>
                            <Link
                              href={`/study?deckId=${encodeURIComponent(deck.id)}`}
                              className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-medium hover:bg-indigo-100"
                            >
                              Study
                            </Link>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Favorites & Recently Opened */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                  <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5 mb-3">
                    <Star className="w-4 h-4 text-amber-500" />
                    Favorite &amp; Pinned Materials
                  </h2>
                  {dashboard.favoritePages.length === 0 &&
                  dashboard.favoriteDecks.length === 0 ? (
                    <p className="text-xs text-slate-400">
                      Star or pin notes and decks for quick access here.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {dashboard.favoritePages.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => void handleOpenPage(p.id)}
                          className="text-left p-2.5 rounded-xl bg-slate-50 hover:bg-indigo-50 text-xs flex items-center justify-between"
                        >
                          <span className="font-medium text-slate-800 truncate">
                            {p.title}
                          </span>
                          <span className="text-[10px] uppercase text-slate-400">Note</span>
                        </button>
                      ))}
                      {dashboard.favoriteDecks.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => setSelectedView({ kind: "deck", id: d.id })}
                          className="text-left p-2.5 rounded-xl bg-slate-50 hover:bg-indigo-50 text-xs flex items-center justify-between"
                        >
                          <span className="font-medium text-slate-800 truncate">
                            {d.title}
                          </span>
                          <span className="text-[10px] uppercase text-indigo-500">Deck</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                  <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5 mb-3">
                    <Clock className="w-4 h-4 text-indigo-600" />
                    Recently Opened &amp; Activity
                  </h2>
                  {dashboard.recentPages.length === 0 &&
                  dashboard.recentSessions.length === 0 ? (
                    <p className="text-xs text-slate-400">
                      Open notes or complete study sessions to see recent activity.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {dashboard.recentPages.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => void handleOpenPage(p.id)}
                          className="text-left p-2.5 rounded-xl bg-slate-50 hover:bg-indigo-50 text-xs flex items-center justify-between"
                        >
                          <span className="font-medium text-slate-800 truncate">
                            {p.title}
                          </span>
                          <span className="text-[10px] text-slate-400 shrink-0">
                            {new Date(p.lastOpenedAt || p.updatedAt).toLocaleDateString()}
                          </span>
                        </button>
                      ))}
                      {dashboard.recentSessions.map((s) => (
                        <div
                          key={s.id}
                          className="p-2.5 rounded-xl bg-emerald-50/50 border border-emerald-100 text-xs flex items-center justify-between"
                        >
                          <span className="text-emerald-900">
                            Studied {s.cardsReviewed} cards ({s.correctCount} correct)
                          </span>
                          <span className="text-[10px] text-emerald-700">
                            {new Date(s.startedAt).toLocaleDateString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
