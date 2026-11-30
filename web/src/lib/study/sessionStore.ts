import type {
  FlashcardDeck,
  FlashcardItem,
  ReviewLogRecord,
  ReviewRating,
  StudySessionRecord,
} from "@/types";
import { openUserDatabase } from "@/lib/storage/indexeddb";
import { scheduleDeterministicReview } from "./fsrsEngine";

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export interface ContinuousQueueResult {
  dueCards: FlashcardItem[];
  aheadCards: FlashcardItem[];
  totalDeckCards: number;
}

export async function buildContinuousStudyQueue(
  namespace: string,
  options?: { deckId?: string | null; now?: Date }
): Promise<ContinuousQueueResult> {
  const db = await openUserDatabase(namespace);
  const nowIso = (options?.now ?? new Date()).toISOString();

  const allCards = options?.deckId
    ? await db.getAllFromIndex("cards", "by_deck", options.deckId)
    : await db.getAll("cards");

  const dueCards = allCards
    .filter((c) => c.fsrs.due <= nowIso)
    .sort((a, b) => a.fsrs.due.localeCompare(b.fsrs.due));

  const aheadCards = allCards
    .filter((c) => c.fsrs.due > nowIso)
    .sort((a, b) => a.fsrs.due.localeCompare(b.fsrs.due));

  return {
    dueCards,
    aheadCards,
    totalDeckCards: allCards.length,
  };
}

export async function startOrResumeStudySession(
  namespace: string,
  userId: string,
  deckId: string | null,
  now = new Date()
): Promise<StudySessionRecord> {
  const db = await openUserDatabase(namespace);
  const sessions = await db.getAll("studySessions");

  // Resume an open session from the last 2 hours for the same deck scope
  const cutoff = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
  const resumable = sessions
    .filter(
      (s) =>
        s.deckId === deckId &&
        (!s.endedAt || s.endedAt >= cutoff) &&
        s.startedAt >= cutoff
    )
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];

  if (resumable) {
    return resumable;
  }

  const created: StudySessionRecord = {
    id: makeId("sess"),
    userId,
    deckId,
    startedAt: now.toISOString(),
    endedAt: null,
    durationSec: 0,
    cardsReviewed: 0,
    correctCount: 0,
  };
  await db.put("studySessions", created);
  return created;
}

export async function recordCardReview(
  namespace: string,
  userId: string,
  input: {
    sessionId: string;
    cardId: string;
    rating: ReviewRating;
    answerMode: ReviewLogRecord["answerMode"];
    aiScore?: number | null;
    elapsedSeconds?: number;
    now?: Date;
  }
): Promise<{
  updatedCard: FlashcardItem;
  log: ReviewLogRecord;
  session: StudySessionRecord;
}> {
  const db = await openUserDatabase(namespace);
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();

  const card = await db.get("cards", input.cardId);
  if (!card) {
    throw new Error("Card not found.");
  }

  const sched = scheduleDeterministicReview(card.fsrs, input.rating, now);
  const isCorrect = input.rating >= 2;
  const updatedCard: FlashcardItem = {
    ...card,
    fsrs: sched.nextState,
    mastered: sched.nextState.state === 2 && sched.nextState.stability >= 14,
    updatedAt: nowIso,
  };

  const log: ReviewLogRecord = {
    id: makeId("rev"),
    userId,
    sessionId: input.sessionId,
    deckId: card.deckId,
    cardId: card.id,
    rating: input.rating,
    answerMode: input.answerMode,
    isCorrect,
    aiScore: input.aiScore ?? null,
    reviewedAt: nowIso,
    elapsedDays: sched.elapsedDays,
    scheduledDays: sched.scheduledDays,
    stateBefore: sched.stateBefore,
    stateAfter: sched.stateAfter,
  };

  const existingSession = await db.get("studySessions", input.sessionId);
  const session: StudySessionRecord = existingSession
    ? {
        ...existingSession,
        endedAt: nowIso,
        durationSec:
          existingSession.durationSec + Math.max(1, input.elapsedSeconds ?? 5),
        cardsReviewed: existingSession.cardsReviewed + 1,
        correctCount: existingSession.correctCount + (isCorrect ? 1 : 0),
      }
    : {
        id: input.sessionId,
        userId,
        deckId: card.deckId,
        startedAt: nowIso,
        endedAt: nowIso,
        durationSec: Math.max(1, input.elapsedSeconds ?? 5),
        cardsReviewed: 1,
        correctCount: isCorrect ? 1 : 0,
      };

  const deck = await db.get("decks", card.deckId);
  const updatedDeck: FlashcardDeck | null = deck
    ? { ...deck, lastStudiedAt: nowIso, updatedAt: nowIso }
    : null;

  const tx = db.transaction(
    ["cards", "reviewLogs", "studySessions", "decks"],
    "readwrite"
  );
  await tx.objectStore("cards").put(updatedCard);
  await tx.objectStore("reviewLogs").put(log);
  await tx.objectStore("studySessions").put(session);
  if (updatedDeck) {
    await tx.objectStore("decks").put(updatedDeck);
  }
  await tx.done;

  return { updatedCard, log, session };
}
