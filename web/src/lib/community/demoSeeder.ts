import type { Client } from "@libsql/client";
import type { PublicDeckCardDTO } from "@/types";
import { isDemoModeEnabled } from "@/lib/auth/auth.config";
import { DEFAULT_USER_PREFERENCES } from "@/lib/auth/users";
import { getDbClient } from "@/lib/db/client";
import { ensureDatabaseMigrated } from "@/lib/db/migrations";

export const DEMO_COMMUNITY_USER_PREFIX = "demo-community-";
export const DEMO_COMMUNITY_EMAIL_DOMAIN = "@demo.flashcard-platform.test";
export const DEMO_PUBLIC_DECK_PREFIX = "demo-public-deck-";

export function isDemoCommunityUserId(userId: string): boolean {
  return userId.startsWith(DEMO_COMMUNITY_USER_PREFIX);
}

interface DemoAuthorSeed {
  id: string;
  email: string;
  name: string;
}

interface DemoPublicDeckSeed {
  id: string;
  slug: string;
  authorId: string;
  title: string;
  description: string;
  tags: string[];
  copyCount: number;
  createdAt: string;
  cards: PublicDeckCardDTO[];
}

interface DemoCommentSeed {
  id: string;
  deckId: string;
  userId: string;
  body: string;
  createdAt: string;
}

const DEMO_AUTHORS: DemoAuthorSeed[] = [
  {
    id: `${DEMO_COMMUNITY_USER_PREFIX}elena`,
    email: `elena.vance${DEMO_COMMUNITY_EMAIL_DOMAIN}`,
    name: "Dr. Elena Vance",
  },
  {
    id: `${DEMO_COMMUNITY_USER_PREFIX}marcus`,
    email: `marcus.chen${DEMO_COMMUNITY_EMAIL_DOMAIN}`,
    name: "Marcus Chen",
  },
  {
    id: `${DEMO_COMMUNITY_USER_PREFIX}sofia`,
    email: `sofia.alvarez${DEMO_COMMUNITY_EMAIL_DOMAIN}`,
    name: "Sofia Alvarez",
  },
  {
    id: `${DEMO_COMMUNITY_USER_PREFIX}kenji`,
    email: `kenji.takahashi${DEMO_COMMUNITY_EMAIL_DOMAIN}`,
    name: "Kenji Takahashi",
  },
  {
    id: `${DEMO_COMMUNITY_USER_PREFIX}priya`,
    email: `priya.nair${DEMO_COMMUNITY_EMAIL_DOMAIN}`,
    name: "Priya Nair",
  },
];

const DEMO_PUBLIC_DECKS: DemoPublicDeckSeed[] = [
  {
    id: `${DEMO_PUBLIC_DECK_PREFIX}transformers`,
    slug: "transformer-architecture-attention",
    authorId: `${DEMO_COMMUNITY_USER_PREFIX}marcus`,
    title: "Transformer Architecture & Attention Mechanics",
    description:
      "Scaled dot-product attention, multi-head projections, positional encodings, and decoder masking for modern LLMs.",
    tags: ["machine-learning", "deep-learning", "nlp"],
    copyCount: 64,
    createdAt: "2026-11-12T09:15:00.000Z",
    cards: [
      {
        cardType: "qa",
        front: "Why does scaled dot-product attention divide QK^T by sqrt(d_k)?",
        back: "Dividing by sqrt(d_k) keeps dot-product variance near 1 as key dimension d_k grows, preventing softmax from saturating into regions with tiny gradients.",
        difficulty: "intermediate",
        language: "en",
      },
      {
        cardType: "definition",
        front: "Multi-Head Attention",
        back: "Running attention in parallel across multiple learned linear projections (heads) so the model can jointly attend to information from different representation subspaces and positions.",
        difficulty: "intermediate",
        language: "en",
      },
      {
        cardType: "cloze",
        front: "Fill in the blank: Causal self-attention applies a {{c1::look-ahead mask}} so token i cannot attend to positions greater than i.",
        back: "look-ahead mask",
        clozeText:
          "Causal self-attention applies a {{c1::look-ahead mask}} so token i cannot attend to positions greater than i.",
        difficulty: "beginner",
        language: "en",
      },
      {
        cardType: "mcq",
        front: "Which normalization layer is most commonly placed before sublayers (Pre-LN) in modern decoder-only Transformers?",
        back: "RMSNorm (or Pre-LayerNorm) applied before attention and feed-forward blocks stabilizes gradient flow in deep models.",
        choices: [
          "BatchNorm across the sequence dimension",
          "Pre-LayerNorm / RMSNorm before sublayers",
          "GroupNorm after token embedding only",
          "L1 weight normalization on output logits",
        ],
        correctChoiceIndex: 1,
        difficulty: "advanced",
        language: "en",
      },
      {
        cardType: "qa",
        front: "What role does the KV cache play during autoregressive token generation?",
        back: "It stores previously computed key and value tensors for past tokens so each decoding step only projects the newest token instead of recomputing the entire prefix.",
        difficulty: "intermediate",
        language: "en",
      },
    ],
  },
  {
    id: `${DEMO_PUBLIC_DECK_PREFIX}spaced-retrieval`,
    slug: "cognitive-science-spaced-retrieval",
    authorId: `${DEMO_COMMUNITY_USER_PREFIX}sofia`,
    title: "Cognitive Science of Spaced Retrieval",
    description:
      "Evidence-based memory principles: spacing effect, testing effect, desirable difficulties, and FSRS stability.",
    tags: ["psychology", "spaced-repetition", "study-skills"],
    copyCount: 53,
    createdAt: "2026-11-15T14:30:00.000Z",
    cards: [
      {
        cardType: "definition",
        front: "Testing Effect (Retrieval Practice)",
        back: "The finding that actively recalling information from memory strengthens long-term retention significantly more than passive rereading or highlighting.",
        difficulty: "beginner",
        language: "en",
      },
      {
        cardType: "qa",
        front: "How should inter-study interval (ISI) scale when preparing for a longer retention interval?",
        back: "Optimal inter-study intervals increase as the target retention interval increases (roughly 10–20% of the desired retention horizon for simple verbal recall).",
        difficulty: "intermediate",
        language: "en",
      },
      {
        cardType: "cloze",
        front: "Fill in the blank: In FSRS, {{c1::memory stability}} represents the interval in days for recall probability to fall from 100% to 90%.",
        back: "memory stability",
        clozeText:
          "In FSRS, {{c1::memory stability}} represents the interval in days for recall probability to fall from 100% to 90%.",
        difficulty: "intermediate",
        language: "en",
      },
      {
        cardType: "qa",
        front: "Why does elaborated formative feedback outperform simple right/wrong verification?",
        back: "Task-specific feedback identifies missing or confused concepts and models the target explanation, helping learners repair mental models instead of guessing.",
        difficulty: "intermediate",
        language: "en",
      },
    ],
  },
  {
    id: `${DEMO_PUBLIC_DECK_PREFIX}cellular-respiration`,
    slug: "cellular-respiration-atp-pathways",
    authorId: `${DEMO_COMMUNITY_USER_PREFIX}elena`,
    title: "Cellular Respiration & ATP Pathways",
    description:
      "Glycolysis, pyruvate oxidation, citric acid cycle, oxidative phosphorylation, and chemiosmosis checkpoints.",
    tags: ["biochemistry", "medicine", "cell-bio"],
    copyCount: 48,
    createdAt: "2026-11-18T11:00:00.000Z",
    cards: [
      {
        cardType: "qa",
        front: "Where does glycolysis occur, and does it require molecular oxygen?",
        back: "Glycolysis takes place in the cytosol and is anaerobic—it proceeds with or without oxygen.",
        difficulty: "beginner",
        language: "en",
      },
      {
        cardType: "mcq",
        front: "Which molecule acts as the terminal electron acceptor in the mitochondrial electron transport chain?",
        back: "Molecular oxygen (O2) accepts electrons at Complex IV and combines with protons to form water.",
        choices: ["NAD+", "Pyruvate", "Molecular oxygen (O2)", "Cytochrome c"],
        correctChoiceIndex: 2,
        difficulty: "beginner",
        language: "en",
      },
      {
        cardType: "cloze",
        front: "Fill in the blank: The enzyme {{c1::phosphofructokinase-1}} catalyzes the main committed, rate-limiting step of glycolysis.",
        back: "phosphofructokinase-1",
        clozeText:
          "The enzyme {{c1::phosphofructokinase-1}} catalyzes the main committed, rate-limiting step of glycolysis.",
        difficulty: "intermediate",
        language: "en",
      },
      {
        cardType: "definition",
        front: "Chemiosmosis",
        back: "The coupling of proton flow down an electrochemical gradient across the inner mitochondrial membrane through ATP synthase to drive ATP synthesis from ADP and Pi.",
        difficulty: "intermediate",
        language: "en",
      },
      {
        cardType: "qa",
        front: "What are the primary high-energy electron carriers produced by the citric acid cycle?",
        back: "NADH and FADH2, which donate electrons to Complex I and Complex II of the electron transport chain.",
        difficulty: "beginner",
        language: "en",
      },
    ],
  },
  {
    id: `${DEMO_PUBLIC_DECK_PREFIX}jlpt-n4`,
    slug: "jlpt-n4-core-grammar-particles",
    authorId: `${DEMO_COMMUNITY_USER_PREFIX}kenji`,
    title: "JLPT N4 Core Grammar & Particles",
    description:
      "Essential intermediate Japanese sentence patterns, potential/passive forms, and everyday conditionals.",
    tags: ["japanese", "jlpt", "languages"],
    copyCount: 44,
    createdAt: "2026-11-20T07:45:00.000Z",
    cards: [
      {
        cardType: "qa",
        front: "How is ～てみる (te miru) used in Japanese?",
        back: "Attached to the te-form of a verb, ～てみる means 'to try doing something (to see what happens)'. Example: 食べてみる (try eating it).",
        difficulty: "beginner",
        language: "ja",
      },
      {
        cardType: "cloze",
        front: "Fill in the blank: 「時間がありませんから、急いだ{{c1::ほうがいい}}ですよ。」 (You had better hurry.)",
        back: "ほうがいい",
        clozeText:
          "「時間がありませんから、急いだ{{c1::ほうがいい}}ですよ。」 (You had better hurry.)",
        difficulty: "beginner",
        language: "ja",
      },
      {
        cardType: "qa",
        front: "What is the nuance difference between ～たら and ～なら conditionals?",
        back: "～たら focuses on 'after/when X happens, then Y', whereas ～なら picks up a topic or assumption stated by the listener ('if it is the case that X, then...').",
        difficulty: "intermediate",
        language: "ja",
      },
      {
        cardType: "definition",
        front: "～ておく (te oku)",
        back: "Indicates doing an action in advance to prepare for a future situation or leaving something in a resulting state.",
        difficulty: "intermediate",
        language: "ja",
      },
    ],
  },
  {
    id: `${DEMO_PUBLIC_DECK_PREFIX}spanish-b1`,
    slug: "spanish-everyday-conversational-b1",
    authorId: `${DEMO_COMMUNITY_USER_PREFIX}sofia`,
    title: "Spanish Everyday & Subjunctive Triggers (B1)",
    description:
      "High-frequency transitional phrases, preterite vs. imperfect contrasts, and common subjunctive triggers.",
    tags: ["spanish", "languages", "vocabulary"],
    copyCount: 39,
    createdAt: "2026-11-22T16:20:00.000Z",
    cards: [
      {
        cardType: "qa",
        front: "When does 'aunque' trigger the subjunctive vs. the indicative?",
        back: "Use indicative when stating a known fact ('even though it is raining'); use subjunctive when referring to a hypothetical or uncertain condition ('even if it rains').",
        difficulty: "intermediate",
        language: "es",
      },
      {
        cardType: "cloze",
        front: "Fill in the blank: Espero que {{c1::tengas}} un buen viaje mañana. (tener)",
        back: "tengas",
        clozeText: "Espero que {{c1::tengas}} un buen viaje mañana. (tener)",
        difficulty: "beginner",
        language: "es",
      },
      {
        cardType: "definition",
        front: "Sin embargo / No obstante",
        back: "Formal connectors meaning 'however' or 'nevertheless', used to introduce a contrast.",
        difficulty: "beginner",
        language: "es",
      },
      {
        cardType: "mcq",
        front: "Which verb form best expresses an ongoing background action interrupted in the past: 'Mientras yo ___ (leer), sonó el teléfono'?",
        back: "leía (imperfect) describes the ongoing background action interrupted by the preterite 'sonó'.",
        choices: ["leí", "leía", "he leído", "leeré"],
        correctChoiceIndex: 1,
        difficulty: "beginner",
        language: "es",
      },
    ],
  },
  {
    id: `${DEMO_PUBLIC_DECK_PREFIX}bayesian-stats`,
    slug: "bayesian-inference-hypothesis-testing",
    authorId: `${DEMO_COMMUNITY_USER_PREFIX}priya`,
    title: "Bayesian Inference & Hypothesis Testing",
    description:
      "Priors, likelihoods, conjugate updates, credible intervals vs. confidence intervals, and p-value pitfalls.",
    tags: ["statistics", "probability", "data-science"],
    copyCount: 35,
    createdAt: "2026-11-24T13:10:00.000Z",
    cards: [
      {
        cardType: "qa",
        front: "How does a 95% Bayesian credible interval differ in interpretation from a 95% frequentist confidence interval?",
        back: "A 95% credible interval states that, given the data and prior, there is a 95% probability the parameter lies inside the interval. A frequentist CI means 95% of repeated experiments would produce intervals containing the fixed true parameter.",
        difficulty: "intermediate",
        language: "en",
      },
      {
        cardType: "cloze",
        front: "Fill in the blank: When a prior and posterior belong to the same probability distribution family, the prior is called a {{c1::conjugate prior}}.",
        back: "conjugate prior",
        clozeText:
          "When a prior and posterior belong to the same probability distribution family, the prior is called a {{c1::conjugate prior}}.",
        difficulty: "beginner",
        language: "en",
      },
      {
        cardType: "definition",
        front: "Bayes Factor (BF10)",
        back: "The ratio of the marginal likelihood of the data under hypothesis H1 to the marginal likelihood under H0, quantifying how strongly the observed evidence updates prior odds.",
        difficulty: "advanced",
        language: "en",
      },
      {
        cardType: "qa",
        front: "What is the Beta-Binomial conjugate pair used for?",
        back: "Modeling an unknown success probability p in Bernoulli/Binomial trials: a Beta(alpha, beta) prior updates to Beta(alpha + k, beta + n - k) after k successes in n trials.",
        difficulty: "intermediate",
        language: "en",
      },
    ],
  },
  {
    id: `${DEMO_PUBLIC_DECK_PREFIX}synaptic-plasticity`,
    slug: "synaptic-plasticity-memory-consolidation",
    authorId: `${DEMO_COMMUNITY_USER_PREFIX}elena`,
    title: "Synaptic Plasticity & Memory Consolidation",
    description:
      "LTP, LTD, NMDA receptor coincidence detection, AMPA trafficking, and hippocampal-neocortical replay.",
    tags: ["neuroscience", "memory", "learning-science"],
    copyCount: 31,
    createdAt: "2026-11-26T18:00:00.000Z",
    cards: [
      {
        cardType: "qa",
        front: "Why is the NMDA glutamate receptor considered a molecular coincidence detector?",
        back: "Opening requires both presynaptic glutamate binding and postsynaptic depolarization to expel the Mg2+ block from the channel pore.",
        difficulty: "intermediate",
        language: "en",
      },
      {
        cardType: "definition",
        front: "Long-Term Potentiation (LTP)",
        back: "A persistent strengthening of synapses following high-frequency stimulation, driven early by AMPA receptor insertion and consolidated later via gene transcription and spine remodeling.",
        difficulty: "beginner",
        language: "en",
      },
      {
        cardType: "cloze",
        front: "Fill in the blank: Calcium influx through NMDA receptors activates {{c1::CaMKII}}, triggering insertion of additional AMPA receptors into the postsynaptic membrane.",
        back: "CaMKII",
        clozeText:
          "Calcium influx through NMDA receptors activates {{c1::CaMKII}}, triggering insertion of additional AMPA receptors into the postsynaptic membrane.",
        difficulty: "advanced",
        language: "en",
      },
    ],
  },
  {
    id: `${DEMO_PUBLIC_DECK_PREFIX}distributed-systems`,
    slug: "distributed-systems-consensus-patterns",
    authorId: `${DEMO_COMMUNITY_USER_PREFIX}marcus`,
    title: "Distributed Systems & Consensus Patterns",
    description:
      "CAP/PACELC tradeoffs, Raft leader election, idempotency keys, and vector clocks for backend engineers.",
    tags: ["computer-science", "systems", "architecture"],
    copyCount: 27,
    createdAt: "2026-11-28T20:10:00.000Z",
    cards: [
      {
        cardType: "qa",
        front: "In Raft consensus, what prevents two candidates from splitting votes indefinitely during leader election?",
        back: "Randomized election timeouts cause one node to time out and start a new term before others, quickly breaking symmetry.",
        difficulty: "intermediate",
        language: "en",
      },
      {
        cardType: "definition",
        front: "PACELC Theorem",
        back: "Extends CAP by stating: during a Partition (P), choose between Availability (A) and Consistency (C); Else (E) when running normally, choose between Latency (L) and Consistency (C).",
        difficulty: "intermediate",
        language: "en",
      },
      {
        cardType: "qa",
        front: "Why are idempotency keys essential for payment or mutation APIs over unreliable networks?",
        back: "Clients can safely retry timed-out requests with the same idempotency key while the server deduplicates and returns the original outcome without executing side effects twice.",
        difficulty: "beginner",
        language: "en",
      },
    ],
  },
];

const DEMO_COMMENTS: DemoCommentSeed[] = [
  {
    id: "demo-comment-1",
    deckId: `${DEMO_PUBLIC_DECK_PREFIX}transformers`,
    userId: `${DEMO_COMMUNITY_USER_PREFIX}priya`,
    body: "The KV cache and sqrt(d_k) cards are super crisp—copied this deck into my ML interview folder.",
    createdAt: "2026-11-29T10:20:00.000Z",
  },
  {
    id: "demo-comment-2",
    deckId: `${DEMO_PUBLIC_DECK_PREFIX}transformers`,
    userId: `${DEMO_COMMUNITY_USER_PREFIX}kenji`,
    body: "Typed recall mode works really well on the Pre-LN MCQ and look-ahead mask cloze card.",
    createdAt: "2026-11-30T15:05:00.000Z",
  },
  {
    id: "demo-comment-3",
    deckId: `${DEMO_PUBLIC_DECK_PREFIX}spaced-retrieval`,
    userId: `${DEMO_COMMUNITY_USER_PREFIX}elena`,
    body: "Great summary of FSRS stability vs. retrieval practice. I pair this with a 20-card daily goal.",
    createdAt: "2026-11-27T09:40:00.000Z",
  },
  {
    id: "demo-comment-4",
    deckId: `${DEMO_PUBLIC_DECK_PREFIX}cellular-respiration`,
    userId: `${DEMO_COMMUNITY_USER_PREFIX}sofia`,
    body: "The PFK-1 cloze card finally made the rate-limiting step stick for me!",
    createdAt: "2026-11-28T12:15:00.000Z",
  },
  {
    id: "demo-comment-5",
    deckId: `${DEMO_PUBLIC_DECK_PREFIX}jlpt-n4`,
    userId: `${DEMO_COMMUNITY_USER_PREFIX}marcus`,
    body: "Clear contrast between ～たら and ～なら. Would love a part 2 on keigo basics!",
    createdAt: "2026-12-01T08:30:00.000Z",
  },
  {
    id: "demo-comment-6",
    deckId: `${DEMO_PUBLIC_DECK_PREFIX}spanish-b1`,
    userId: `${DEMO_COMMUNITY_USER_PREFIX}kenji`,
    body: "The aunque indicative vs. subjunctive explanation is so easy to review quickly.",
    createdAt: "2026-12-01T19:45:00.000Z",
  },
  {
    id: "demo-comment-7",
    deckId: `${DEMO_PUBLIC_DECK_PREFIX}bayesian-stats`,
    userId: `${DEMO_COMMUNITY_USER_PREFIX}marcus`,
    body: "Comparing credible vs. confidence intervals in typed free-recall mode is a great sanity check.",
    createdAt: "2026-12-02T11:10:00.000Z",
  },
  {
    id: "demo-comment-8",
    deckId: `${DEMO_PUBLIC_DECK_PREFIX}synaptic-plasticity`,
    userId: `${DEMO_COMMUNITY_USER_PREFIX}sofia`,
    body: "Pairs nicely with the spaced retrieval deck—nice molecular perspective on consolidation.",
    createdAt: "2026-12-02T14:25:00.000Z",
  },
  {
    id: "demo-comment-9",
    deckId: `${DEMO_PUBLIC_DECK_PREFIX}distributed-systems`,
    userId: `${DEMO_COMMUNITY_USER_PREFIX}priya`,
    body: "Concise PACELC definition. Thanks for sharing this with the community!",
    createdAt: "2026-12-03T07:50:00.000Z",
  },
];

let seededClients: WeakSet<Client> = new WeakSet();

export function resetCommunityDemoSeedCacheForTests(): void {
  seededClients = new WeakSet();
}

/**
 * Seeds isolated demo community authors, sample public decks, and sample comments
 * when ENABLE_DEMO_MODE is enabled. Idempotent and safe against overwriting user
 * copy counts or moderation states.
 */
export async function ensureDemoCommunitySeeded(): Promise<boolean> {
  if (!isDemoModeEnabled()) {
    return false;
  }

  await ensureDatabaseMigrated();
  const db = getDbClient();
  if (seededClients.has(db)) {
    return false;
  }

  const authorMap = new Map(DEMO_AUTHORS.map((a) => [a.id, a]));
  const prefsJson = JSON.stringify(DEFAULT_USER_PREFERENCES);

  for (const author of DEMO_AUTHORS) {
    await db.execute({
      sql: `INSERT OR IGNORE INTO users (
              id, email, name, password_hash, avatar_url, role, preferences_json, created_at, updated_at
            ) VALUES (?, ?, ?, NULL, NULL, 'demo', ?, ?, ?)`,
      args: [
        author.id,
        author.email,
        author.name,
        prefsJson,
        "2026-11-10T00:00:00.000Z",
        "2026-11-10T00:00:00.000Z",
      ],
    });
  }

  for (const deck of DEMO_PUBLIC_DECKS) {
    const author = authorMap.get(deck.authorId);
    if (!author) continue;

    await db.execute({
      sql: `INSERT OR IGNORE INTO public_decks (
              id, author_user_id, author_name, slug, title, description,
              tags_json, cards_json, card_count, origin_deck_id, origin_author_name,
              copy_count, is_hidden, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, 0, ?, ?)`,
      args: [
        deck.id,
        author.id,
        author.name,
        deck.slug,
        deck.title,
        deck.description,
        JSON.stringify(deck.tags),
        JSON.stringify(deck.cards),
        deck.cards.length,
        deck.copyCount,
        deck.createdAt,
        deck.createdAt,
      ],
    });
  }

  for (const comment of DEMO_COMMENTS) {
    const commenter = authorMap.get(comment.userId);
    if (!commenter) continue;

    await db.execute({
      sql: `INSERT OR IGNORE INTO public_deck_comments (
              id, deck_id, user_id, author_name, body, created_at
            ) VALUES (?, ?, ?, ?, ?, ?)`,
      args: [
        comment.id,
        comment.deckId,
        commenter.id,
        commenter.name,
        comment.body,
        comment.createdAt,
      ],
    });
  }

  seededClients.add(db);
  return true;
}
