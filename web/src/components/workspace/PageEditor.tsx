"use client";

import React, { useEffect, useState } from "react";
import type {
  FlashcardDeck,
  SourceReference,
  WorkspaceFolder,
  WorkspacePage,
} from "@/types";
import {
  BookOpen,
  ExternalLink,
  Link2,
  Pin,
  Plus,
  Save,
  Star,
  Tag,
  Trash2,
} from "lucide-react";

interface PageEditorProps {
  page: WorkspacePage;
  folders: WorkspaceFolder[];
  decks: FlashcardDeck[];
  sources: SourceReference[];
  onSave: (
    pageId: string,
    updates: Partial<
      Pick<
        WorkspacePage,
        | "title"
        | "folderId"
        | "contentMarkdown"
        | "summaryMarkdown"
        | "tags"
        | "isFavorite"
        | "isPinned"
      >
    >
  ) => Promise<void>;
  onDelete: (pageId: string) => Promise<void>;
  onCreateLinkedDeck: (page: WorkspacePage) => Promise<void>;
  onSelectDeck: (deckId: string) => void;
}

export function PageEditor({
  page,
  folders,
  decks,
  sources,
  onSave,
  onDelete,
  onCreateLinkedDeck,
  onSelectDeck,
}: PageEditorProps) {
  const [title, setTitle] = useState(page.title);
  const [folderId, setFolderId] = useState<string | null>(page.folderId);
  const [contentMarkdown, setContentMarkdown] = useState(page.contentMarkdown);
  const [summaryMarkdown, setSummaryMarkdown] = useState(page.summaryMarkdown || "");
  const [tags, setTags] = useState<string[]>(page.tags);
  const [tagInput, setTagInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    setTitle(page.title);
    setFolderId(page.folderId);
    setContentMarkdown(page.contentMarkdown);
    setSummaryMarkdown(page.summaryMarkdown || "");
    setTags(page.tags);
    setSavedAt(null);
  }, [page]);

  const linkedSource = page.sourceRefId
    ? sources.find((s) => s.id === page.sourceRefId)
    : undefined;
  const linkedDecks = decks.filter((d) => page.linkedDeckIds.includes(d.id));

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(page.id, {
        title,
        folderId,
        contentMarkdown,
        summaryMarkdown: summaryMarkdown.trim() || null,
        tags,
      });
      setSavedAt(new Date().toLocaleTimeString());
    } finally {
      setSaving(false);
    }
  };

  const addTag = () => {
    const clean = tagInput.trim().toLowerCase();
    if (!clean) return;
    if (!tags.includes(clean)) {
      const next = [...tags, clean];
      setTags(next);
      void onSave(page.id, { tags: next });
    }
    setTagInput("");
  };

  const removeTag = (tag: string) => {
    const next = tags.filter((t) => t !== tag);
    setTags(next);
    void onSave(page.id, { tags: next });
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 flex flex-col gap-5">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="flex items-center gap-2 flex-1 min-w-[220px]">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Note title..."
            className="w-full text-xl font-bold text-slate-900 bg-transparent focus:outline-none border-b border-transparent focus:border-indigo-400"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void onSave(page.id, { isFavorite: !page.isFavorite })}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1 ${
              page.isFavorite
                ? "bg-amber-50 border-amber-300 text-amber-700"
                : "border-slate-200 text-slate-600 hover:bg-slate-50"
            }`}
          >
            <Star className="w-3.5 h-3.5" />
            {page.isFavorite ? "Favorited" : "Favorite"}
          </button>

          <button
            type="button"
            onClick={() => void onSave(page.id, { isPinned: !page.isPinned })}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1 ${
              page.isPinned
                ? "bg-indigo-50 border-indigo-300 text-indigo-700"
                : "border-slate-200 text-slate-600 hover:bg-slate-50"
            }`}
          >
            <Pin className="w-3.5 h-3.5" />
            {page.isPinned ? "Pinned" : "Pin"}
          </button>

          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 flex items-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? "Saving..." : "Save Note"}
          </button>

          <button
            type="button"
            onClick={() => {
              if (window.confirm(`Delete note "${page.title}" permanently?`)) {
                void onDelete(page.id);
              }
            }}
            className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-red-600 hover:border-red-200"
            title="Delete note"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Metadata Row */}
      <div className="flex flex-wrap items-center gap-4 text-xs">
        <div className="flex items-center gap-2">
          <span className="text-slate-500">Folder:</span>
          <select
            value={folderId || ""}
            onChange={(e) => {
              const next = e.target.value || null;
              setFolderId(next);
              void onSave(page.id, { folderId: next });
            }}
            className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700"
          >
            <option value="">Root (All Materials)</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Tag className="w-3.5 h-3.5 text-slate-400" />
          {tags.map((tag) => (
            <span
              key={tag}
              className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 flex items-center gap-1"
            >
              #{tag}
              <button
                type="button"
                onClick={() => removeTag(tag)}
                className="text-slate-400 hover:text-red-600"
              >
                ×
              </button>
            </span>
          ))}
          <input
            type="text"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addTag();
              }
            }}
            placeholder="+ tag"
            className="w-20 px-2 py-0.5 rounded border border-slate-200 text-xs focus:outline-none focus:border-indigo-400"
          />
        </div>

        {savedAt && (
          <span className="text-[11px] text-emerald-600 ml-auto">Saved at {savedAt}</span>
        )}
      </div>

      {/* Source Citation Banner */}
      {linkedSource && (
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Link2 className="w-4 h-4 text-indigo-600" />
            <span>
              <strong>Source:</strong> {linkedSource.title} ({linkedSource.sourceType.toUpperCase()}
              )
              {linkedSource.pageNumber ? ` • Page ${linkedSource.pageNumber}` : ""}
            </span>
          </div>
          {linkedSource.sourceUrl && (
            <a
              href={linkedSource.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="text-indigo-600 hover:underline flex items-center gap-1"
            >
              Open source <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      )}

      {/* Summary Block */}
      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-1">
          Summary / Key Takeaways
        </label>
        <textarea
          rows={3}
          value={summaryMarkdown}
          onChange={(e) => setSummaryMarkdown(e.target.value)}
          placeholder="Concise summary of this material..."
          className="w-full p-3 text-xs rounded-xl border border-slate-200 bg-indigo-50/30 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
        />
      </div>

      {/* Editable Markdown Notes */}
      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-1">
          Notes (Markdown)
        </label>
        <textarea
          rows={12}
          value={contentMarkdown}
          onChange={(e) => setContentMarkdown(e.target.value)}
          placeholder="Write structured study notes, definitions, or paste excerpts..."
          className="w-full p-3.5 text-sm font-mono rounded-xl border border-slate-200 bg-slate-50/40 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
        />
      </div>

      {/* Linked Flashcard Decks */}
      <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-600 flex items-center gap-1">
            <BookOpen className="w-3.5 h-3.5 text-indigo-600" />
            Linked Decks:
          </span>
          {linkedDecks.length === 0 ? (
            <span className="text-xs text-slate-400">None linked yet</span>
          ) : (
            linkedDecks.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => onSelectDeck(d.id)}
                className="px-2.5 py-1 rounded-lg text-xs font-medium bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
              >
                {d.title}
              </button>
            ))
          )}
        </div>

        <button
          type="button"
          onClick={() => void onCreateLinkedDeck(page)}
          className="px-3 py-1.5 rounded-lg text-xs font-medium border border-indigo-200 text-indigo-700 bg-indigo-50/50 hover:bg-indigo-100 flex items-center gap-1"
        >
          <Plus className="w-3.5 h-3.5" />
          Create Linked Deck from Note
        </button>
      </div>
    </div>
  );
}
