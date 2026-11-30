import type {
  FlashcardDeck,
  FlashcardItem,
  WorkspaceFolder,
  WorkspacePage,
} from "@/types";
import { openUserDatabase, resetUserDatabase } from "./indexeddb";
import { DEMO_NAMESPACE, StorageAuthorizationError } from "./namespace";

const DEMO_SEED_KEY = "demo_seeded_v1";

export async function resetDemoWorkspace(
  namespace: string,
  demoUserId: string
): Promise<boolean> {
  if (namespace !== DEMO_NAMESPACE) {
    throw new StorageAuthorizationError(
      "Only the isolated demo_sandbox namespace can be reset as demo data."
    );
  }
  await resetUserDatabase(namespace);
  return ensureDemoWorkspaceSeeded(namespace, demoUserId);
}

export async function ensureDemoWorkspaceSeeded(
  namespace: string,
  demoUserId: string
): Promise<boolean> {
  if (namespace !== DEMO_NAMESPACE) {
    return false;
  }

  const db = await openUserDatabase(namespace);
  const existing = await db.get("meta", DEMO_SEED_KEY);
  if (existing) {
    return false;
  }

  const now = new Date().toISOString();

  const folders: WorkspaceFolder[] = [
    {
      id: "demo-folder-ml",
      userId: demoUserId,
      parentId: null,
      name: "Machine Learning Foundations",
      color: "#4f46e5",
      icon: "brain",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    },
    {
      id: "demo-folder-bio",
      userId: demoUserId,
      parentId: null,
      name: "Cellular Biology",
      color: "#059669",
      icon: "leaf",
      sortOrder: 1,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    },
  ];

  const pages: WorkspacePage[] = [
    {
      id: "demo-page-ml-intro",
      userId: demoUserId,
      folderId: "demo-folder-ml",
      title: "Supervised vs. Unsupervised Learning",
      contentMarkdown: [
        "# Supervised vs. Unsupervised Learning",
        "",
        "- **Supervised Learning**: Models learn a mapping from inputs to labeled outputs (e.g., classification, regression).",
        "- **Unsupervised Learning**: Models discover latent structure or clusters in unlabeled data.",
        "- **Overfitting**: Occurs when a model memorizes training noise and fails to generalize to unseen data.",
      ].join("\n"),
      summaryMarkdown:
        "Core distinction between labeled supervised training, unlabeled pattern discovery, and generalization error (overfitting).",
      tags: ["demo", "machine-learning"],
      isFavorite: true,
      isPinned: true,
      sourceRefId: null,
      linkedDeckIds: ["demo-deck-ml"],
      lastOpenedAt: now,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    },
  ];

  const decks: FlashcardDeck[] = [
    {
      id: "demo-deck-ml",
      userId: demoUserId,
      folderId: "demo-folder-ml",
      title: "Demo: Machine Learning Basics",
      description:
        "Isolated sandbox deck demonstrating local-first storage and spaced repetition.",
      sourceRefIds: [],
      tags: ["demo", "machine-learning"],
      isFavorite: true,
      isPublic: false,
      publicSlug: null,
      originDeckId: null,
      originAuthorName: null,
      createdAt: now,
      updatedAt: now,
      lastStudiedAt: null,
    },
  ];

  const cards: FlashcardItem[] = [
    {
      id: "demo-card-1",
      deckId: "demo-deck-ml",
      userId: demoUserId,
      cardType: "qa",
      front: "What distinguishes supervised learning from unsupervised learning?",
      back: "Supervised learning trains on labeled input-output pairs to predict targets, whereas unsupervised learning discovers hidden patterns or groupings in unlabeled data.",
      difficulty: "beginner",
      language: "en",
      citation: { sectionHeading: "Supervised vs. Unsupervised Learning" },
      fsrs: {
        due: now,
        stability: 0,
        difficulty: 0,
        elapsedDays: 0,
        scheduledDays: 0,
        reps: 0,
        lapses: 0,
        state: 0,
        lastReview: null,
      },
      mastered: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "demo-card-2",
      deckId: "demo-deck-ml",
      userId: demoUserId,
      cardType: "definition",
      front: "Overfitting",
      back: "A modeling error where a statistical model captures noise and random fluctuations in the training data instead of the underlying pattern, hurting test performance.",
      difficulty: "beginner",
      language: "en",
      citation: { sectionHeading: "Supervised vs. Unsupervised Learning" },
      fsrs: {
        due: now,
        stability: 0,
        difficulty: 0,
        elapsedDays: 0,
        scheduledDays: 0,
        reps: 0,
        lapses: 0,
        state: 0,
        lastReview: null,
      },
      mastered: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "demo-card-3",
      deckId: "demo-deck-ml",
      userId: demoUserId,
      cardType: "cloze",
      front: "Fill in the blank: In {{c1::reinforcement learning}}, an agent interacts with an environment to maximize cumulative reward.",
      back: "reinforcement learning",
      clozeText:
        "In {{c1::reinforcement learning}}, an agent interacts with an environment to maximize cumulative reward.",
      difficulty: "intermediate",
      language: "en",
      citation: null,
      fsrs: {
        due: now,
        stability: 0,
        difficulty: 0,
        elapsedDays: 0,
        scheduledDays: 0,
        reps: 0,
        lapses: 0,
        state: 0,
        lastReview: null,
      },
      mastered: false,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const tx = db.transaction(
    ["folders", "pages", "decks", "cards", "meta"],
    "readwrite"
  );
  for (const folder of folders) await tx.objectStore("folders").put(folder);
  for (const page of pages) await tx.objectStore("pages").put(page);
  for (const deck of decks) await tx.objectStore("decks").put(deck);
  for (const card of cards) await tx.objectStore("cards").put(card);
  await tx.objectStore("meta").put({
    key: DEMO_SEED_KEY,
    value: true,
    updatedAt: now,
  });
  await tx.done;

  return true;
}
