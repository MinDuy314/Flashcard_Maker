"use client";

import React, { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import type {
  CardType,
  DifficultyLevel,
  ExtractedSegment,
  LocalEnginePreference,
  SessionUser,
  WorkspaceFolder,
} from "@/types";
import type { LocalModelHealthReport } from "@/lib/ai/localClient";
import type { ValidatedGeneratedCard } from "@/lib/ai/schemas";
import { resolveStorageNamespace } from "@/lib/storage/namespace";
import { getExtractionWithSource } from "@/lib/ingestion/tempStore";
import {
  createDeckWithCards,
  createPage,
  listFolders,
} from "@/lib/workspace/repository";
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
} from "lucide-react";

interface GenerationWorkbenchProps {
  user: SessionUser;
}

export function GenerationWorkbench({ user }: GenerationWorkbenchProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const extractionId = searchParams.get("extractionId");
  const initialAction = searchParams.get("action");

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

  const [health, setHealth] = useState<LocalModelHealthReport | null>(null);
  const [engine, setEngine] = useState<LocalEnginePreference>("local-qwen");
  const [ollamaModel, setOllamaModel] = useState("qwen2.5:3b");
  const [loraAdapter, setLoraAdapter] = useState("base");

  const [mode, setMode] = useState<"quick" | "advanced">("quick");
  const [difficulty, setDifficulty] = useState<DifficultyLevel>("intermediate");
  const [cardCount, setCardCount] = useState(8);
  const [cardTypes, setCardTypes] = useState<CardType[]>(["qa", "definition", "cloze"]);
  const [language, setLanguage] = useState("en");
  const [focusTopics, setFocusTopics] = useState("");
  const [includeCitations, setIncludeCitations] = useState(true);

  const [sourceText, setSourceText] = useState("");
  const [sourceTitle, setSourceTitle] = useState("Generated Deck");
  const [sourceRefId, setSourceRefId] = useState<string | undefined>(undefined);
  const [segments, setSegments] = useState<ExtractedSegment[]>([]);
  const [folders, setFolders] = useState<WorkspaceFolder[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string>("");

  const [generatedCards, setGeneratedCards] = useState<ValidatedGeneratedCard[]>([]);
  const [summaryMarkdown, setSummaryMarkdown] = useState<string | null>(null);
  const [engineUsedLabel, setEngineUsedLabel] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [offlineError, setOfflineError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refreshHealth = async () => {
    try {
      const res = await fetch("/api/models/health");
      if (res.ok) {
        const data: LocalModelHealthReport = await res.json();
        setHealth(data);
        if (data.ollama.reachable && !data.pythonQwen.llmReady && data.ollama.models.length > 0) {
          setOllamaModel(data.ollama.models[0]);
        }
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void refreshHealth();
    void listFolders(namespace).then(setFolders);
  }, [namespace]);

  useEffect(() => {
    if (!extractionId) return;
    void getExtractionWithSource(namespace, extractionId).then((res) => {
      if (!res) {
        setOfflineError("This temporary extraction has expired or was discarded.");
        return;
      }
      setSourceText(res.extraction.extractedText);
      setSegments(res.extraction.segments);
      if (res.source) {
        setSourceTitle(res.source.title);
        setSourceRefId(res.source.id);
      }
    });
  }, [extractionId, namespace]);

  const toggleCardType = (ct: CardType) => {
    setCardTypes((prev) =>
      prev.includes(ct)
        ? prev.length > 1
          ? prev.filter((x) => x !== ct)
          : prev
        : [...prev, ct]
    );
  };

  const runGeneration = async (overrideEngine?: LocalEnginePreference) => {
    const targetEngine = overrideEngine ?? engine;
    if (!sourceText.trim()) return;
    setLoading(true);
    setOfflineError(null);
    setNotice(null);

    try {
      const res = await fetch("/api/ai/generate-cards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: sourceText,
          mode,
          engine: targetEngine,
          ollamaModel,
          loraAdapter,
          difficulty,
          cardCount,
          cardTypes,
          language,
          focusTopics,
          includeCitations,
          sourceRefId,
          sourceTitle,
          segments,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.allowHeuristicFallback) {
          setOfflineError(data.error);
        } else {
          setOfflineError(data.error || "Generation failed.");
        }
        return;
      }

      setGeneratedCards(data.cards || []);
      setEngineUsedLabel(data.engineUsed || targetEngine);
      setNotice(
        `Generated ${data.cards?.length || 0} validated flashcard(s) via local engine: ${data.engineUsed}. Review & edit before saving.`
      );
    } catch {
      setOfflineError("Unable to reach local generation API.");
    } finally {
      setLoading(false);
    }
  };

  const runSummarize = async (overrideEngine?: LocalEnginePreference) => {
    const targetEngine = overrideEngine ?? engine;
    if (!sourceText.trim()) return;
    setLoading(true);
    setOfflineError(null);
    setNotice(null);

    try {
      const res = await fetch("/api/ai/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: sourceText,
          title: sourceTitle,
          engine: targetEngine,
          ollamaModel,
          loraAdapter,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setOfflineError(data.error || "Summarization failed.");
        return;
      }

      setSummaryMarkdown(data.summary?.summaryMarkdown || null);
      setEngineUsedLabel(data.engineUsed || targetEngine);
      setNotice(`Generated structured summary via ${data.engineUsed}.`);
    } catch {
      setOfflineError("Unable to generate summary.");
    } finally {
      setLoading(false);
    }
  };

  const handleSaveDeck = async () => {
    if (generatedCards.length === 0) return;
    const { deck } = await createDeckWithCards(namespace, activeUser.id, {
      title: sourceTitle.trim() || "Generated Deck",
      description: `Generated locally (${engineUsedLabel || engine})`,
      folderId: selectedFolderId || null,
      sourceRefIds: sourceRefId ? [sourceRefId] : [],
      cards: generatedCards.map((c) => ({
        front: c.front,
        back: c.back,
        cardType: c.cardType,
        clozeText: c.clozeText ?? null,
        choices: c.choices ?? null,
        correctChoiceIndex: c.correctChoiceIndex ?? null,
        difficulty: c.difficulty,
        language: c.language,
        citation: c.citation ?? null,
      })),
    });

    router.push(`/study?deckId=${encodeURIComponent(deck.id)}`);
  };

  const handleSaveSummaryNote = async () => {
    if (!summaryMarkdown) return;
    await createPage(namespace, activeUser.id, {
      title: `${sourceTitle} — Summary`,
      folderId: selectedFolderId || null,
      contentMarkdown: sourceText,
      summaryMarkdown,
      sourceRefId: sourceRefId ?? null,
      tags: ["summary"],
    });
    setNotice("Summary saved as a permanent note in your Workspace.");
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 flex flex-col gap-6">
      {/* Header & Local Model Status Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Local AI Generation Studio</h1>
          <p className="text-xs text-slate-500 mt-1">
            Quick &amp; Advanced flashcard and summary generation using local models only.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`px-3 py-1.5 rounded-full border font-medium flex items-center gap-1.5 ${
              health?.localAiAvailable
                ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                : "bg-amber-50 border-amber-200 text-amber-800"
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {health?.localAiAvailable
              ? "Local AI Inference Ready (Cloud Disabled)"
              : "Local LLM Offline (Manual Heuristic Available)"}
          </span>

          <button
            type="button"
            onClick={() => void refreshHealth()}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Check Models
          </button>
        </div>
      </div>

      {/* Local Model Selector */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center gap-4 text-xs">
        <div className="flex items-center gap-2">
          <Cpu className="w-4 h-4 text-indigo-600" />
          <span className="font-semibold text-slate-800">Local Engine:</span>
          <select
            value={engine}
            onChange={(e) => setEngine(e.target.value as LocalEnginePreference)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
          >
            <option value="local-qwen">
              Local Qwen 2.5 3B ({health?.pythonQwen.llmReady ? "Online" : "Offline"})
            </option>
            <option value="ollama">
              Local Ollama ({health?.ollama.reachable ? "Online" : "Offline"})
            </option>
            <option value="heuristic">Non-AI Heuristic Parser (Always Available)</option>
          </select>
        </div>

        {engine === "ollama" && (
          <div className="flex items-center gap-2">
            <span className="text-slate-500">Ollama Model:</span>
            {health?.ollama.models && health.ollama.models.length > 0 ? (
              <select
                value={ollamaModel}
                onChange={(e) => setOllamaModel(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
              >
                {health.ollama.models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={ollamaModel}
                onChange={(e) => setOllamaModel(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 w-36"
              />
            )}
          </div>
        )}

        {engine === "local-qwen" &&
          health?.pythonQwen.availableAdapters &&
          health.pythonQwen.availableAdapters.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-slate-500">LoRA Adapter:</span>
              <select
                value={loraAdapter}
                onChange={(e) => setLoraAdapter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
              >
                <option value="base">Base Qwen 2.5 3B</option>
                {health.pythonQwen.availableAdapters.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>
          )}
      </div>

      {/* Offline / Error Banner with Explicit Retry & Heuristic Choice */}
      {offlineError && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <span>{offlineError}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                void (initialAction === "summary" ? runSummarize() : runGeneration())
              }
              className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 font-medium hover:bg-amber-100"
            >
              Retry Local AI
            </button>
            <button
              type="button"
              onClick={() => {
                setEngine("heuristic");
                void (initialAction === "summary"
                  ? runSummarize("heuristic")
                  : runGeneration("heuristic"));
              }}
              className="px-3 py-1.5 rounded-lg bg-amber-800 text-white font-medium hover:bg-amber-900"
            >
              Use Non-AI Heuristic Fallback
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Source Material & Quick/Advanced Settings */}
        <div className="lg:col-span-5 flex flex-col gap-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="flex bg-slate-100 p-1 rounded-lg text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setMode("quick")}
                  className={`px-3 py-1 rounded-md flex items-center gap-1 ${
                    mode === "quick" ? "bg-white shadow-xs text-slate-900" : "text-slate-600"
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" /> Quick AI
                </button>
                <button
                  type="button"
                  onClick={() => setMode("advanced")}
                  className={`px-3 py-1 rounded-md flex items-center gap-1 ${
                    mode === "advanced" ? "bg-white shadow-xs text-slate-900" : "text-slate-600"
                  }`}
                >
                  <Sliders className="w-3.5 h-3.5" /> Advanced
                </button>
              </div>
              <span className="text-[11px] text-slate-400">{sourceText.length} chars</span>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Target Deck / Summary Title
              </label>
              <input
                type="text"
                value={sourceTitle}
                onChange={(e) => setSourceTitle(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>

            {mode === "advanced" && (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col gap-3 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-600 mb-1">Difficulty</label>
                    <select
                      value={difficulty}
                      onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="beginner">Beginner</option>
                      <option value="intermediate">Intermediate</option>
                      <option value="advanced">Advanced</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">
                      Card Count ({cardCount})
                    </label>
                    <input
                      type="range"
                      min={2}
                      max={25}
                      value={cardCount}
                      onChange={(e) => setCardCount(Number(e.target.value))}
                      className="w-full accent-indigo-600"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-slate-600 mb-1">Card Types</label>
                  <div className="flex flex-wrap gap-1.5">
                    {(["qa", "definition", "cloze", "mcq"] as CardType[]).map((ct) => (
                      <button
                        key={ct}
                        type="button"
                        onClick={() => toggleCardType(ct)}
                        className={`px-2.5 py-1 rounded-lg border uppercase text-[11px] font-medium ${
                          cardTypes.includes(ct)
                            ? "bg-indigo-600 text-white border-indigo-600"
                            : "bg-white text-slate-600 border-slate-200"
                        }`}
                      >
                        {ct}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-600 mb-1">Output Language</label>
                    <input
                      type="text"
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                      placeholder="en"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                  <div className="flex items-end pb-1">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeCitations}
                        onChange={(e) => setIncludeCitations(e.target.checked)}
                        className="accent-indigo-600"
                      />
                      <span>Verify source citations</span>
                    </label>
                  </div>
                </div>

                <div>
                  <label className="block text-slate-600 mb-1">Focus Topics (optional)</label>
                  <input
                    type="text"
                    value={focusTopics}
                    onChange={(e) => setFocusTopics(e.target.value)}
                    placeholder="e.g., ATP synthase, key formulas"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                </div>
              </div>
            )}

            <textarea
              rows={10}
              value={sourceText}
              onChange={(e) => setSourceText(e.target.value)}
              placeholder="Paste study material or load an extracted source from /ingest..."
              className="w-full p-3 text-xs font-mono rounded-xl border border-slate-200 bg-slate-50/40 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={loading || sourceText.trim().length < 10}
                onClick={() => void runGeneration()}
                className="py-2.5 px-3 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 flex items-center justify-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {loading ? "Working..." : "Generate Flashcards"}
              </button>

              <button
                type="button"
                disabled={loading || sourceText.trim().length < 20}
                onClick={() => void runSummarize()}
                className="py-2.5 px-3 rounded-xl text-xs font-medium border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
              >
                Create Summary
              </button>
            </div>
          </div>
        </div>

        {/* Right: Review & Edit Generated Cards / Summary */}
        <div className="lg:col-span-7 flex flex-col gap-4">
          {summaryMarkdown && (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Generated Summary</h2>
                <button
                  type="button"
                  onClick={() => void handleSaveSummaryNote()}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 flex items-center gap-1"
                >
                  <Save className="w-3.5 h-3.5" /> Save Summary to Workspace
                </button>
              </div>
              <pre className="text-xs whitespace-pre-wrap font-sans text-slate-700 bg-slate-50 p-3.5 rounded-xl border border-slate-100">
                {summaryMarkdown}
              </pre>
            </div>
          )}

          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Review &amp; Edit Before Saving ({generatedCards.length} cards)
              </h2>

              <div className="flex items-center gap-2">
                <select
                  value={selectedFolderId}
                  onChange={(e) => setSelectedFolderId(e.target.value)}
                  className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">Root Folder</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={generatedCards.length === 0}
                  onClick={() => void handleSaveDeck()}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" /> Save Deck &amp; Study
                </button>
              </div>
            </div>

            {generatedCards.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">
                Generated cards will appear here for review and editing before saving to your
                Workspace.
              </div>
            ) : (
              <div className="flex flex-col gap-3 max-h-[520px] overflow-y-auto pr-1">
                {generatedCards.map((card, idx) => (
                  <div
                    key={idx}
                    className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/40 flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-700">Card {idx + 1}</span>
                        <span className="uppercase px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-semibold">
                          {card.cardType}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                          {card.difficulty}
                        </span>
                        {card.citation?.pageNumber && (
                          <span className="text-indigo-600">p.{card.citation.pageNumber}</span>
                        )}
                        {card.citation?.timestampSec !== undefined && (
                          <span className="text-indigo-600">
                            @{Math.floor(card.citation.timestampSec)}s
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setGeneratedCards((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <input
                      type="text"
                      value={card.front}
                      onChange={(e) => {
                        const val = e.target.value;
                        setGeneratedCards((prev) =>
                          prev.map((c, i) => (i === idx ? { ...c, front: val } : c))
                        );
                      }}
                      className="w-full px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white"
                    />
                    <textarea
                      rows={2}
                      value={card.back}
                      onChange={(e) => {
                        const val = e.target.value;
                        setGeneratedCards((prev) =>
                          prev.map((c, i) => (i === idx ? { ...c, back: val } : c))
                        );
                      }}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                ))}

                <button
                  type="button"
                  onClick={() =>
                    setGeneratedCards((prev) => [
                      ...prev,
                      {
                        cardType: "qa",
                        front: "New Question?",
                        back: "New Answer",
                        difficulty: "intermediate",
                        language: "en",
                        citation: null,
                      },
                    ])
                  }
                  className="py-2 rounded-xl border border-dashed border-slate-300 text-xs text-slate-500 hover:text-indigo-600 flex items-center justify-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Card
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
