import { describe, expect, it } from "vitest";
import { buildAnalyticsReport } from "@/lib/analytics/metrics";
import { createInitialFSRSState } from "@/lib/workspace/repository";

describe("Learning Analytics Real-History Aggregation", () => {
  it("reports null accuracy and zero reviews when history is empty", () => {
    const report = buildAnalyticsReport({
      decks: [],
      cards: [],
      sessions: [],
      logs: [],
    });
    expect(report.totalReviews).toBe(0);
    expect(report.overallAccuracyPercent).toBeNull();
    expect(report.dailyStreak).toBe(0);
    expect(report.dailySeries.every((d) => d.accuracyPercent === null)).toBe(true);
  });

  it("computes daily buckets, accuracy, FSRS states, and deck mastery from real logs", () => {
    const now = new Date("2026-11-30T15:00:00.000Z");
    const matureFsrs = {
      ...createInitialFSRSState(now.toISOString()),
      due: "2026-12-20T00:00:00.000Z",
      stability: 20,
      reps: 4,
      state: 2 as const,
    };
    const dueFsrs = createInitialFSRSState("2026-11-29T00:00:00.000Z");

    const report = buildAnalyticsReport(
      {
        decks: [
          {
            id: "d1",
            userId: "u1",
            folderId: null,
            title: "ML Deck",
            description: "",
            sourceRefIds: [],
            tags: [],
            isFavorite: false,
            isPublic: false,
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
          },
        ],
        cards: [
          {
            id: "c1",
            deckId: "d1",
            userId: "u1",
            cardType: "qa",
            front: "Q1",
            back: "A1",
            difficulty: "beginner",
            language: "en",
            fsrs: matureFsrs,
            mastered: true,
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
          },
          {
            id: "c2",
            deckId: "d1",
            userId: "u1",
            cardType: "qa",
            front: "Q2",
            back: "A2",
            difficulty: "beginner",
            language: "en",
            fsrs: dueFsrs,
            mastered: false,
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
          },
        ],
        sessions: [
          {
            id: "s1",
            userId: "u1",
            deckId: "d1",
            startedAt: "2026-11-30T14:00:00.000Z",
            endedAt: "2026-11-30T14:05:00.000Z",
            durationSec: 300,
            cardsReviewed: 2,
            correctCount: 1,
          },
        ],
        logs: [
          {
            id: "l1",
            userId: "u1",
            sessionId: "s1",
            deckId: "d1",
            cardId: "c1",
            rating: 3,
            answerMode: "self_rate",
            isCorrect: true,
            reviewedAt: "2026-11-30T14:01:00.000Z",
            elapsedDays: 0,
            scheduledDays: 1,
            stateBefore: 0,
            stateAfter: 2,
          },
          {
            id: "l2",
            userId: "u1",
            sessionId: "s1",
            deckId: "d1",
            cardId: "c2",
            rating: 1,
            answerMode: "self_rate",
            isCorrect: false,
            reviewedAt: "2026-11-30T14:02:00.000Z",
            elapsedDays: 0,
            scheduledDays: 0,
            stateBefore: 0,
            stateAfter: 1,
          },
        ],
      },
      { days: 14, timezone: "UTC", now }
    );

    expect(report.totalReviews).toBe(2);
    expect(report.overallAccuracyPercent).toBe(50);
    expect(report.dailyStreak).toBe(1);
    expect(report.totalStudySeconds).toBe(300);
    expect(report.cardsDueNow).toBe(1);
    expect(report.stateBreakdown.reviewCards).toBe(1);
    expect(report.stateBreakdown.newCards).toBe(1);
    expect(report.deckSummaries[0].estimatedMasteryPercent).toBe(50);
  });
});
