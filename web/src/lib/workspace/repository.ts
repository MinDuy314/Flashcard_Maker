import type {
  CardType,
  DifficultyLevel,
  FlashcardDeck,
  FlashcardItem,
  LearningStatsSnapshot,
  SourceReference,
  StudySessionRecord,
  WorkspaceFolder,
  WorkspacePage,
} from "@/types";
import { openUserDatabase } from "@/lib/storage/indexeddb";

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

export function createInitialFSRSState(now = nowIso()) {
  return {
    due: now,
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    state: 0 as const,
    lastReview: null,
  };
}

// ============================================================================
// Folders
// ============================================================================

export async function listFolders(namespace: string): Promise<WorkspaceFolder[]> {
  const db = await openUserDatabase(namespace);
  const all = await db.getAll("folders");
  return all
    .filter((f) => !f.deletedAt)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

export async function createFolder(
  namespace: string,
  userId: string,
  input: {
    name: string;
    parentId?: string | null;
    color?: string;
    icon?: string;
  }
): Promise<WorkspaceFolder> {
  const name = input.name.trim();
  if (!name) throw new Error("Folder name cannot be empty.");

  const db = await openUserDatabase(namespace);
  const existing = await listFolders(namespace);

  if (input.parentId) {
    const parentExists = existing.some((f) => f.id === input.parentId);
    if (!parentExists) {
      throw new Error("Parent folder does not exist.");
    }
  }

  const ts = nowIso();
  const folder: WorkspaceFolder = {
    id: makeId("fld"),
    userId,
    parentId: input.parentId ?? null,
    name: name.slice(0, 80),
    color: input.color || "#4f46e5",
    icon: input.icon || "folder",
    sortOrder: existing.length,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: null,
  };
  await db.put("folders", folder);
  return folder;
}

export async function updateFolder(
  namespace: string,
  folderId: string,
  updates: { name?: string; parentId?: string | null; color?: string; icon?: string }
): Promise<WorkspaceFolder> {
  const db = await openUserDatabase(namespace);
  const existing = await db.get("folders", folderId);
  if (!existing || existing.deletedAt) {
    throw new Error("Folder not found.");
  }

  if (updates.parentId === folderId) {
    throw new Error("A folder cannot be its own parent.");
  }

  // Prevent cycles when moving folder
  if (updates.parentId !== undefined && updates.parentId !== null) {
    const all = await listFolders(namespace);
    let cursor: string | null = updates.parentId;
    while (cursor) {
      if (cursor === folderId) {
        throw new Error("Cannot move a folder inside one of its descendants.");
      }
      const parent = all.find((f) => f.id === cursor);
      cursor = parent?.parentId ?? null;
    }
  }

  const updated: WorkspaceFolder = {
    ...existing,
    name: updates.name !== undefined ? updates.name.trim().slice(0, 80) || existing.name : existing.name,
    parentId: updates.parentId !== undefined ? updates.parentId : existing.parentId,
    color: updates.color ?? existing.color,
    icon: updates.icon ?? existing.icon,
    updatedAt: nowIso(),
  };
  await db.put("folders", updated);
  return updated;
}

export async function deleteFolder(
  namespace: string,
  folderId: string
): Promise<void> {
  const db = await openUserDatabase(namespace);
  const allFolders = await listFolders(namespace);

  // Collect folder and all descendant folder IDs
  const toDelete = new Set<string>([folderId]);
  let added = true;
  while (added) {
    added = false;
    for (const f of allFolders) {
      if (f.parentId && toDelete.has(f.parentId) && !toDelete.has(f.id)) {
        toDelete.add(f.id);
        added = true;
      }
    }
  }

  const ts = nowIso();
  const tx = db.transaction(["folders", "pages", "decks"], "readwrite");
  for (const id of toDelete) {
    const folder = await tx.objectStore("folders").get(id);
    if (folder) {
      await tx.objectStore("folders").put({ ...folder, deletedAt: ts, updatedAt: ts });
    }
  }

  // Move pages & decks in deleted folders to root (preserve user learning materials!)
  const allPages = await tx.objectStore("pages").getAll();
  for (const page of allPages) {
    if (page.folderId && toDelete.has(page.folderId)) {
      await tx.objectStore("pages").put({ ...page, folderId: null, updatedAt: ts });
    }
  }

  const allDecks = await tx.objectStore("decks").getAll();
  for (const deck of allDecks) {
    if (deck.folderId && toDelete.has(deck.folderId)) {
      await tx.objectStore("decks").put({ ...deck, folderId: null, updatedAt: ts });
    }
  }

  await tx.done;
}

// ============================================================================
// Pages & Notes
// ============================================================================

export async function listPages(namespace: string): Promise<WorkspacePage[]> {
  const db = await openUserDatabase(namespace);
  const all = await db.getAll("pages");
  return all
    .filter((p) => !p.deletedAt)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getPage(
  namespace: string,
  pageId: string
): Promise<WorkspacePage | null> {
  const db = await openUserDatabase(namespace);
  const page = await db.get("pages", pageId);
  if (!page || page.deletedAt) return null;
  return page;
}

export async function createPage(
  namespace: string,
  userId: string,
  input: {
    title: string;
    folderId?: string | null;
    contentMarkdown?: string;
    summaryMarkdown?: string | null;
    tags?: string[];
    sourceRefId?: string | null;
    linkedDeckIds?: string[];
    isFavorite?: boolean;
    isPinned?: boolean;
  }
): Promise<WorkspacePage> {
  const db = await openUserDatabase(namespace);
  const ts = nowIso();
  const page: WorkspacePage = {
    id: makeId("page"),
    userId,
    folderId: input.folderId ?? null,
    title: input.title.trim().slice(0, 160) || "Untitled Note",
    contentMarkdown: input.contentMarkdown ?? "",
    summaryMarkdown: input.summaryMarkdown ?? null,
    tags: normalizeTags(input.tags ?? []),
    isFavorite: Boolean(input.isFavorite),
    isPinned: Boolean(input.isPinned),
    sourceRefId: input.sourceRefId ?? null,
    linkedDeckIds: input.linkedDeckIds ?? [],
    lastOpenedAt: ts,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: null,
  };
  await db.put("pages", page);
  return page;
}

export async function updatePage(
  namespace: string,
  pageId: string,
  updates: Partial<
    Pick<
      WorkspacePage,
      | "title"
      | "folderId"
      | "contentMarkdown"
      | "summaryMarkdown"
      | "tags"
      | "isFavorite"
      | "isPinned"
      | "sourceRefId"
      | "linkedDeckIds"
      | "lastOpenedAt"
    >
  >
): Promise<WorkspacePage> {
  const db = await openUserDatabase(namespace);
  const existing = await db.get("pages", pageId);
  if (!existing || existing.deletedAt) {
    throw new Error("Page not found.");
  }

  const updated: WorkspacePage = {
    ...existing,
    ...updates,
    title:
      updates.title !== undefined
        ? updates.title.trim().slice(0, 160) || existing.title
        : existing.title,
    tags: updates.tags !== undefined ? normalizeTags(updates.tags) : existing.tags,
    updatedAt: nowIso(),
  };
  await db.put("pages", updated);
  return updated;
}

export async function markPageOpened(
  namespace: string,
  pageId: string
): Promise<WorkspacePage | null> {
  const db = await openUserDatabase(namespace);
  const existing = await db.get("pages", pageId);
  if (!existing || existing.deletedAt) return null;
  const updated: WorkspacePage = {
    ...existing,
    lastOpenedAt: nowIso(),
  };
  await db.put("pages", updated);
  return updated;
}

export async function deletePage(namespace: string, pageId: string): Promise<void> {
  const db = await openUserDatabase(namespace);
  await db.delete("pages", pageId);
}

// ============================================================================
// Decks, Cards & Source Linking
// ============================================================================

export async function listDecks(namespace: string): Promise<FlashcardDeck[]> {
  const db = await openUserDatabase(namespace);
  const all = await db.getAll("decks");
  return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function listCardsForDeck(
  namespace: string,
  deckId: string
): Promise<FlashcardItem[]> {
  const db = await openUserDatabase(namespace);
  return db.getAllFromIndex("cards", "by_deck", deckId);
}

export async function listAllCards(namespace: string): Promise<FlashcardItem[]> {
  const db = await openUserDatabase(namespace);
  return db.getAll("cards");
}

export async function createDeckWithCards(
  namespace: string,
  userId: string,
  input: {
    title: string;
    description?: string;
    folderId?: string | null;
    tags?: string[];
    sourceRefIds?: string[];
    originDeckId?: string | null;
    originAuthorName?: string | null;
    cards?: Array<{
      front: string;
      back: string;
      cardType?: CardType;
      clozeText?: string | null;
      choices?: string[] | null;
      correctChoiceIndex?: number | null;
      difficulty?: DifficultyLevel;
      language?: string;
      citation?: FlashcardItem["citation"];
    }>;
  }
): Promise<{ deck: FlashcardDeck; cards: FlashcardItem[] }> {
  const db = await openUserDatabase(namespace);
  const ts = nowIso();
  const deckId = makeId("deck");

  const deck: FlashcardDeck = {
    id: deckId,
    userId,
    folderId: input.folderId ?? null,
    title: input.title.trim().slice(0, 140) || "Untitled Deck",
    description: (input.description ?? "").trim().slice(0, 500),
    sourceRefIds: Array.from(new Set(input.sourceRefIds ?? [])),
    tags: normalizeTags(input.tags ?? []),
    isFavorite: false,
    isPublic: false,
    publicSlug: null,
    originDeckId: input.originDeckId ?? null,
    originAuthorName: input.originAuthorName ?? null,
    createdAt: ts,
    updatedAt: ts,
    lastStudiedAt: null,
  };

  const cards: FlashcardItem[] = (input.cards ?? []).map((c) => ({
    id: makeId("card"),
    deckId,
    userId,
    cardType: c.cardType ?? "qa",
    front: c.front.trim(),
    back: c.back.trim(),
    clozeText: c.clozeText ?? null,
    choices: c.choices ?? null,
    correctChoiceIndex: c.correctChoiceIndex ?? null,
    difficulty: c.difficulty ?? "intermediate",
    language: c.language ?? "en",
    citation: c.citation ?? null,
    fsrs: createInitialFSRSState(ts),
    mastered: false,
    createdAt: ts,
    updatedAt: ts,
  }));

  const tx = db.transaction(["decks", "cards", "sources"], "readwrite");
  await tx.objectStore("decks").put(deck);
  for (const card of cards) {
    await tx.objectStore("cards").put(card);
  }
  for (const sourceId of deck.sourceRefIds) {
    const src = await tx.objectStore("sources").get(sourceId);
    if (src) {
      const nextLinked = Array.from(new Set([...src.linkedDeckIds, deckId]));
      await tx.objectStore("sources").put({ ...src, linkedDeckIds: nextLinked, updatedAt: ts });
    }
  }
  await tx.done;

  return { deck, cards };
}

export async function updateDeck(
  namespace: string,
  deckId: string,
  updates: Partial<
    Pick<
      FlashcardDeck,
      | "title"
      | "description"
      | "folderId"
      | "tags"
      | "isFavorite"
      | "sourceRefIds"
      | "lastStudiedAt"
    >
  >
): Promise<FlashcardDeck> {
  const db = await openUserDatabase(namespace);
  const existing = await db.get("decks", deckId);
  if (!existing) throw new Error("Deck not found.");

  const updated: FlashcardDeck = {
    ...existing,
    ...updates,
    title:
      updates.title !== undefined
        ? updates.title.trim().slice(0, 140) || existing.title
        : existing.title,
    tags: updates.tags !== undefined ? normalizeTags(updates.tags) : existing.tags,
    updatedAt: nowIso(),
  };
  await db.put("decks", updated);
  return updated;
}

export async function upsertCard(
  namespace: string,
  userId: string,
  deckId: string,
  cardInput: Partial<FlashcardItem> & { front: string; back: string }
): Promise<FlashcardItem> {
  const db = await openUserDatabase(namespace);
  const ts = nowIso();
  const existing = cardInput.id ? await db.get("cards", cardInput.id) : undefined;

  const item: FlashcardItem = existing
    ? {
        ...existing,
        ...cardInput,
        front: cardInput.front.trim(),
        back: cardInput.back.trim(),
        updatedAt: ts,
      }
    : {
        id: cardInput.id || makeId("card"),
        deckId,
        userId,
        cardType: cardInput.cardType ?? "qa",
        front: cardInput.front.trim(),
        back: cardInput.back.trim(),
        clozeText: cardInput.clozeText ?? null,
        choices: cardInput.choices ?? null,
        correctChoiceIndex: cardInput.correctChoiceIndex ?? null,
        difficulty: cardInput.difficulty ?? "intermediate",
        language: cardInput.language ?? "en",
        citation: cardInput.citation ?? null,
        fsrs: cardInput.fsrs ?? createInitialFSRSState(ts),
        mastered: Boolean(cardInput.mastered),
        createdAt: ts,
        updatedAt: ts,
      };

  await db.put("cards", item);
  const deck = await db.get("decks", deckId);
  if (deck) {
    await db.put("decks", { ...deck, updatedAt: ts });
  }
  return item;
}

export async function deleteCard(namespace: string, cardId: string): Promise<void> {
  const db = await openUserDatabase(namespace);
  const existing = await db.get("cards", cardId);
  await db.delete("cards", cardId);
  if (existing) {
    const deck = await db.get("decks", existing.deckId);
    if (deck) {
      await db.put("decks", { ...deck, updatedAt: nowIso() });
    }
  }
}

export async function deleteDeck(namespace: string, deckId: string): Promise<void> {
  const db = await openUserDatabase(namespace);
  const cards = await listCardsForDeck(namespace, deckId);
  const tx = db.transaction(["decks", "cards", "pages", "sources"], "readwrite");
  await tx.objectStore("decks").delete(deckId);
  for (const c of cards) {
    await tx.objectStore("cards").delete(c.id);
  }
  const pages = await tx.objectStore("pages").getAll();
  for (const p of pages) {
    if (p.linkedDeckIds.includes(deckId)) {
      await tx.objectStore("pages").put({
        ...p,
        linkedDeckIds: p.linkedDeckIds.filter((id) => id !== deckId),
      });
    }
  }
  const sources = await tx.objectStore("sources").getAll();
  for (const s of sources) {
    if (s.linkedDeckIds.includes(deckId)) {
      await tx.objectStore("sources").put({
        ...s,
        linkedDeckIds: s.linkedDeckIds.filter((id) => id !== deckId),
      });
    }
  }
  await tx.done;
}

export async function linkPageAndDeck(
  namespace: string,
  pageId: string,
  deckId: string
): Promise<void> {
  const db = await openUserDatabase(namespace);
  const page = await db.get("pages", pageId);
  const deck = await db.get("decks", deckId);
  if (!page || !deck) return;

  const ts = nowIso();
  const nextLinked = Array.from(new Set([...page.linkedDeckIds, deckId]));
  await db.put("pages", { ...page, linkedDeckIds: nextLinked, updatedAt: ts });

  if (page.sourceRefId && !deck.sourceRefIds.includes(page.sourceRefId)) {
    await db.put("decks", {
      ...deck,
      sourceRefIds: [...deck.sourceRefIds, page.sourceRefId],
      updatedAt: ts,
    });
  }
}

// ============================================================================
// Sources
// ============================================================================

export async function listSources(namespace: string): Promise<SourceReference[]> {
  const db = await openUserDatabase(namespace);
  const all = await db.getAll("sources");
  return all.sort((a, b) => b.extractedAt.localeCompare(a.extractedAt));
}

// ============================================================================
// Global Search
// ============================================================================

export interface GlobalSearchResults {
  folders: WorkspaceFolder[];
  pages: WorkspacePage[];
  decks: FlashcardDeck[];
  cards: FlashcardItem[];
  sources: SourceReference[];
}

export async function globalWorkspaceSearch(
  namespace: string,
  rawQuery: string,
  tagFilter?: string | null
): Promise<GlobalSearchResults> {
  const q = rawQuery.trim().toLowerCase();
  const tag = tagFilter?.trim().toLowerCase() || null;

  const [folders, pages, decks, cards, sources] = await Promise.all([
    listFolders(namespace),
    listPages(namespace),
    listDecks(namespace),
    listAllCards(namespace),
    listSources(namespace),
  ]);

  const matchesQuery = (fields: Array<string | null | undefined>) => {
    if (!q) return true;
    return fields.some((f) => (f || "").toLowerCase().includes(q));
  };

  return {
    folders: folders.filter((f) => !tag && matchesQuery([f.name])),
    pages: pages.filter(
      (p) =>
        (!tag || p.tags.includes(tag)) &&
        matchesQuery([p.title, p.contentMarkdown, p.summaryMarkdown, p.tags.join(" ")])
    ),
    decks: decks.filter(
      (d) =>
        (!tag || d.tags.includes(tag)) &&
        matchesQuery([d.title, d.description, d.tags.join(" ")])
    ),
    cards: cards.filter(
      (c) =>
        !tag &&
        matchesQuery([c.front, c.back, c.citation?.sectionHeading, c.citation?.sourceTitle])
    ),
    sources: sources.filter(
      (s) => !tag && matchesQuery([s.title, s.originalFilename, s.sourceUrl, s.sectionHeading])
    ),
  };
}

// ============================================================================
// Dashboard & Real Learning Progress
// ============================================================================

export function getLocalDateKey(isoTimestamp: string, timezone = "UTC"): string {
  try {
    const dt = new Date(isoTimestamp);
    if (Number.isNaN(dt.getTime())) return "";
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(dt);
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    return y && m && d ? `${y}-${m}-${d}` : dt.toISOString().slice(0, 10);
  } catch {
    return new Date(isoTimestamp).toISOString().slice(0, 10);
  }
}

function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function computeStreaksFromDates(
  dateKeys: Iterable<string>,
  todayKey: string
): { currentStreak: number; longestStreak: number } {
  const uniqueSorted = Array.from(new Set(dateKeys)).filter(Boolean).sort();
  if (uniqueSorted.length === 0) {
    return { currentStreak: 0, longestStreak: 0 };
  }

  let longest = 1;
  let run = 1;
  for (let i = 1; i < uniqueSorted.length; i++) {
    if (addDaysToDateKey(uniqueSorted[i - 1], 1) === uniqueSorted[i]) {
      run += 1;
      if (run > longest) longest = run;
    } else {
      run = 1;
    }
  }

  const dateSet = new Set(uniqueSorted);
  let anchor = todayKey;
  if (!dateSet.has(anchor)) {
    const yesterday = addDaysToDateKey(todayKey, -1);
    if (!dateSet.has(yesterday)) {
      return { currentStreak: 0, longestStreak: longest };
    }
    anchor = yesterday;
  }

  let current = 0;
  let cursor = anchor;
  while (dateSet.has(cursor)) {
    current += 1;
    cursor = addDaysToDateKey(cursor, -1);
  }

  return { currentStreak: current, longestStreak: Math.max(longest, current) };
}

export interface WorkspaceDashboardData {
  folders: WorkspaceFolder[];
  pages: WorkspacePage[];
  decks: FlashcardDeck[];
  cards: FlashcardItem[];
  sources: SourceReference[];
  recentPages: WorkspacePage[];
  favoritePages: WorkspacePage[];
  favoriteDecks: FlashcardDeck[];
  recentSessions: StudySessionRecord[];
  allTags: string[];
  dueCountByDeck: Record<string, number>;
  cardCountByDeck: Record<string, number>;
  stats: LearningStatsSnapshot;
}

export async function computeWorkspaceDashboard(
  namespace: string,
  timezone = "UTC",
  nowDate = new Date()
): Promise<WorkspaceDashboardData> {
  const db = await openUserDatabase(namespace);
  const [folders, pages, decks, cards, sources, sessions, logs] =
    await Promise.all([
      listFolders(namespace),
      listPages(namespace),
      listDecks(namespace),
      listAllCards(namespace),
      listSources(namespace),
      db.getAll("studySessions"),
      db.getAll("reviewLogs"),
    ]);

  const nowIsoStr = nowDate.toISOString();
  const todayKey = getLocalDateKey(nowIsoStr, timezone);

  const dueCountByDeck: Record<string, number> = {};
  const cardCountByDeck: Record<string, number> = {};
  let cardsDueToday = 0;
  let masteredCards = 0;

  for (const c of cards) {
    cardCountByDeck[c.deckId] = (cardCountByDeck[c.deckId] || 0) + 1;
    if (c.mastered) masteredCards += 1;
    if (c.fsrs.due <= nowIsoStr) {
      cardsDueToday += 1;
      dueCountByDeck[c.deckId] = (dueCountByDeck[c.deckId] || 0) + 1;
    }
  }

  const reviewDates = logs.map((l) => getLocalDateKey(l.reviewedAt, timezone));
  const { currentStreak, longestStreak } = computeStreaksFromDates(
    reviewDates,
    todayKey
  );
  const reviewsToday = reviewDates.filter((d) => d === todayKey).length;
  const correctLogs = logs.filter((l) => l.isCorrect).length;
  const accuracyPercent =
    logs.length > 0 ? Math.round((correctLogs / logs.length) * 100) : 0;
  const totalStudySeconds = sessions.reduce(
    (sum, s) => sum + (s.durationSec || 0),
    0
  );
  const lastStudyDate =
    logs.length > 0
      ? [...logs].sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt))[0]
          .reviewedAt
      : null;

  const recentPages = [...pages]
    .filter((p) => Boolean(p.lastOpenedAt))
    .sort((a, b) =>
      (b.lastOpenedAt || "").localeCompare(a.lastOpenedAt || "")
    )
    .slice(0, 6);

  const favoritePages = pages.filter((p) => p.isFavorite || p.isPinned);
  const favoriteDecks = decks.filter((d) => d.isFavorite);
  const recentSessions = [...sessions]
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, 5);

  const tagSet = new Set<string>();
  for (const p of pages) for (const t of p.tags) tagSet.add(t);
  for (const d of decks) for (const t of d.tags) tagSet.add(t);

  return {
    folders,
    pages,
    decks,
    cards,
    sources,
    recentPages,
    favoritePages,
    favoriteDecks,
    recentSessions,
    allTags: Array.from(tagSet).sort(),
    dueCountByDeck,
    cardCountByDeck,
    stats: {
      dailyStreak: currentStreak,
      longestStreak,
      accuracyPercent,
      cardsDueToday,
      totalCards: cards.length,
      masteredCards,
      totalStudySeconds,
      reviewsToday,
      lastStudyDate,
    },
  };
}

export function normalizeTags(tags: string[]): string[] {
  return Array.from(
    new Set(
      tags
        .map((t) => t.trim().toLowerCase())
        .filter((t) => t.length > 0)
        .slice(0, 20)
    )
  );
}
