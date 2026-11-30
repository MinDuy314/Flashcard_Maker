import { createClient, type Client } from "@libsql/client";
import fs from "node:fs";
import path from "node:path";

let cachedClient: Client | null = null;
let cachedUrl: string | null = null;

function resolveDatabaseUrl(): string {
  return process.env.DATABASE_URL?.trim() || "file:./data/platform.db";
}

function ensureLocalDirectoryForFileUrl(url: string): void {
  if (!url.startsWith("file:") || url === "file::memory:" || url === ":memory:") {
    return;
  }
  const filePath = url.slice("file:".length).split("?")[0];
  if (!filePath || filePath === ":memory:") return;
  const resolved = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(process.cwd(), filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
}

export function getDbClient(): Client {
  const url = resolveDatabaseUrl();
  if (cachedClient && cachedUrl === url) {
    return cachedClient;
  }

  ensureLocalDirectoryForFileUrl(url);
  const authToken = process.env.DATABASE_AUTH_TOKEN?.trim() || undefined;
  cachedClient = createClient({
    url,
    ...(authToken ? { authToken } : {}),
  });
  cachedUrl = url;
  return cachedClient;
}

export function resetDbClientForTests(): void {
  if (cachedClient) {
    cachedClient.close();
  }
  cachedClient = null;
  cachedUrl = null;
}
