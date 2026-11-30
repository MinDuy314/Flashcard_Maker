"use client";

import React, { useState, useEffect } from "react";
import {
  Sparkles,
  BookOpen,
  Layers,
  Download,
  Copy,
  Check,
  RefreshCw,
  Plus,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Shuffle,
  FileText,
  Sliders,
  ExternalLink,
} from "lucide-react";

interface Flashcard {
  front: string;
  back: string;
  mastered?: boolean;
}

const SAMPLE_TEXT = `Deductive reasoning starts with a general hypothesis and examines the possibilities to reach a specific, logical conclusion.
Inductive reasoning makes broad generalizations from specific observations.
Supervised Learning: A machine learning paradigm where the algorithm is trained on labeled input-output pairs.
Unsupervised Learning: Discovers hidden patterns or data groupings without human-labeled responses.
Reinforcement Learning: An agent learns to make decisions by taking actions in an environment to maximize cumulative reward.
What is Overfitting?
Overfitting occurs when a statistical model begins to memorize noise and details from the training data rather than learning the underlying distribution.`;

export default function Home() {
  const [inputText, setInputText] = useState("");
  const [cards, setCards] = useState<Flashcard[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Settings & Modes
  const [mode, setMode] = useState<"local" | "ollama" | "cloud" | "heuristic">("local");
  const [apiBase, setApiBase] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [showSettings, setShowSettings] = useState(false);

  // Study View State
  const [activeTab, setActiveTab] = useState<"study" | "editor" | "export">("study");
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [copied, setCopied] = useState(false);

  // Keyboard navigation for Study Mode
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (activeTab !== "study" || cards.length === 0) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if (e.code === "Space") {
        e.preventDefault();
        setIsFlipped((prev) => !prev);
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        handleNext();
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        handlePrev();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeTab, cards.length, currentIndex]);

  const handleGenerate = async () => {
    if (!inputText.trim()) return;
    setLoading(true);
    setNotice(null);

    try {
      const res = await fetch("/api/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: inputText,
          mode,
          apiBase: apiBase.trim() || undefined,
          apiKey: apiKey.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (data.cards && Array.isArray(data.cards)) {
        setCards(data.cards.map((c: any) => ({ front: c.front, back: c.back, mastered: false })));
        setCurrentIndex(0);
        setIsFlipped(false);
        setActiveTab("study");
        if (data.warning) setNotice(data.warning);
        else if (data.source) setNotice(`Generated via: ${data.source}`);
      } else {
        alert(data.error || "No flashcards could be generated from this text.");
      }
    } catch (err: any) {
      alert("Extraction failed: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result;
      if (typeof content === "string") {
        setInputText(content);
      }
    };
    reader.readAsText(file);
  };

  const handleNext = () => {
    if (cards.length === 0) return;
    setIsFlipped(false);
    setCurrentIndex((prev) => (prev + 1) % cards.length);
  };

  const handlePrev = () => {
    if (cards.length === 0) return;
    setIsFlipped(false);
    setCurrentIndex((prev) => (prev - 1 + cards.length) % cards.length);
  };

  const toggleMastered = (idx: number) => {
    setCards((prev) =>
      prev.map((c, i) => (i === idx ? { ...c, mastered: !c.mastered } : c))
    );
  };

  const shuffleCards = () => {
    setIsFlipped(false);
    setCards((prev) => [...prev].sort(() => Math.random() - 0.5));
    setCurrentIndex(0);
  };

  const deleteCard = (idx: number) => {
    const newCards = cards.filter((_, i) => i !== idx);
    setCards(newCards);
    if (currentIndex >= newCards.length) {
      setCurrentIndex(Math.max(0, newCards.length - 1));
    }
  };

  const addEmptyCard = () => {
    setCards([...cards, { front: "New Question", back: "New Answer", mastered: false }]);
  };

  // Export formats
  const exportAnkiTSV = () => {
    if (cards.length === 0) return;
    const tsvContent = cards
      .map((c) => `${c.front.replace(/\t/g, " ").replace(/\n/g, "<br>")}\t${c.back.replace(/\t/g, " ").replace(/\n/g, "<br>")}`)
      .join("\n");

    const blob = new Blob([tsvContent], { type: "text/tab-separated-values;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "anki_flashcards.txt";
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportJSON = () => {
    const blob = new Blob([JSON.stringify(cards, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "flashcards.json";
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportMarkdown = () => {
    const md = cards
      .map((c, i) => `### Card ${i + 1}: ${c.front}\n\n**Answer:**\n${c.back}\n\n---`)
      .join("\n\n");
    const blob = new Blob([md], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "flashcards.md";
    link.click();
    URL.revokeObjectURL(url);
  };

  const copyToClipboard = () => {
    const tsvContent = cards.map((c) => `${c.front}\t${c.back}`).join("\n");
    navigator.clipboard.writeText(tsvContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const currentCard = cards[currentIndex];
  const masteredCount = cards.filter((c) => c.mastered).length;

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      {/* Top Navbar / Header */}
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 bg-indigo-600 text-white rounded-lg shadow-sm">
              <Sparkles className="w-5 h-5" />
            </span>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Flashcard Maker
            </h1>
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
              Qwen 2.5 3B Local & Vercel
            </span>
          </div>
          <p className="text-sm text-slate-500 mt-1">
            Transform study materials and lecture notes into high-yield, atomic Anki flashcards.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowSettings(!showSettings)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              showSettings
                ? "bg-indigo-50 border-indigo-300 text-indigo-700"
                : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            Model Backend ({mode})
          </button>
        </div>
      </header>

      {/* Settings Panel */}
      {showSettings && (
        <div className="my-4 p-4 rounded-xl bg-white border border-slate-200 shadow-sm transition-all">
          <h2 className="text-sm font-semibold text-slate-800 mb-3">Inference Backend Configuration</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
            <label
              className={`p-3 rounded-lg border cursor-pointer flex flex-col gap-1 ${
                mode === "local" ? "border-indigo-600 bg-indigo-50/50" : "border-slate-200 hover:bg-slate-50"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-900">Apple Silicon MLX</span>
                <input
                  type="radio"
                  name="mode"
                  checked={mode === "local"}
                  onChange={() => setMode("local")}
                  className="accent-indigo-600"
                />
              </div>
              <span className="text-xs text-slate-500">Local python bridge (localhost:8000 via DocExtract.py)</span>
            </label>

            <label
              className={`p-3 rounded-lg border cursor-pointer flex flex-col gap-1 ${
                mode === "ollama" ? "border-indigo-600 bg-indigo-50/50" : "border-slate-200 hover:bg-slate-50"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-900">Local Ollama</span>
                <input
                  type="radio"
                  name="mode"
                  checked={mode === "ollama"}
                  onChange={() => setMode("ollama")}
                  className="accent-indigo-600"
                />
              </div>
              <span className="text-xs text-slate-500">Direct Ollama API (localhost:11434)</span>
            </label>

            <label
              className={`p-3 rounded-lg border cursor-pointer flex flex-col gap-1 ${
                mode === "cloud" ? "border-indigo-600 bg-indigo-50/50" : "border-slate-200 hover:bg-slate-50"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-900">Cloud API (Vercel)</span>
                <input
                  type="radio"
                  name="mode"
                  checked={mode === "cloud"}
                  onChange={() => setMode("cloud")}
                  className="accent-indigo-600"
                />
              </div>
              <span className="text-xs text-slate-500">OpenRouter / Together / Groq / OpenAI</span>
            </label>

            <label
              className={`p-3 rounded-lg border cursor-pointer flex flex-col gap-1 ${
                mode === "heuristic" ? "border-indigo-600 bg-indigo-50/50" : "border-slate-200 hover:bg-slate-50"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-900">Fast Heuristics</span>
                <input
                  type="radio"
                  name="mode"
                  checked={mode === "heuristic"}
                  onChange={() => setMode("heuristic")}
                  className="accent-indigo-600"
                />
              </div>
              <span className="text-xs text-slate-500">Offline regex & markdown rules (instant)</span>
            </label>
          </div>

          {mode === "cloud" && (
            <div className="mt-4 pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-slate-700">API Base URL</label>
                <input
                  type="text"
                  placeholder="https://openrouter.ai/api/v1"
                  value={apiBase}
                  onChange={(e) => setApiBase(e.target.value)}
                  className="mt-1 w-full px-3 py-1.5 text-xs rounded border border-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">API Key</label>
                <input
                  type="password"
                  placeholder="sk-or-v1-..."
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  className="mt-1 w-full px-3 py-1.5 text-xs rounded border border-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Main Grid: Input Column & Flashcard Deck Column */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 mt-6">
        {/* Left Column: Input Source */}
        <div className="lg:col-span-5 flex flex-col gap-4">
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <label className="text-sm font-semibold text-slate-800 flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-indigo-600" />
                Source Notes / Text
              </label>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setInputText(SAMPLE_TEXT)}
                  className="text-xs text-indigo-600 hover:text-indigo-800 font-medium"
                >
                  Load Sample
                </button>
                <span className="text-slate-300">|</span>
                <label className="text-xs text-slate-600 hover:text-slate-900 font-medium cursor-pointer">
                  Import File
                  <input
                    type="file"
                    accept=".txt,.md,.json,.csv"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <textarea
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="Paste lecture slides, notes, textbook paragraphs, or questions here..."
              rows={12}
              className="w-full p-3 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 transition-all font-mono bg-slate-50/50"
            />

            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>{inputText.length} characters</span>
              <span>Atomic QA & Definition Extraction</span>
            </div>

            <button
              onClick={handleGenerate}
              disabled={loading || !inputText.trim()}
              className="w-full mt-2 py-3 px-4 rounded-xl font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2 shadow-sm shadow-indigo-200"
            >
              {loading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  Generating Flashcards...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  Extract Flashcards
                </>
              )}
            </button>
          </div>

          {notice && (
            <div className="p-3 bg-indigo-50/70 border border-indigo-100 rounded-xl text-xs text-indigo-800 flex items-start gap-2">
              <span className="font-semibold shrink-0">Status:</span>
              <span>{notice}</span>
            </div>
          )}
        </div>

        {/* Right Column: Flashcard Presentation & Study Player */}
        <div className="lg:col-span-7 flex flex-col gap-4">
          {cards.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-12 flex flex-col items-center justify-center text-center text-slate-400 min-h-[440px]">
              <div className="p-4 bg-slate-50 rounded-full mb-3 text-slate-300">
                <BookOpen className="w-10 h-10" />
              </div>
              <h3 className="font-semibold text-slate-700 text-base">No flashcards loaded</h3>
              <p className="text-xs text-slate-400 max-w-sm mt-1">
                Paste your lecture text or click &quot;Load Sample&quot; and hit &quot;Extract Flashcards&quot; to build your deck.
              </p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 flex flex-col gap-4">
              {/* Tab Navigation & Deck Stats */}
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                  <button
                    onClick={() => setActiveTab("study")}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-all flex items-center gap-1.5 ${
                      activeTab === "study"
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    Study Player
                  </button>
                  <button
                    onClick={() => setActiveTab("editor")}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-all flex items-center gap-1.5 ${
                      activeTab === "editor"
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Deck List ({cards.length})
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-100">
                    {masteredCount}/{cards.length} Mastered
                  </span>
                  <button
                    onClick={shuffleCards}
                    title="Shuffle Cards"
                    className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-50 transition-colors"
                  >
                    <Shuffle className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* View 1: 3D Flip Card Study Mode */}
              {activeTab === "study" && currentCard && (
                <div className="flex flex-col gap-4">
                  {/* Progress Bar */}
                  <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                    <div
                      className="bg-indigo-600 h-1.5 rounded-full transition-all duration-300"
                      style={{ width: `${((currentIndex + 1) / cards.length) * 100}%` }}
                    />
                  </div>

                  {/* 3D Flip Card */}
                  <div
                    onClick={() => setIsFlipped(!isFlipped)}
                    className="perspective-1000 w-full min-h-[280px] cursor-pointer select-none"
                  >
                    <div
                      className={`relative w-full min-h-[280px] transition-transform duration-500 transform-style-3d ${
                        isFlipped ? "rotate-y-180" : ""
                      }`}
                    >
                      {/* Front Face */}
                      <div className="absolute inset-0 backface-hidden rounded-2xl p-8 border bg-white border-slate-200 text-slate-900 shadow-sm flex flex-col justify-between">
                        <div className="flex items-center justify-between">
                          <span className="text-xs uppercase tracking-wider font-semibold px-2 py-0.5 rounded bg-indigo-50 text-indigo-700">
                            Question / Prompt (Front)
                          </span>
                          <span className="text-xs font-mono opacity-50">
                            {currentIndex + 1} / {cards.length}
                          </span>
                        </div>

                        <div className="my-auto py-6">
                          <p className="text-center leading-relaxed text-lg font-medium text-slate-900">
                            {currentCard.front}
                          </p>
                        </div>

                        <div className="text-center text-xs opacity-40">
                          Click or press Space to reveal answer
                        </div>
                      </div>

                      {/* Back Face (pre-rotated 180deg so text reads left-to-right when flipped) */}
                      <div className="absolute inset-0 backface-hidden rotate-y-180 rounded-2xl p-8 border bg-slate-900 text-white border-slate-800 shadow-sm flex flex-col justify-between">
                        <div className="flex items-center justify-between">
                          <span className="text-xs uppercase tracking-wider font-semibold px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                            Answer / Definition (Back)
                          </span>
                          <span className="text-xs font-mono opacity-50">
                            {currentIndex + 1} / {cards.length}
                          </span>
                        </div>

                        <div className="my-auto py-6">
                          <p className="text-center leading-relaxed text-base font-normal text-slate-200">
                            {currentCard.back}
                          </p>
                        </div>

                        <div className="text-center text-xs opacity-40">
                          Click or press Space to flip back
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Player Controls */}
                  <div className="flex items-center justify-between pt-2">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={handlePrev}
                        className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 transition-colors flex items-center gap-1 text-xs font-medium"
                      >
                        <ChevronLeft className="w-4 h-4" /> Prev
                      </button>
                      <button
                        onClick={handleNext}
                        className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 transition-colors flex items-center gap-1 text-xs font-medium"
                      >
                        Next <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => toggleMastered(currentIndex)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors flex items-center gap-1.5 ${
                          currentCard.mastered
                            ? "bg-emerald-50 border-emerald-300 text-emerald-700"
                            : "border-slate-200 text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                        {currentCard.mastered ? "Mastered" : "Mark Mastered"}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* View 2: Deck Editor List */}
              {activeTab === "editor" && (
                <div className="flex flex-col gap-3 max-h-[380px] overflow-y-auto pr-1">
                  {cards.map((card, idx) => (
                    <div
                      key={idx}
                      className="p-3.5 rounded-xl border border-slate-200 hover:border-slate-300 transition-all flex flex-col gap-2 bg-slate-50/50"
                    >
                      <div className="flex items-center justify-between text-xs text-slate-400">
                        <span className="font-semibold text-slate-600">Card {idx + 1}</span>
                        <button
                          onClick={() => deleteCard(idx)}
                          className="text-slate-400 hover:text-red-600 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <input
                        type="text"
                        value={card.front}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCards((prev) => prev.map((c, i) => (i === idx ? { ...c, front: val } : c)));
                        }}
                        className="w-full text-xs font-medium text-slate-900 bg-white p-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        placeholder="Front question..."
                      />
                      <textarea
                        value={card.back}
                        rows={2}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCards((prev) => prev.map((c, i) => (i === idx ? { ...c, back: val } : c)));
                        }}
                        className="w-full text-xs text-slate-700 bg-white p-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        placeholder="Back answer..."
                      />
                    </div>
                  ))}

                  <button
                    onClick={addEmptyCard}
                    className="py-2.5 px-3 border border-dashed border-slate-300 rounded-xl text-xs font-medium text-slate-500 hover:text-indigo-600 hover:border-indigo-300 transition-all flex items-center justify-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add New Card
                  </button>
                </div>
              )}

              {/* Export Suite Bar */}
              <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-500 font-medium">Export options:</span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={exportAnkiTSV}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 transition-colors flex items-center gap-1.5 shadow-xs"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Anki (.txt)
                  </button>
                  <button
                    onClick={exportJSON}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    JSON
                  </button>
                  <button
                    onClick={exportMarkdown}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Markdown
                  </button>
                  <button
                    onClick={copyToClipboard}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors flex items-center gap-1.5"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? "Copied" : "Copy TSV"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
