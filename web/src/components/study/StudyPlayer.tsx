"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import type {
  FlashcardDeck,
  FlashcardItem,
  ReviewRating,
  SessionUser,
  StudySessionRecord,
} from "@/types";
import type { ValidatedAnswerEvaluation } from "@/lib/ai/schemas";
import { resolveStorageNamespace } from "@/lib/storage/namespace";
import { ensureDemoWorkspaceSeeded } from "@/lib/storage/demoSeeder";
import { listAllCards, listDecks } from "@/lib/workspace/repository";
import {
  estimateDeckMastery,
  previewReviewIntervals,
} from "@/lib/study/fsrsEngine";
import {
  buildContinuousStudyQueue,
  recordCardReview,
  startOrResumeStudySession,
} from "@/lib/study/sessionStore";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Clock,
  Cpu,
  Eye,
  GraduationCap,
  HelpCircle,
  Send,
  Sparkles,
} from "lucide-react";

interface StudyPlayerProps {
  user: SessionUser;
}

type InteractionMode = "self_rate" | "typed" | "mcq" | "cloze";

function renderClozePrompt(clozeText: string, revealed: boolean): string {
  return clozeText.replace(/\{\{c\d+::(.*?)\}\}/g, (_, answer) =>
    revealed ? `[${answer}]` : "[ ... ]"
  );
}

export function StudyPlayer({ user }: StudyPlayerProps) {
  const searchParams = useSearchParams();
  const initialDeckId = searchParams.get("deckId");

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

  const [decks, setDecks] = useState<FlashcardDeck[]>([]);
  const [selectedDeckId, setSelectedDeckId] = useState<string>(initialDeckId || "");
  const [queue, setQueue] = useState<FlashcardItem[]>([]);
  const [aheadQueue, setAheadQueue] = useState<FlashcardItem[]>([]);
  const [allDeckCards, setAllDeckCards] = useState<FlashcardItem[]>([]);
  const [studySession, setStudySession] = useState<StudySessionRecord | null>(null);

  const [practiceAhead, setPracticeAhead] = useState(false);
  const [interactionMode, setInteractionMode] = useState<InteractionMode>("self_rate");
  const [revealed, setRevealed] = useState(false);

  // Typed / Cloze / MCQ interaction state
  const [typedAnswer, setTypedAnswer] = useState("");
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [aiEngine, setAiEngine] = useState<"local-qwen" | "ollama">("local-qwen");
  const [evaluation, setEvaluation] = useState<ValidatedAnswerEvaluation | null>(null);
  const [evalUncertain, setEvalUncertain] = useState(false);
  const [evalNotice, setEvalNotice] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const cardShownAtRef = useRef<number>(Date.now());

  const loadStudyState = useCallback(async () => {
    if (activeUser.isDemo) {
      await ensureDemoWorkspaceSeeded(namespace, activeUser.id);
    }
    const deckIdParam = selectedDeckId || null;
    const [deckList, q, sess, allCards] = await Promise.all([
      listDecks(namespace),
      buildContinuousStudyQueue(namespace, { deckId: deckIdParam }),
      startOrResumeStudySession(namespace, activeUser.id, deckIdParam),
      listAllCards(namespace),
    ]);

    setDecks(deckList);
    setQueue(q.dueCards);
    setAheadQueue(q.aheadCards);
    setAllDeckCards(
      deckIdParam ? allCards.filter((c) => c.deckId === deckIdParam) : allCards
    );
    setStudySession(sess);
    cardShownAtRef.current = Date.now();
  }, [activeUser.id, activeUser.isDemo, namespace, selectedDeckId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadStudyState()
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadStudyState]);

  const activeList = practiceAhead ? [...queue, ...aheadQueue] : queue;
  const currentCard = activeList[0] || null;

  // Automatically align default interaction mode to cardType when card changes
  useEffect(() => {
    if (!currentCard) return;
    setRevealed(false);
    setTypedAnswer("");
    setSelectedChoice(null);
    setEvaluation(null);
    setEvalUncertain(false);
    setEvalNotice(null);
    cardShownAtRef.current = Date.now();

    if (currentCard.cardType === "mcq" && currentCard.choices?.length) {
      setInteractionMode("mcq");
    } else if (currentCard.cardType === "cloze") {
      setInteractionMode("cloze");
    } else {
      setInteractionMode((prev) =>
        prev === "mcq" || prev === "cloze" ? "self_rate" : prev
      );
    }
  }, [currentCard]);

  const intervalPreviews = useMemo(() => {
    if (!currentCard) return null;
    return previewReviewIntervals(currentCard.fsrs, new Date());
  }, [currentCard]);

  const mastery = useMemo(
    () => estimateDeckMastery(allDeckCards),
    [allDeckCards]
  );

  const handleEvaluateTyped = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentCard || !typedAnswer.trim()) return;

    // Cloze exact/normalized comparison locally first
    if (interactionMode === "cloze") {
      setRevealed(true);
      const normUser = typedAnswer.trim().toLowerCase();
      const normRef = currentCard.back.trim().toLowerCase();
      const exact = normUser === normRef;
      setEvaluation({
        verdict: exact ? "correct" : "partial",
        semanticScore: exact ? 1 : 0.4,
        confidence: exact ? 1 : 0.7,
        expectedAnswer: currentCard.back,
        missingConcepts: exact ? [] : [currentCard.back],
        incorrectConcepts: [],
        explanation: exact
          ? "Matches the expected cloze term."
          : "Compare your typed answer with the expected cloze answer.",
        suggestedImprovement: "",
      });
      return;
    }

    setEvaluating(true);
    setEvalNotice(null);
    setEvaluation(null);

    try {
      const res = await fetch("/api/ai/evaluate-answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: currentCard.front,
          referenceAnswer: currentCard.back,
          userAnswer: typedAnswer,
          engine: aiEngine,
        }),
      });
      const rawText = await res.text();
      let data: {
        error?: string;
        evaluation?: ValidatedAnswerEvaluation;
        isUncertain?: boolean;
      } = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = {};
      }

      if (!res.ok || !data.evaluation) {
        setRevealed(true);
        setEvalNotice(
          data.error ||
            (res.status === 504
              ? "Local AI evaluator timed out (HTTP 504). Please compare with the expected answer and self-rate."
              : `Local AI grading is unavailable (HTTP ${res.status}). Compare with the expected answer and self-rate below.`)
        );
        return;
      }

      setRevealed(true);
      setEvaluation(data.evaluation);
      setEvalUncertain(Boolean(data.isUncertain));
    } catch {
      setRevealed(true);
      setEvalNotice(
        "Unable to reach local AI evaluator. Please compare with the expected answer and self-rate."
      );
    } finally {
      setEvaluating(false);
    }
  };

  const handleRateCard = async (rating: ReviewRating) => {
    if (!currentCard || !studySession) return;
    const elapsedSec = Math.max(
      1,
      Math.round((Date.now() - cardShownAtRef.current) / 1000)
    );

    const res = await recordCardReview(namespace, activeUser.id, {
      sessionId: studySession.id,
      cardId: currentCard.id,
      rating,
      answerMode: interactionMode,
      aiScore: evaluation?.semanticScore ?? null,
      elapsedSeconds: elapsedSec,
    });

    setStudySession(res.session);
    // If rated Again (1), keep card in session queue at the end so user practices continuously until recalled
    if (rating === 1) {
      setQueue((prev) => [...prev.slice(1), res.updatedCard]);
    } else {
      setQueue((prev) => prev.filter((c) => c.id !== currentCard.id));
      setAheadQueue((prev) => prev.filter((c) => c.id !== currentCard.id));
    }
    setAllDeckCards((prev) =>
      prev.map((c) => (c.id === res.updatedCard.id ? res.updatedCard : c))
    );
  };

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12 text-sm text-slate-500">
        Loading your FSRS study queue...
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 flex flex-col gap-6">
      {/* Header & Deck Filter */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <GraduationCap className="w-6 h-6 text-indigo-600" />
            Adaptive Continuous Study
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Deterministic FSRS spaced repetition with optional local AI semantic feedback.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={selectedDeckId}
            onChange={(e) => setSelectedDeckId(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-medium"
          >
            <option value="">All Due Cards ({queue.length})</option>
            {decks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title}
              </option>
            ))}
          </select>

          <select
            value={aiEngine}
            onChange={(e) => setAiEngine(e.target.value as "local-qwen" | "ollama")}
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white"
            title="Local AI evaluator engine"
          >
            <option value="local-qwen">Eval: Local Qwen</option>
            <option value="ollama">Eval: Local Ollama</option>
          </select>
        </div>
      </div>

      {/* Session Telemetry & Estimated Mastery */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <span className="text-slate-400 block">Due Queue</span>
          <strong className="text-lg text-indigo-700">{queue.length}</strong>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <span className="text-slate-400 block">Session Reviewed</span>
          <strong className="text-lg text-slate-900">
            {studySession?.cardsReviewed || 0}
          </strong>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <span className="text-slate-400 block">Session Accuracy</span>
          <strong className="text-lg text-emerald-700">
            {studySession && studySession.cardsReviewed > 0
              ? `${Math.round(
                  (studySession.correctCount / studySession.cardsReviewed) * 100
                )}%`
              : "—"}
          </strong>
        </div>
        <div
          className="bg-white rounded-xl border border-slate-200 p-3"
          title={mastery.methodologyNote}
        >
          <span className="text-slate-400 flex items-center gap-1">
            Est. Mastery <HelpCircle className="w-3 h-3" />
          </span>
          <strong className="text-lg text-slate-900">
            {mastery.estimatedMasteryPercent}%
          </strong>
        </div>
      </div>

      {/* Empty / Completed Due Queue State */}
      {!currentCard ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center shadow-sm flex flex-col items-center gap-3">
          <CheckCircle2 className="w-10 h-10 text-emerald-500" />
          <h2 className="text-lg font-bold text-slate-900">
            {allDeckCards.length === 0
              ? "No flashcards in this selection yet"
              : "All due cards caught up!"}
          </h2>
          <p className="text-xs text-slate-500 max-w-md">
            {allDeckCards.length === 0
              ? "Create a deck in your Workspace or extract flashcards from documents in Ingest."
              : `You have ${aheadQueue.length} scheduled card(s) coming due later.`}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
            {aheadQueue.length > 0 && (
              <button
                type="button"
                onClick={() => setPracticeAhead(true)}
                className="px-4 py-2 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700"
              >
                Practice Ahead ({aheadQueue.length} cards)
              </button>
            )}
            <Link
              href="/workspace"
              className="px-4 py-2 rounded-xl text-xs font-medium border border-slate-200 text-slate-700 hover:bg-slate-50"
            >
              Back to Workspace
            </Link>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm flex flex-col gap-5">
          {/* Card Header & Answer Mode Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2 text-xs">
              <span className="uppercase font-semibold px-2 py-0.5 rounded bg-indigo-50 text-indigo-700">
                {currentCard.cardType}
              </span>
              <span className="text-slate-400">
                Reps: {currentCard.fsrs.reps} • Stability:{" "}
                {currentCard.fsrs.stability.toFixed(1)}d
              </span>
              {currentCard.citation?.pageNumber && (
                <span className="text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                  p.{currentCard.citation.pageNumber}
                </span>
              )}
              {currentCard.citation?.timestampSec !== undefined && (
                <span className="text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                  @{Math.floor(currentCard.citation.timestampSec)}s
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg text-[11px] font-medium">
              {(["self_rate", "typed"] as InteractionMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setInteractionMode(m)}
                  className={`px-2.5 py-1 rounded-md ${
                    interactionMode === m
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600"
                  }`}
                >
                  {m === "self_rate" ? "Reveal & Self-Rate" : "Typed + Local AI Eval"}
                </button>
              ))}
              {currentCard.cardType === "mcq" && currentCard.choices?.length && (
                <button
                  type="button"
                  onClick={() => setInteractionMode("mcq")}
                  className={`px-2.5 py-1 rounded-md ${
                    interactionMode === "mcq"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600"
                  }`}
                >
                  MCQ
                </button>
              )}
              {currentCard.cardType === "cloze" && (
                <button
                  type="button"
                  onClick={() => setInteractionMode("cloze")}
                  className={`px-2.5 py-1 rounded-md ${
                    interactionMode === "cloze"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600"
                  }`}
                >
                  Cloze
                </button>
              )}
            </div>
          </div>

          {/* Prompt */}
          <div className="py-4">
            <p className="text-lg font-semibold text-slate-900 text-center leading-relaxed">
              {currentCard.cardType === "cloze"
                ? renderClozePrompt(
                    currentCard.clozeText || currentCard.front,
                    revealed
                  )
                : currentCard.front}
            </p>
          </div>

          {/* Interaction Area */}
          {interactionMode === "mcq" && currentCard.choices?.length && (
            <div className="grid grid-cols-1 gap-2">
              {currentCard.choices.map((choice, idx) => {
                const isSelected = selectedChoice === idx;
                const isCorrectChoice = currentCard.correctChoiceIndex === idx;
                let style = "border-slate-200 bg-white hover:bg-slate-50 text-slate-800";
                if (revealed) {
                  if (isCorrectChoice) {
                    style = "border-emerald-400 bg-emerald-50 text-emerald-900 font-semibold";
                  } else if (isSelected) {
                    style = "border-red-300 bg-red-50 text-red-800";
                  }
                }
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={revealed}
                    onClick={() => {
                      setSelectedChoice(idx);
                      setRevealed(true);
                    }}
                    className={`p-3 rounded-xl border text-left text-xs transition-colors ${style}`}
                  >
                    {choice}
                  </button>
                );
              })}
            </div>
          )}

          {(interactionMode === "typed" || interactionMode === "cloze") && (
            <form onSubmit={handleEvaluateTyped} className="flex flex-col gap-2.5">
              <textarea
                rows={3}
                value={typedAnswer}
                onChange={(e) => setTypedAnswer(e.target.value)}
                placeholder={
                  interactionMode === "cloze"
                    ? "Type the missing term..."
                    : "Type your answer from memory (semantic equivalence supported via local AI)..."
                }
                className="w-full p-3 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setRevealed(true)}
                  className="text-xs text-slate-500 hover:text-slate-800 flex items-center gap-1"
                >
                  <Eye className="w-3.5 h-3.5" /> Skip &amp; Reveal Answer
                </button>
                <button
                  type="submit"
                  disabled={evaluating || !typedAnswer.trim()}
                  className="px-4 py-2 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1.5"
                >
                  {interactionMode === "typed" ? (
                    <Cpu className="w-3.5 h-3.5" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  {evaluating
                    ? "Evaluating locally..."
                    : interactionMode === "typed"
                      ? "Check with Local AI"
                      : "Check Cloze"}
                </button>
              </div>
            </form>
          )}

          {interactionMode === "self_rate" && !revealed && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setRevealed(true)}
                className="px-6 py-3 rounded-xl text-sm font-medium bg-slate-900 text-white hover:bg-slate-800 flex items-center gap-2"
              >
                <Eye className="w-4 h-4" /> Reveal Answer
              </button>
            </div>
          )}

          {/* Formative AI Evaluation Feedback */}
          {evalNotice && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{evalNotice}</span>
            </div>
          )}

          {evaluation && (
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 flex flex-col gap-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-indigo-600" />
                  <span className="font-bold uppercase text-slate-900">
                    Verdict: {evaluation.verdict}
                  </span>
                  <span className="text-slate-500">
                    (Score: {Math.round(evaluation.semanticScore * 100)}%, Confidence:{" "}
                    {Math.round(evaluation.confidence * 100)}%)
                  </span>
                </div>
                {evalUncertain && (
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-medium">
                    Low confidence — verify &amp; self-rate
                  </span>
                )}
              </div>
              <p className="text-slate-700">{evaluation.explanation}</p>
              {evaluation.missingConcepts.length > 0 && (
                <p className="text-amber-800">
                  <strong>Missing concepts:</strong> {evaluation.missingConcepts.join(", ")}
                </p>
              )}
              {evaluation.incorrectConcepts.length > 0 && (
                <p className="text-red-700">
                  <strong>Incorrect concepts:</strong> {evaluation.incorrectConcepts.join(", ")}
                </p>
              )}
              {evaluation.suggestedImprovement && (
                <p className="text-indigo-800">
                  <strong>Tip:</strong> {evaluation.suggestedImprovement}
                </p>
              )}
            </div>
          )}

          {/* Reference Answer + Deterministic FSRS Rating Buttons */}
          {revealed && (
            <div className="flex flex-col gap-4 pt-3 border-t border-slate-100">
              <div className="p-4 rounded-xl bg-slate-900 text-white">
                <span className="text-[11px] uppercase tracking-wider text-slate-400 block mb-1">
                  Reference Answer
                </span>
                <p className="text-sm leading-relaxed text-slate-100">
                  {currentCard.back}
                </p>
              </div>

              {intervalPreviews && (
                <div>
                  <span className="text-[11px] text-slate-500 flex items-center gap-1 mb-2">
                    <Clock className="w-3 h-3" />
                    Rate your recall (deterministic FSRS scheduling):
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(
                      [
                        { r: 1 as ReviewRating, label: "Again", cls: "border-red-200 bg-red-50 text-red-800 hover:bg-red-100" },
                        { r: 2 as ReviewRating, label: "Hard", cls: "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100" },
                        { r: 3 as ReviewRating, label: "Good", cls: "border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100" },
                        { r: 4 as ReviewRating, label: "Easy", cls: "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100" },
                      ] as const
                    ).map((btn) => (
                      <button
                        key={btn.r}
                        type="button"
                        onClick={() => void handleRateCard(btn.r)}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-semibold flex flex-col items-center gap-0.5 transition-colors ${btn.cls}`}
                      >
                        <span>{btn.label}</span>
                        <span className="text-[11px] font-normal opacity-80">
                          {intervalPreviews[btn.r].label}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
        <BookOpen className="w-3.5 h-3.5" />
        <span>{mastery.methodologyNote}</span>
      </div>
    </div>
  );
}
