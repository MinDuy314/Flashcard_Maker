import {
  createEmptyCard,
  fsrs,
  generatorParameters,
  Rating,
  State,
  type Card,
  type Grade,
} from "ts-fsrs";
import type { CardFSRSState, FlashcardItem, ReviewRating } from "@/types";

const DETERMINISTIC_PARAMS = generatorParameters({
  request_retention: 0.9,
  maximum_interval: 36500,
  enable_fuzz: false,
  enable_short_term: true,
});

const scheduler = fsrs(DETERMINISTIC_PARAMS);

function ratingToGrade(rating: ReviewRating): Grade {
  switch (rating) {
    case 1:
      return Rating.Again;
    case 2:
      return Rating.Hard;
    case 3:
      return Rating.Good;
    case 4:
      return Rating.Easy;
  }
}

export function toTsFsrsCard(state: CardFSRSState, now = new Date()): Card {
  const empty = createEmptyCard(now);
  return {
    ...empty,
    due: new Date(state.due),
    stability: state.stability,
    difficulty: state.difficulty,
    elapsed_days: state.elapsedDays,
    scheduled_days: state.scheduledDays,
    reps: state.reps,
    lapses: state.lapses,
    state: state.state as State,
    last_review: state.lastReview ? new Date(state.lastReview) : undefined,
  };
}

export function fromTsFsrsCard(card: Card): CardFSRSState {
  return {
    due: card.due.toISOString(),
    stability: Number(card.stability.toFixed(4)),
    difficulty: Number(card.difficulty.toFixed(4)),
    elapsedDays: card.elapsed_days,
    scheduledDays: card.scheduled_days,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state as 0 | 1 | 2 | 3,
    lastReview: card.last_review ? card.last_review.toISOString() : null,
  };
}

export function formatIntervalLabel(due: Date, now: Date): string {
  const diffMs = Math.max(0, due.getTime() - now.getTime());
  const mins = Math.round(diffMs / 60000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo`;
  return `${(days / 365).toFixed(1)}y`;
}

export function previewReviewIntervals(
  state: CardFSRSState,
  now = new Date()
): Record<ReviewRating, { label: string; scheduledDays: number; dueIso: string }> {
  const card = toTsFsrsCard(state, now);
  const preview = scheduler.repeat(card, now);
  const out = {} as Record<
    ReviewRating,
    { label: string; scheduledDays: number; dueIso: string }
  >;

  for (const r of [1, 2, 3, 4] as ReviewRating[]) {
    const grade = ratingToGrade(r);
    const nextCard = preview[grade].card;
    out[r] = {
      label: formatIntervalLabel(nextCard.due, now),
      scheduledDays: nextCard.scheduled_days,
      dueIso: nextCard.due.toISOString(),
    };
  }
  return out;
}

export function scheduleDeterministicReview(
  state: CardFSRSState,
  rating: ReviewRating,
  now = new Date()
): {
  nextState: CardFSRSState;
  elapsedDays: number;
  scheduledDays: number;
  stateBefore: 0 | 1 | 2 | 3;
  stateAfter: 0 | 1 | 2 | 3;
} {
  const card = toTsFsrsCard(state, now);
  const grade = ratingToGrade(rating);
  const outcome = scheduler.next(card, now, grade);

  return {
    nextState: fromTsFsrsCard(outcome.card),
    elapsedDays: outcome.log.elapsed_days,
    scheduledDays: outcome.log.scheduled_days,
    stateBefore: state.state,
    stateAfter: outcome.card.state as 0 | 1 | 2 | 3,
  };
}

export interface DeckMasteryEstimate {
  estimatedMasteryPercent: number;
  matureCount: number;
  learningCount: number;
  newCount: number;
  methodologyNote: string;
}

/**
 * Estimates deck mastery from deterministic FSRS stability and review state.
 * Clearly labeled as an estimate rather than a measured exam score.
 */
export function estimateDeckMastery(cards: FlashcardItem[]): DeckMasteryEstimate {
  if (cards.length === 0) {
    return {
      estimatedMasteryPercent: 0,
      matureCount: 0,
      learningCount: 0,
      newCount: 0,
      methodologyNote: "No cards in deck.",
    };
  }

  let scoreSum = 0;
  let matureCount = 0;
  let learningCount = 0;
  let newCount = 0;

  for (const c of cards) {
    if (c.fsrs.state === 0 && c.fsrs.reps === 0 && !c.mastered) {
      newCount += 1;
      continue;
    }
    const isMature =
      c.mastered || (c.fsrs.state === 2 && c.fsrs.stability >= 14 && c.fsrs.reps >= 2);
    if (isMature) {
      matureCount += 1;
      scoreSum += 1;
    } else {
      learningCount += 1;
      const stabilityFactor = Math.min(0.85, Math.max(0.25, c.fsrs.stability / 14));
      scoreSum += stabilityFactor;
    }
  }

  return {
    estimatedMasteryPercent: Math.round((scoreSum / cards.length) * 100),
    matureCount,
    learningCount,
    newCount,
    methodologyNote:
      "Estimated from FSRS memory stability (≥14 days in Review state counts as mature) and self-marked mastery.",
  };
}
