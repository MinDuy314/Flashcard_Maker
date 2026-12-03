import crypto from "node:crypto";
import type {
  FlashcardDeck,
  FlashcardItem,
  PublicDeckCardDTO,
  PublicDeckDTO,
} from "@/types";
import { getDbClient } from "@/lib/db/client";
import { ensureDatabaseMigrated } from "@/lib/db/migrations";
import { isDemoModeEnabled } from "@/lib/auth/auth.config";
import { DEMO_COMMUNITY_USER_PREFIX } from "./demoSeeder";

export const AUTO_HIDE_REPORT_THRESHOLD = 3;

export interface CommunityCommentDTO {
  id: string;
  deckId: string;
  userId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

/**
 * Strictly strips all private user data (source references, citations, excerpts,
 * workspace folder IDs, FSRS review state, and emails) before publishing.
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

function makeSlug(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const suffix = crypto.randomBytes(3).toString("hex");
  return `${base || "deck"}-${suffix}`;
}

interface DbPublicDeckRow {
  id: string;
  author_user_id: string;
  author_name: string;
  slug: string;
  title: string;
  description: string;
  tags_json: string;
  cards_json: string;
  card_count: number;
  origin_deck_id: string | null;
  origin_author_name: string | null;
  copy_count: number;
  is_hidden: number;
  created_at: string;
  updated_at: string;
}

function rowToPublicDeck(row: DbPublicDeckRow): PublicDeckDTO {
  return {
    id: row.id,
    slug: row.slug,
    authorUserId: row.author_user_id,
    authorName: row.author_name,
    title: row.title,
    description: row.description,
    tags: JSON.parse(row.tags_json || "[]"),
    cardCount: Number(row.card_count),
    cards: JSON.parse(row.cards_json || "[]"),
    originDeckId: row.origin_deck_id,
    originAuthorName: row.origin_author_name,
    copyCount: Number(row.copy_count),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function publishPublicDeck(input: {
  authorUserId: string;
  authorName: string;
  deck: Pick<
    FlashcardDeck,
    "title" | "description" | "tags" | "originDeckId" | "originAuthorName"
  >;
  cards: PublicDeckCardDTO[];
}): Promise<PublicDeckDTO> {
  await ensureDatabaseMigrated();
  const db = getDbClient();

  const sanitized = sanitizeDeckForPublishing(input.deck, input.cards);
  const id = crypto.randomUUID();
  const slug = makeSlug(sanitized.title);
  const now = new Date().toISOString();

  await db.execute({
    sql: `INSERT INTO public_decks (
            id, author_user_id, author_name, slug, title, description,
            tags_json, cards_json, card_count, origin_deck_id, origin_author_name,
            copy_count, is_hidden, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
    args: [
      id,
      input.authorUserId,
      input.authorName.trim().slice(0, 80) || "Community Learner",
      slug,
      sanitized.title,
      sanitized.description,
      JSON.stringify(sanitized.tags),
      JSON.stringify(sanitized.cards),
      sanitized.cards.length,
      sanitized.originDeckId,
      sanitized.originAuthorName,
      now,
      now,
    ],
  });

  const created = await getPublicDeckBySlug(slug);
  if (!created) throw new Error("Failed to read published deck.");
  return created;
}

export async function listPublicDecks(filters?: {
  query?: string;
  tag?: string;
}): Promise<PublicDeckDTO[]> {
  await ensureDatabaseMigrated();
  const db = getDbClient();
  const demoEnabled = isDemoModeEnabled();
  const res = await db.execute({
    sql: demoEnabled
      ? "SELECT * FROM public_decks WHERE is_hidden = 0 ORDER BY copy_count DESC, created_at DESC LIMIT 100"
      : "SELECT * FROM public_decks WHERE is_hidden = 0 AND author_user_id NOT LIKE ? ORDER BY copy_count DESC, created_at DESC LIMIT 100",
    args: demoEnabled ? [] : [`${DEMO_COMMUNITY_USER_PREFIX}%`],
  });
  const all = (res.rows as unknown as DbPublicDeckRow[]).map(rowToPublicDeck);

  const q = filters?.query?.trim().toLowerCase() || "";
  const tag = filters?.tag?.trim().toLowerCase() || "";

  return all.filter((d) => {
    if (tag && !d.tags.includes(tag)) return false;
    if (q) {
      return (
        d.title.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        d.authorName.toLowerCase().includes(q) ||
        d.tags.some((t) => t.includes(q))
      );
    }
    return true;
  });
}

export async function getPublicDeckBySlug(
  slug: string
): Promise<PublicDeckDTO | null> {
  await ensureDatabaseMigrated();
  const db = getDbClient();
  const demoEnabled = isDemoModeEnabled();
  const res = await db.execute({
    sql: demoEnabled
      ? "SELECT * FROM public_decks WHERE slug = ? AND is_hidden = 0 LIMIT 1"
      : "SELECT * FROM public_decks WHERE slug = ? AND is_hidden = 0 AND author_user_id NOT LIKE ? LIMIT 1",
    args: demoEnabled ? [slug] : [slug, `${DEMO_COMMUNITY_USER_PREFIX}%`],
  });
  const row = res.rows[0] as unknown as DbPublicDeckRow | undefined;
  return row ? rowToPublicDeck(row) : null;
}

export async function deletePublicDeck(
  slug: string,
  requesterUserId: string
): Promise<{ ok: boolean; error?: string; status?: number }> {
  await ensureDatabaseMigrated();
  const db = getDbClient();
  const res = await db.execute({
    sql: "SELECT id, author_user_id FROM public_decks WHERE slug = ? LIMIT 1",
    args: [slug],
  });
  const row = res.rows[0] as unknown as
    | { id: string; author_user_id: string }
    | undefined;
  if (!row) return { ok: false, error: "Deck not found.", status: 404 };
  if (row.author_user_id !== requesterUserId) {
    return {
      ok: false,
      error: "Only the deck author can unpublish this deck.",
      status: 403,
    };
  }
  await db.execute({
    sql: "DELETE FROM public_decks WHERE id = ?",
    args: [row.id],
  });
  return { ok: true };
}

export async function incrementPublicDeckCopy(
  slug: string
): Promise<PublicDeckDTO | null> {
  await ensureDatabaseMigrated();
  const db = getDbClient();
  const demoEnabled = isDemoModeEnabled();
  await db.execute({
    sql: demoEnabled
      ? "UPDATE public_decks SET copy_count = copy_count + 1 WHERE slug = ? AND is_hidden = 0"
      : "UPDATE public_decks SET copy_count = copy_count + 1 WHERE slug = ? AND is_hidden = 0 AND author_user_id NOT LIKE ?",
    args: demoEnabled ? [slug] : [slug, `${DEMO_COMMUNITY_USER_PREFIX}%`],
  });
  return getPublicDeckBySlug(slug);
}

export async function listDeckComments(
  deckId: string
): Promise<CommunityCommentDTO[]> {
  await ensureDatabaseMigrated();
  const db = getDbClient();
  const demoEnabled = isDemoModeEnabled();
  const res = await db.execute({
    sql: demoEnabled
      ? "SELECT * FROM public_deck_comments WHERE deck_id = ? ORDER BY created_at DESC LIMIT 100"
      : "SELECT * FROM public_deck_comments WHERE deck_id = ? AND user_id NOT LIKE ? ORDER BY created_at DESC LIMIT 100",
    args: demoEnabled ? [deckId] : [deckId, `${DEMO_COMMUNITY_USER_PREFIX}%`],
  });
  return res.rows.map((r) => ({
    id: String(r.id),
    deckId: String(r.deck_id),
    userId: String(r.user_id),
    authorName: String(r.author_name),
    body: String(r.body),
    createdAt: String(r.created_at),
  }));
}

export async function addDeckComment(input: {
  deckId: string;
  userId: string;
  authorName: string;
  body: string;
}): Promise<CommunityCommentDTO> {
  await ensureDatabaseMigrated();
  const db = getDbClient();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const cleanBody = input.body.trim().slice(0, 600);

  await db.execute({
    sql: `INSERT INTO public_deck_comments (id, deck_id, user_id, author_name, body, created_at)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [
      id,
      input.deckId,
      input.userId,
      input.authorName.trim().slice(0, 80) || "Learner",
      cleanBody,
      now,
    ],
  });

  return {
    id,
    deckId: input.deckId,
    userId: input.userId,
    authorName: input.authorName.trim().slice(0, 80) || "Learner",
    body: cleanBody,
    createdAt: now,
  };
}

export async function reportPublicDeck(input: {
  deckId: string;
  reporterUserId: string;
  reason: string;
  details?: string;
}): Promise<{ hiddenByModeration: boolean; reportCount: number }> {
  await ensureDatabaseMigrated();
  const db = getDbClient();

  const existing = await db.execute({
    sql: "SELECT id FROM public_deck_reports WHERE deck_id = ? AND reporter_user_id = ? LIMIT 1",
    args: [input.deckId, input.reporterUserId],
  });
  if (existing.rows.length === 0) {
    await db.execute({
      sql: `INSERT INTO public_deck_reports (id, deck_id, reporter_user_id, reason, details, status, created_at)
            VALUES (?, ?, ?, ?, ?, 'open', ?)`,
      args: [
        crypto.randomUUID(),
        input.deckId,
        input.reporterUserId,
        input.reason.trim().slice(0, 120),
        input.details ? input.details.trim().slice(0, 500) : null,
        new Date().toISOString(),
      ],
    });
  }

  const countRes = await db.execute({
    sql: "SELECT COUNT(DISTINCT reporter_user_id) AS cnt FROM public_deck_reports WHERE deck_id = ?",
    args: [input.deckId],
  });
  const reportCount = Number(countRes.rows[0]?.cnt ?? 0);
  const hiddenByModeration = reportCount >= AUTO_HIDE_REPORT_THRESHOLD;
  if (hiddenByModeration) {
    await db.execute({
      sql: "UPDATE public_decks SET is_hidden = 1 WHERE id = ?",
      args: [input.deckId],
    });
  }

  return { hiddenByModeration, reportCount };
}
