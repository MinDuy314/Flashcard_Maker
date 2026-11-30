import type { FlashcardDeck, FlashcardItem, PublicDeckCardDTO } from "@/types";

/**
 * Pure client-safe deck sanitizer stripping all private notes, sources,
 * citations, workspace structure, and FSRS review state before publishing.
 */
export function sanitizeDeckForPublishing(
  deck: Pick<
    FlashcardDeck,
    "title" | "description" | "tags" | "originDeckId" | "originAuthorName"
  >,
  cards: Array<
    Pick<
      FlashcardItem,
      | "cardType"
      | "front"
      | "back"
      | "clozeText"
      | "choices"
      | "correctChoiceIndex"
      | "difficulty"
      | "language"
    >
  >
): {
  title: string;
  description: string;
  tags: string[];
  cards: PublicDeckCardDTO[];
  originDeckId: string | null;
  originAuthorName: string | null;
} {
  const cleanCards: PublicDeckCardDTO[] = cards
    .filter((c) => c.front.trim() && c.back.trim())
    .slice(0, 300)
    .map((c) => ({
      cardType: c.cardType,
      front: c.front.trim().slice(0, 1000),
      back: c.back.trim().slice(0, 2000),
      clozeText: c.clozeText ? c.clozeText.trim().slice(0, 1200) : null,
      choices: Array.isArray(c.choices)
        ? c.choices.map((ch) => ch.trim().slice(0, 300))
        : null,
      correctChoiceIndex:
        typeof c.correctChoiceIndex === "number" ? c.correctChoiceIndex : null,
      difficulty: c.difficulty,
      language: (c.language || "en").slice(0, 20),
    }));

  if (cleanCards.length === 0) {
    throw new Error("Cannot publish an empty deck.");
  }

  return {
    title: deck.title.trim().slice(0, 140),
    description: (deck.description || "").trim().slice(0, 500),
    tags: Array.from(
      new Set(
        (deck.tags || [])
          .map((t) => t.trim().toLowerCase())
          .filter(Boolean)
          .slice(0, 10)
      )
    ),
    cards: cleanCards,
    originDeckId: deck.originDeckId ?? null,
    originAuthorName: deck.originAuthorName ?? null,
  };
}
