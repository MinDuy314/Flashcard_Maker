export type UserRole = "user" | "demo";

export type LocalEnginePreference = "local-qwen" | "ollama" | "heuristic";

export interface UserPreferences {
  preferredEngine: LocalEnginePreference;
  preferredOllamaModel: string;
  preferredLoraAdapter: string;
  dailyStudyGoal: number;
  timezone: string;
}

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  role: UserRole;
  hasPassword: boolean;
  providers: string[];
  preferences: UserPreferences;
  createdAt: string;
  updatedAt: string;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  isDemo: boolean;
}

// ============================================================================
// Workspace & Knowledge Entities (Local-First IndexedDB)
// ============================================================================

export interface WorkspaceFolder {
  id: string;
  userId: string;
  parentId: string | null;
  name: string;
  color: string;
  icon: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface WorkspacePage {
  id: string;
  userId: string;
  folderId: string | null;
  title: string;
  contentMarkdown: string;
  summaryMarkdown?: string | null;
  tags: string[];
  isFavorite: boolean;
  isPinned: boolean;
  sourceRefId?: string | null;
  linkedDeckIds: string[];
  lastOpenedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export type SourceType =
  | "pdf"
  | "docx"
  | "doc"
  | "pptx"
  | "ppt"
  | "txt"
  | "md"
  | "youtube"
  | "manual";

export interface SourceReference {
  id: string;
  userId: string;
  sourceType: SourceType;
  title: string;
  originalFilename?: string | null;
  sourceUrl?: string | null;
  pageNumber?: number | null;
  youtubeTimestampSec?: number | null;
  sectionHeading?: string | null;
  extractedAt: string;
  mimeType?: string | null;
  fileSizeBytes?: number | null;
  linkedDeckIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ExtractedSegment {
  label?: string;
  pageNumber?: number;
  startSec?: number;
  endSec?: number;
  sectionHeading?: string;
  text: string;
}

export type RetentionStatus =
  | "ephemeral_24h"
  | "retained"
  | "protected"
  | "grace_period"
  | "archived";

export interface TemporaryExtraction {
  id: string;
  userId: string;
  sourceRefId: string;
  extractedText: string;
  segments: ExtractedSegment[];
  createdAt: string;
  expiresAt: string;
  lastAccessedAt: string;
  retentionStatus: RetentionStatus;
  protectedAt?: string | null;
  lastConfirmedAt?: string | null;
  reconfirmDueAt?: string | null;
  graceEndsAt?: string | null;
  archiveId?: string | null;
}

// ============================================================================
// Flashcards & AI Generation
// ============================================================================

export type CardType = "qa" | "definition" | "cloze" | "mcq";
export type DifficultyLevel = "beginner" | "intermediate" | "advanced";

export interface CardCitation {
  sourceRefId?: string;
  sourceTitle?: string;
  pageNumber?: number;
  timestampSec?: number;
  sectionHeading?: string;
  excerpt?: string;
}

export interface CardFSRSState {
  due: string;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  state: 0 | 1 | 2 | 3; // New=0, Learning=1, Review=2, Relearning=3
  lastReview?: string | null;
}

export interface FlashcardDeck {
  id: string;
  userId: string;
  folderId: string | null;
  title: string;
  description: string;
  sourceRefIds: string[];
  tags: string[];
  isFavorite: boolean;
  isPublic: boolean;
  publicSlug?: string | null;
  originDeckId?: string | null;
  originAuthorName?: string | null;
  createdAt: string;
  updatedAt: string;
  lastStudiedAt?: string | null;
}

export interface FlashcardItem {
  id: string;
  deckId: string;
  userId: string;
  cardType: CardType;
  front: string;
  back: string;
  clozeText?: string | null;
  choices?: string[] | null;
  correctChoiceIndex?: number | null;
  difficulty: DifficultyLevel;
  language: string;
  citation?: CardCitation | null;
  fsrs: CardFSRSState;
  mastered: boolean;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// Study Engine & Analytics
// ============================================================================

export type ReviewRating = 1 | 2 | 3 | 4; // Again=1, Hard=2, Good=3, Easy=4

export interface StudySessionRecord {
  id: string;
  userId: string;
  deckId: string | null;
  startedAt: string;
  endedAt?: string | null;
  durationSec: number;
  cardsReviewed: number;
  correctCount: number;
}

export interface ReviewLogRecord {
  id: string;
  userId: string;
  sessionId: string;
  deckId: string;
  cardId: string;
  rating: ReviewRating;
  answerMode: "typed" | "mcq" | "self_rate" | "cloze";
  isCorrect: boolean;
  aiScore?: number | null;
  reviewedAt: string;
  elapsedDays: number;
  scheduledDays: number;
  stateBefore: 0 | 1 | 2 | 3;
  stateAfter: 0 | 1 | 2 | 3;
}

export interface LearningStatsSnapshot {
  dailyStreak: number;
  longestStreak: number;
  accuracyPercent: number;
  cardsDueToday: number;
  totalCards: number;
  masteredCards: number;
  totalStudySeconds: number;
  reviewsToday: number;
  lastStudyDate: string | null;
}

// ============================================================================
// Storage Lifecycle & ZIP Archives
// ============================================================================

export interface ArchivedExportRecord {
  id: string;
  userId: string;
  kind: "protected_auto_archive" | "full_backup";
  title: string;
  filename: string;
  sizeBytes: number;
  checksumSha256: string;
  itemIds: string[];
  verified: boolean;
  blob: Blob;
  createdAt: string;
}

export interface BackupManifest {
  formatVersion: string;
  appName: string;
  exportedAt: string;
  userId: string;
  includesRetainedSourceText: boolean;
  counts: {
    folders: number;
    pages: number;
    sources: number;
    decks: number;
    cards: number;
    studySessions: number;
    reviewLogs: number;
    retainedExtractions: number;
  };
}

// ============================================================================
// Community Library (Server-Persisted Public Decks Only)
// ============================================================================

export interface PublicDeckCardDTO {
  cardType: CardType;
  front: string;
  back: string;
  clozeText?: string | null;
  choices?: string[] | null;
  correctChoiceIndex?: number | null;
  difficulty: DifficultyLevel;
  language: string;
}

export interface PublicDeckDTO {
  id: string;
  slug: string;
  authorUserId: string;
  authorName: string;
  title: string;
  description: string;
  tags: string[];
  cardCount: number;
  cards: PublicDeckCardDTO[];
  originDeckId?: string | null;
  originAuthorName?: string | null;
  copyCount: number;
  createdAt: string;
  updatedAt: string;
}
