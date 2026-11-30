"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import type {
  CardType,
  FlashcardDeck,
  FlashcardItem,
  SourceReference,
  WorkspaceFolder,
} from "@/types";
import {
  Check,
  Download,
  GraduationCap,
  Link2,
  Plus,
  Save,
  Star,
  Trash2,
} from "lucide-react";

interface DeckDetailPanelProps {
  deck: FlashcardDeck;
  cards: FlashcardItem[];
  folders: WorkspaceFolder[];
  sources: SourceReference[];
  onUpdateDeck: (
    deckId: string,
    updates: Partial<Pick<FlashcardDeck, "title" | "description" | "folderId" | "tags" | "isFavorite">>
  ) => Promise<void>;
  onUpsertCard: (
    deckId: string,
    card: Partial<FlashcardItem> & { front: string; back: string }
  ) => Promise<void>;
  onDeleteCard: (cardId: string) => Promise<void>;
  onDeleteDeck: (deckId: string) => Promise<void>;
}

export function DeckDetailPanel({
  deck,
  cards,
  folders,
  sources,
  onUpdateDeck,
  onUpsertCard,
  onDeleteCard,
  onDeleteDeck,
}: DeckDetailPanelProps) {
  const [title, setTitle] = useState(deck.title);
  const [description, setDescription] = useState(deck.description);
  const [newFront, setNewFront] = useState("");
  const [newBack, setNewBack] = useState("");
  const [newType, setNewType] = useState<CardType>("qa");

  useEffect(() => {
    setTitle(deck.title);
    setDescription(deck.description);
  }, [deck]);

  const linkedSources = sources.filter((s) => deck.sourceRefIds.includes(s.id));

  const exportAnki = () => {
    if (cards.length === 0) return;
    const tsv = cards
      .map(
        (c) =>
          `${c.front.replace(/\t/g, " ").replace(/\n/g, "<br>")}\t${c.back
            .replace(/\t/g, " ")
            .replace(/\n/g, "<br>")}`
      )
      .join("\n");
    const blob = new Blob([tsv], { type: "text/tab-separated-values;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${deck.title.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_anki.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAddCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFront.trim() || !newBack.trim()) return;
    await onUpsertCard(deck.id, {
      front: newFront.trim(),
      back: newBack.trim(),
      cardType: newType,
    });
    setNewFront("");
    setNewBack("");
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="flex-1 min-w-[220px]">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full text-xl font-bold text-slate-900 bg-transparent focus:outline-none border-b border-transparent focus:border-indigo-400"
          />
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Add deck description..."
            className="w-full text-xs text-slate-500 mt-1 bg-transparent focus:outline-none"
          />
          {deck.originAuthorName && (
            <p className="text-[11px] text-indigo-600 mt-1">
              Copied from community deck by {deck.originAuthorName}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void onUpdateDeck(deck.id, { isFavorite: !deck.isFavorite })}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1 ${
              deck.isFavorite
                ? "bg-amber-50 border-amber-300 text-amber-700"
                : "border-slate-200 text-slate-600 hover:bg-slate-50"
            }`}
          >
            <Star className="w-3.5 h-3.5" />
            {deck.isFavorite ? "Favorited" : "Favorite"}
          </button>

          <button
            type="button"
            onClick={() => void onUpdateDeck(deck.id, { title, description })}
            className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 text-slate-700 hover:bg-slate-50 flex items-center gap-1"
          >
            <Save className="w-3.5 h-3.5" /> Save
          </button>

          <Link
            href={`/study?deckId=${encodeURIComponent(deck.id)}`}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 flex items-center gap-1.5"
          >
            <GraduationCap className="w-3.5 h-3.5" /> Study ({cards.length})
          </Link>

          <button
            type="button"
            onClick={exportAnki}
            className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" /> Anki
          </button>

          <button
            type="button"
            onClick={() => {
              if (window.confirm(`Delete deck "${deck.title}" and all its cards?`)) {
                void onDeleteDeck(deck.id);
              }
            }}
            className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-red-600"
            title="Delete deck"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Folder Assignment & Linked Sources */}
      <div className="flex flex-wrap items-center gap-4 text-xs">
        <div className="flex items-center gap-2">
          <span className="text-slate-500">Folder:</span>
          <select
            value={deck.folderId || ""}
            onChange={(e) =>
              void onUpdateDeck(deck.id, { folderId: e.target.value || null })
            }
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

        {linkedSources.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Link2 className="w-3.5 h-3.5 text-indigo-600" />
            {linkedSources.map((s) => (
              <span
                key={s.id}
                className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100"
              >
                {s.title}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Add Card Form */}
      <form
        onSubmit={handleAddCard}
        className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col gap-2.5"
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-700">Add Card</span>
          <select
            value={newType}
            onChange={(e) => setNewType(e.target.value as CardType)}
            className="text-xs px-2 py-1 rounded border border-slate-200 bg-white"
          >
            <option value="qa">Question &amp; Answer</option>
            <option value="definition">Definition</option>
            <option value="cloze">Cloze Deletion</option>
            <option value="mcq">Multiple Choice</option>
          </select>
        </div>
        <input
          type="text"
          value={newFront}
          onChange={(e) => setNewFront(e.target.value)}
          placeholder="Front prompt / question..."
          className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
        />
        <textarea
          rows={2}
          value={newBack}
          onChange={(e) => setNewBack(e.target.value)}
          placeholder="Back answer / explanation..."
          className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
        />
        <div className="flex justify-end">
          <button
            type="submit"
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Add Card
          </button>
        </div>
      </form>

      {/* Cards List */}
      <div className="flex flex-col gap-3">
        {cards.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-6">
            No cards in this deck yet. Add a card above or generate from Ingest.
          </p>
        ) : (
          cards.map((card, idx) => (
            <div
              key={card.id}
              className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/40 flex flex-col gap-2"
            >
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-700">#{idx + 1}</span>
                  <span className="uppercase px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-semibold">
                    {card.cardType}
                  </span>
                  {card.citation?.sectionHeading && (
                    <span className="text-slate-400">
                      Source: {card.citation.sectionHeading}
                    </span>
                  )}
                  {card.citation?.pageNumber && (
                    <span className="text-slate-400">p.{card.citation.pageNumber}</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void onUpsertCard(deck.id, {
                        ...card,
                        mastered: !card.mastered,
                      })
                    }
                    className={`px-2 py-0.5 rounded border flex items-center gap-1 ${
                      card.mastered
                        ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                        : "border-slate-200 text-slate-500"
                    }`}
                  >
                    <Check className="w-3 h-3" />
                    {card.mastered ? "Mastered" : "Mark mastered"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDeleteCard(card.id)}
                    className="text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <p className="text-xs font-medium text-slate-900">{card.front}</p>
              <p className="text-xs text-slate-600">{card.back}</p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
