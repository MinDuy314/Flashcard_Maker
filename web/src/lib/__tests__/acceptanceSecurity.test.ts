import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDbClientForTests, getDbClient } from "@/lib/db/client";
import { resetMigrationCacheForTests } from "@/lib/db/migrations";
import {
  consumePasswordResetToken,
  createUserWithPassword,
} from "@/lib/auth/users";
import { hashOpaqueToken } from "@/lib/auth/password";
import {
  generateFlashcardsLocal,
  generateSummaryLocal,
} from "@/lib/ai/generation";
import { evaluateTypedAnswerLocal } from "@/lib/ai/evaluateAnswer";
import { LocalAIUnavailableError } from "@/lib/ai/localClient";
import {
  closeAllUserDatabases,
  openUserDatabase,
  resetUserDatabase,
} from "@/lib/storage/indexeddb";
import { resolveStorageNamespace } from "@/lib/storage/namespace";
import { saveTemporaryExtraction } from "@/lib/ingestion/tempStore";
import {
  DAYS_30_MS,
  GRACE_7_DAYS_MS,
  protectExtraction,
  runStorageLifecycleSweep,
} from "@/lib/retention/lifecycle";
import { validateAndRestoreBackupZip } from "@/lib/backup/zipBackup";
import { createDeckWithCards, listDecks } from "@/lib/workspace/repository";
import { validateUploadedFileContent } from "@/lib/ingestion/validation";

describe("Final Acceptance & Security Audit Suite", () => {
  const ns = resolveStorageNamespace({
    id: "audit-user-1",
    role: "user",
    isDemo: false,
  });

  let tmpDir: string;
  const origDbUrl = process.env.DATABASE_URL;
  const origOllama = process.env.OLLAMA_BASE_URL;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "flashcard-audit-"));
    process.env.DATABASE_URL = `file:${path.join(tmpDir, "audit.db")}`;
    resetDbClientForTests();
    resetMigrationCacheForTests();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await closeAllUserDatabases();
    await resetUserDatabase(ns);
    resetDbClientForTests();
    resetMigrationCacheForTests();
    if (origDbUrl !== undefined) process.env.DATABASE_URL = origDbUrl;
    else delete process.env.DATABASE_URL;
    if (origOllama !== undefined) process.env.OLLAMA_BASE_URL = origOllama;
    else delete process.env.OLLAMA_BASE_URL;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("verifies local Ollama protocol, error/malformed recovery, and zero cloud AI network calls", async () => {
    let mode: "ok" | "malformed" | "404" = "ok";
    const observedHosts: string[] = [];

    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const urlStr = typeof input === "string" ? input : input.toString();
      observedHosts.push(new URL(urlStr).hostname);
      return realFetch(input, init);
    });

    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        if (mode === "404") {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "model not found" }));
          return;
        }
        if (mode === "malformed") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ message: { content: "NOT VALID JSON" } }));
          return;
        }

        const parsed = JSON.parse(body);
        const sysPrompt = parsed.messages?.[0]?.content || "";
        res.writeHead(200, { "Content-Type": "application/json" });

        if (sysPrompt.includes("formative learning evaluator")) {
          res.end(
            JSON.stringify({
              message: {
                content: JSON.stringify({
                  verdict: "correct",
                  semanticScore: 0.92,
                  confidence: 0.9,
                  expectedAnswer: "Adenosine triphosphate",
                  missingConcepts: [],
                  incorrectConcepts: [],
                  explanation: "Accurate semantic match.",
                  suggestedImprovement: "",
                }),
              },
            })
          );
        } else if (sysPrompt.includes("summarizing study material")) {
          res.end(
            JSON.stringify({
              message: {
                content: JSON.stringify({
                  title: "Bio Summary",
                  summaryMarkdown: "## Bio Summary\n\n- ATP powers cells.",
                  keyPoints: ["ATP powers cellular work."],
                }),
              },
            })
          );
        } else {
          res.end(
            JSON.stringify({
              message: {
                content: JSON.stringify([
                  {
                    cardType: "qa",
                    front: "What is ATP?",
                    back: "Primary cellular energy carrier.",
                    difficulty: "beginner",
                    language: "en",
                  },
                ]),
              },
            })
          );
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${port}`;

    try {
      // 1. Successful local generation, summary, and semantic eval
      const gen = await generateFlashcardsLocal({
        text: "ATP is the primary cellular energy carrier in biology.",
        mode: "quick",
        engine: "ollama",
        ollamaModel: "qwen2.5:3b",
      });
      expect(gen.cards.length).toBe(1);
      expect(gen.engineUsed).toBe("ollama:qwen2.5:3b");

      const sum = await generateSummaryLocal({
        text: "ATP is the primary cellular energy carrier in biology.",
        engine: "ollama",
        ollamaModel: "qwen2.5:3b",
      });
      expect(sum.summary.keyPoints[0]).toContain("ATP");

      const evalRes = await evaluateTypedAnswerLocal({
        question: "What is ATP?",
        referenceAnswer: "Adenosine triphosphate",
        userAnswer: "The cell's energy currency molecule",
        engine: "ollama",
        ollamaModel: "qwen2.5:3b",
      });
      expect(evalRes.evaluation.verdict).toBe("correct");

      // 2. Unavailable model (404) -> LocalAIUnavailableError
      mode = "404";
      await expect(
        generateFlashcardsLocal({
          text: "ATP is the primary cellular energy carrier in biology.",
          mode: "quick",
          engine: "ollama",
          ollamaModel: "missing-model",
        })
      ).rejects.toBeInstanceOf(LocalAIUnavailableError);

      // 3. Malformed response -> LocalAIUnavailableError (never silently saved)
      mode = "malformed";
      await expect(
        generateFlashcardsLocal({
          text: "ATP is the primary cellular energy carrier in biology.",
          mode: "quick",
          engine: "ollama",
        })
      ).rejects.toThrow("invalid flashcard JSON");

      // 4. Recovery once local server resumes valid responses
      mode = "ok";
      const recovered = await generateFlashcardsLocal({
        text: "ATP is the primary cellular energy carrier in biology.",
        mode: "quick",
        engine: "ollama",
      });
      expect(recovered.cards.length).toBe(1);

      // 5. Confirm zero outbound requests left localhost
      expect(observedHosts.length).toBeGreaterThan(0);
      expect(observedHosts.every((h) => h === "127.0.0.1")).toBe(true);
    } finally {
      server.close();
    }
  });

  it("rejects expired password reset tokens", async () => {
    const user = await createUserWithPassword({
      email: "expired@example.com",
      name: "Expired Token User",
      password: "Password123",
    });
    const db = getDbClient();
    const raw = "expired-raw-token-value-12345";
    await db.execute({
      sql: `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, used_at, created_at)
            VALUES ('tok-exp', ?, ?, '2020-01-01T00:00:00.000Z', NULL, '2020-01-01T00:00:00.000Z')`,
      args: [user.id, hashOpaqueToken(raw)],
    });

    const res = await consumePasswordResetToken(raw, "NewPassword456");
    expect(res.ok).toBe(false);
    expect(res.error).toContain("expired");
  });

  it("preserves protected content when ZIP archiving fails and preserves existing DB on corrupt restore", async () => {
    const t0 = new Date("2026-10-01T10:00:00.000Z");
    const { extraction } = await saveTemporaryExtraction(
      ns,
      "audit-user-1",
      {
        sourceType: "pdf",
        title: "Critical Source",
        extractedText: "Do not delete if ZIP fails!",
        segments: [{ pageNumber: 1, text: "Do not delete if ZIP fails!" }],
      },
      t0
    );
    await protectExtraction(ns, extraction.id, t0);

    // Simulate ZIP archive generation failure
    const spy = vi
      .spyOn(JSZip.prototype, "generateAsync")
      .mockRejectedValueOnce(new Error("Simulated ZIP write error"));

    const tPastGrace = new Date(
      t0.getTime() + DAYS_30_MS + GRACE_7_DAYS_MS + 1000
    );
    const sweep = await runStorageLifecycleSweep(ns, "audit-user-1", tPastGrace);
    expect(sweep.archiveErrors.length).toBe(1);
    expect(sweep.archivedIds.length).toBe(0);
    spy.mockRestore();

    // Active extractedText MUST still be intact
    const db = await openUserDatabase(ns);
    const afterFailure = await db.get("tempExtractions", extraction.id);
    expect(afterFailure?.extractedText).toBe("Do not delete if ZIP fails!");

    // Existing deck must survive failed replace-restore with corrupt data
    await createDeckWithCards(ns, "audit-user-1", {
      title: "Existing Safe Deck",
      cards: [{ front: "Q?", back: "A!" }],
    });

    const badZip = new JSZip();
    badZip.file(
      "manifest.json",
      JSON.stringify({
        formatVersion: "1.0.0",
        appName: "Flashcard AI Learning Platform",
        exportedAt: new Date().toISOString(),
        userId: "other",
        includesRetainedSourceText: false,
        counts: {
          folders: 0,
          pages: 0,
          sources: 0,
          decks: 1,
          cards: 0,
          studySessions: 0,
          reviewLogs: 0,
          retainedExtractions: 0,
        },
      })
    );
    badZip.file("data/folders.json", "[]");
    badZip.file("data/pages.json", "[]");
    badZip.file("data/sources.json", "[]");
    badZip.file("data/decks.json", JSON.stringify([{ broken: true }])); // missing id & title
    badZip.file("data/cards.json", "[]");
    badZip.file("data/study_sessions.json", "[]");
    badZip.file("data/review_logs.json", "[]");
    const badBytes = await badZip.generateAsync({ type: "uint8array" });

    await expect(
      validateAndRestoreBackupZip(ns, "audit-user-1", badBytes, "replace")
    ).rejects.toThrow("Invalid deck entry");

    const decksAfterFailedRestore = await listDecks(ns);
    expect(decksAfterFailedRestore.length).toBe(1);
    expect(decksAfterFailedRestore[0].title).toBe("Existing Safe Deck");
  });

  it("enforces content-based file validation beyond extensions", async () => {
    // ELF binary disguised as notes.txt
    const elfRes = await validateUploadedFileContent(
      "notes.txt",
      new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01])
    );
    expect(elfRes.ok).toBe(false);

    // Plain ZIP without OOXML word/document.xml disguised as .docx
    const plainZip = new JSZip();
    plainZip.file("hello.txt", "not a word doc");
    const plainZipBytes = await plainZip.generateAsync({ type: "uint8array" });
    const fakeDocx = await validateUploadedFileContent("evil.docx", plainZipBytes);
    expect(fakeDocx.ok).toBe(false);

    // Real OOXML .docx structure passes
    const validDocxZip = new JSZip();
    validDocxZip.file("[Content_Types].xml", "<Types/>");
    validDocxZip.file("word/document.xml", "<w:document/>");
    const validDocxBytes = await validDocxZip.generateAsync({ type: "uint8array" });
    const realDocx = await validateUploadedFileContent("notes.docx", validDocxBytes);
    expect(realDocx.ok).toBe(true);
  });
});
