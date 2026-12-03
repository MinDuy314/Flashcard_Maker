import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDbClient, resetDbClientForTests } from "@/lib/db/client";
import {
  ensureDatabaseMigrated,
  resetMigrationCacheForTests,
} from "@/lib/db/migrations";
import { getOrCreateDemoUser } from "@/lib/auth/users";
import {
  ensureDemoCommunitySeeded,
  resetCommunityDemoSeedCacheForTests,
} from "@/lib/community/demoSeeder";
import { listPublicDecks } from "@/lib/community/repository";

describe("Remote MSI Backend DB Bridge (BACKEND_URL without DATABASE_URL)", () => {
  let tmpDir: string;
  const origDbUrl = process.env.DATABASE_URL;
  const origBackendUrl = process.env.BACKEND_URL;
  const origBackendSecret = process.env.BACKEND_API_SECRET;
  const origDemoMode = process.env.ENABLE_DEMO_MODE;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "flashcard-remote-db-"));
    delete process.env.DATABASE_URL;
    process.env.BACKEND_API_SECRET = "test-bridge-secret";
    process.env.ENABLE_DEMO_MODE = "true";
    resetDbClientForTests();
    resetMigrationCacheForTests();
    resetCommunityDemoSeedCacheForTests();
  });

  afterEach(() => {
    resetDbClientForTests();
    resetMigrationCacheForTests();
    resetCommunityDemoSeedCacheForTests();
    if (origDbUrl !== undefined) process.env.DATABASE_URL = origDbUrl;
    else delete process.env.DATABASE_URL;
    if (origBackendUrl !== undefined) process.env.BACKEND_URL = origBackendUrl;
    else delete process.env.BACKEND_URL;
    if (origBackendSecret !== undefined)
      process.env.BACKEND_API_SECRET = origBackendSecret;
    else delete process.env.BACKEND_API_SECRET;
    if (origDemoMode !== undefined) process.env.ENABLE_DEMO_MODE = origDemoMode;
    else delete process.env.ENABLE_DEMO_MODE;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("migrates, creates demo user, and seeds community decks over /api/db/* bridge", async () => {
    const backingDb = createClient({
      url: `file:${path.join(tmpDir, "msi_platform.db")}`,
    });

    const server = http.createServer(async (req, res) => {
      if (req.headers.authorization !== "Bearer test-bridge-secret") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }

      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", async () => {
        try {
          const body = JSON.parse(raw);
          if (req.url === "/api/db/execute-multiple") {
            await backingDb.executeMultiple(body.sql);
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true }));
            return;
          }
          if (req.url === "/api/db/execute") {
            const rs = await backingDb.execute({
              sql: body.sql,
              args: body.args ?? [],
            });
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                columns: rs.columns,
                rows: rs.rows,
                rowsAffected: rs.rowsAffected,
                lastInsertRowid:
                  rs.lastInsertRowid !== undefined
                    ? Number(rs.lastInsertRowid)
                    : null,
              })
            );
            return;
          }
          res.writeHead(404);
          res.end();
        } catch (err) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : "DB error",
            })
          );
        }
      });
    });

    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve)
    );
    const port = (server.address() as { port: number }).port;
    process.env.BACKEND_URL = `http://127.0.0.1:${port}`;

    try {
      const client = getDbClient();
      expect(client.protocol).toBe("http");

      await ensureDatabaseMigrated();
      const demo = await getOrCreateDemoUser();
      expect(demo.role).toBe("demo");
      expect(demo.email).toBe("demo@local.flashcard-platform.test");

      const seeded = await ensureDemoCommunitySeeded();
      expect(seeded).toBe(true);
      const decks = await listPublicDecks();
      expect(decks.length).toBeGreaterThanOrEqual(5);
    } finally {
      backingDb.close();
      server.close();
    }
  });
});
