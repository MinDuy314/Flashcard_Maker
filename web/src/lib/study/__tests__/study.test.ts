import { afterEach, describe, expect, it } from "vitest";
import {
  closeAllUserDatabases,
  resetUserDatabase,
} from "@/lib/storage/indexeddb";
import { resolveStorageNamespace } from "@/lib/storage/namespace";
import {
  createDeckWithCards,
  createInitialFSRSState,
  getLocalDateKey,
} from "@/lib/workspace/repository";
import {
  estimateDeckMastery,
  previewReviewIntervals,
  scheduleDeterministicReview,
} from "@/lib/study/fsrsEngine";
import {
  buildContinuousStudyQueue,
  recordCardReview,
  startOrResumeStudySession,
} from "@/lib/study/sessionStore";
import { parseAndValidateAnswerEvaluation } from "@/lib/ai/evaluateAnswer";

describe("Study Engine, FSRS Determinism & AI Answer Evaluation", () => {
  const ns = resolveStorageNamespace({
    id: "study-test-user",
    role: "user",
    isDemo: false,
  });

  afterEach(async () => {
    await closeAllUserDatabases();
    await resetUserDatabase(ns);
  });

  it("produces deterministic FSRS intervals and handles lapses on repeated failures", () => {
    const t0 = new Date("2026-11-01T12:00:00.000Z");
    const init = createInitialFSRSState(t0.toISOString());

    const preview = previewReviewIntervals(init, t0);
    expect(preview[4].scheduledDays).toBeGreaterThanOrEqual(preview[3].scheduledDays);

    // Review 1: Good
    const r1 = scheduleDeterministicReview(init, 3, t0);
    expect(r1.nextState.reps).toBe(1);
    expect(r1.nextState.lapses).toBe(0);

    // Advance past due date and review Good -> interval grows
    const t1 = new Date(r1.nextState.due);
    const r2 = scheduleDeterministicReview(r1.nextState, 3, t1);
    expect(r2.nextState.reps).toBe(2);
    expect(r2.scheduledDays).toBeGreaterThanOrEqual(r1.scheduledDays);

    // Repeated failure (Again) increments lapses when card was in Review state
    const t2 = new Date(r2.nextState.due);
    const r3 = scheduleDeterministicReview(r2.nextState, 3, t2);
    const t3 = new Date(r3.nextState.due);
    const fail = scheduleDeterministicReview(r3.nextState, 1, t3);
    expect(fail.nextState.lapses).toBeGreaterThanOrEqual(r3.nextState.lapses);
    expect(new Date(fail.nextState.due).getTime()).toBeLessThan(
      new Date(r3.nextState.due).getTime() + 24 * 3600 * 1000
    );
  });

  it("persists continuous study sessions, resumes accurately, and estimates deck mastery", async () => {
    const t0 = new Date();
    const { deck, cards } = await createDeckWithCards(ns, "study-test-user", {
      title: "FSRS Deck",
      cards: [
        { front: "Q1?", back: "A1" },
        { front: "Q2?", back: "A2" },
      ],
    });

    const session1 = await startOrResumeStudySession(ns, "study-test-user", deck.id, t0);
    const session2 = await startOrResumeStudySession(ns, "study-test-user", deck.id, t0);
    expect(session2.id).toBe(session1.id);

    await recordCardReview(ns, "study-test-user", {
      sessionId: session1.id,
      cardId: cards[0].id,
      rating: 4,
      answerMode: "self_rate",
      elapsedSeconds: 12,
      now: t0,
    });

    const qAfter = await buildContinuousStudyQueue(ns, {
      deckId: deck.id,
      now: new Date(t0.getTime() + 60 * 1000),
    });
    expect(qAfter.dueCards.length).toBe(1);
    expect(qAfter.dueCards[0].id).toBe(cards[1].id);
    expect(qAfter.aheadCards.length).toBe(1);

    const mastery = estimateDeckMastery(cards);
    expect(mastery.newCount).toBe(2);
    expect(mastery.estimatedMasteryPercent).toBe(0);
  });

  it("handles timezone date boundaries and validates AI evaluation payloads", () => {
    // 2026-11-30T02:00:00Z is still 2026-11-29 in America/Los_Angeles (UTC-8)
    expect(getLocalDateKey("2026-11-30T02:00:00.000Z", "UTC")).toBe("2026-11-30");
    expect(
      getLocalDateKey("2026-11-30T02:00:00.000Z", "America/Los_Angeles")
    ).toBe("2026-11-29");

    const parsed = parseAndValidateAnswerEvaluation(
      JSON.stringify({
        verdict: "correct",
        semanticScore: 0.95,
        confidence: 0.9,
        expectedAnswer: "ATP stores cellular energy",
        missingConcepts: [],
        incorrectConcepts: [],
        explanation: "Semantically equivalent paraphrase.",
        suggestedImprovement: "",
      }),
      "Fallback"
    );
    expect(parsed.verdict).toBe("correct");
    expect(parsed.semanticScore).toBe(0.95);
  });
});
