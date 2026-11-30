import type {
  FlashcardDeck,
  FlashcardItem,
  ReviewLogRecord,
  StudySessionRecord,
} from "@/types";
import { openUserDatabase } from "@/lib/storage/indexeddb";
import {
  computeStreaksFromDates,
  getLocalDateKey,
} from "@/lib/workspace/repository";
import { estimateDeckMastery } from "@/lib/study/fsrsEngine";

export interface DailyActivityPoint {
  dateKey: string;
  reviews: number;
  correct: number;
  accuracyPercent: number | null;
  studySeconds: number;
}

export interface DeckAnalyticsSummary {
  deckId: string;
  title: string;
  totalCards: number;
  dueCards: number;
  matureCount: number;
  learningCount: number;
  newCount: number;
  estimatedMasteryPercent: number;
  totalReviews: number;
  accuracyPercent: number | null;
}

export interface LearningAnalyticsReport {
  dailyStreak: number;
  longestStreak: number;
  totalReviews: number;
  overallAccuracyPercent: number | null;
  totalStudySeconds: number;
  cardsDueNow: number;
  totalCards: number;
  stateBreakdown: {
    newCards: number;
    learningCards: number;
    reviewCards: number;
    relearningCards: number;
  };
  dailySeries: DailyActivityPoint[];
  deckSummaries: DeckAnalyticsSummary[];
}

export function buildAnalyticsReport(
  input: {
    decks: FlashcardDeck[];
    cards: FlashcardItem[];
    sessions: StudySessionRecord[];
    logs: ReviewLogRecord[];
  },
  options?: { days?: number; timezone?: string; now?: Date }
): LearningAnalyticsReport {
  const days = options?.days ?? 14;
  const tz = options?.timezone ?? "UTC";
  const now = options?.now ?? new Date();
  const nowIso = now.toISOString();
  const todayKey = getLocalDateKey(nowIso, tz);

  // Build ordered date keys for the last N days
  const [y, m, d] = todayKey.split("-").map(Number);
  const dateKeys: string[] = [];
  for (let offset = days - 1; offset >= 0; offset--) {
    const dt = new Date(Date.UTC(y, m - 1, d - offset));
    dateKeys.push(dt.toISOString().slice(0, 10));
  }

  const dailyMap = new Map<string, DailyActivityPoint>(
    dateKeys.map((k) => [
      k,
      { dateKey: k, reviews: 0, correct: 0, accuracyPercent: null, studySeconds: 0 },
    ])
  );

  const allReviewDates: string[] = [];
  let correctTotal = 0;

  for (const log of input.logs) {
    if (log.isCorrect) correctTotal += 1;
    const dk = getLocalDateKey(log.reviewedAt, tz);
    allReviewDates.push(dk);
    const bucket = dailyMap.get(dk);
    if (bucket) {
      bucket.reviews += 1;
      if (log.isCorrect) bucket.correct += 1;
    }
  }

  let totalStudySeconds = 0;
  for (const sess of input.sessions) {
    totalStudySeconds += sess.durationSec || 0;
    const dk = getLocalDateKey(sess.startedAt, tz);
    const bucket = dailyMap.get(dk);
    if (bucket) {
      bucket.studySeconds += sess.durationSec || 0;
    }
  }

  const dailySeries = Array.from(dailyMap.values()).map((pt) => ({
    ...pt,
    accuracyPercent:
      pt.reviews > 0 ? Math.round((pt.correct / pt.reviews) * 100) : null,
  }));

  const { currentStreak, longestStreak } = computeStreaksFromDates(
    allReviewDates,
    todayKey
  );

  const stateBreakdown = {
    newCards: 0,
    learningCards: 0,
    reviewCards: 0,
    relearningCards: 0,
  };
  let cardsDueNow = 0;

  for (const c of input.cards) {
    if (c.fsrs.due <= nowIso) cardsDueNow += 1;
    switch (c.fsrs.state) {
      case 0:
        stateBreakdown.newCards += 1;
        break;
      case 1:
        stateBreakdown.learningCards += 1;
        break;
      case 2:
        stateBreakdown.reviewCards += 1;
        break;
      case 3:
        stateBreakdown.relearningCards += 1;
        break;
    }
  }

  const deckSummaries: DeckAnalyticsSummary[] = input.decks.map((deck) => {
    const deckCards = input.cards.filter((c) => c.deckId === deck.id);
    const deckLogs = input.logs.filter((l) => l.deckId === deck.id);
    const deckCorrect = deckLogs.filter((l) => l.isCorrect).length;
    const mastery = estimateDeckMastery(deckCards);

    return {
      deckId: deck.id,
      title: deck.title,
      totalCards: deckCards.length,
      dueCards: deckCards.filter((c) => c.fsrs.due <= nowIso).length,
      matureCount: mastery.matureCount,
      learningCount: mastery.learningCount,
      newCount: mastery.newCount,
      estimatedMasteryPercent: mastery.estimatedMasteryPercent,
      totalReviews: deckLogs.length,
      accuracyPercent:
        deckLogs.length > 0
          ? Math.round((deckCorrect / deckLogs.length) * 100)
          : null,
    };
  });

  return {
    dailyStreak: currentStreak,
    longestStreak,
    totalReviews: input.logs.length,
    overallAccuracyPercent:
      input.logs.length > 0
        ? Math.round((correctTotal / input.logs.length) * 100)
        : null,
    totalStudySeconds,
    cardsDueNow,
    totalCards: input.cards.length,
    stateBreakdown,
    dailySeries,
    deckSummaries,
  };
}

export async function loadUserAnalytics(
  namespace: string,
  days = 14,
  timezone = "UTC"
): Promise<LearningAnalyticsReport> {
  const db = await openUserDatabase(namespace);
  const [decks, cards, sessions, logs] = await Promise.all([
    db.getAll("decks"),
    db.getAll("cards"),
    db.getAll("studySessions"),
    db.getAll("reviewLogs"),
  ]);

  return buildAnalyticsReport({ decks, cards, sessions, logs }, { days, timezone });
}
