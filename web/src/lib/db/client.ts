import {
  createClient,
  type Client,
  type InArgs,
  type InStatement,
  type ResultSet,
  type Row,
} from "@libsql/client";
import fs from "node:fs";
import path from "node:path";

let cachedClient: Client | null = null;
let cachedKey: string | null = null;

function resolveDatabaseUrl(): string | null {
  const raw = process.env.DATABASE_URL?.trim();
  if (!raw || raw === "backend" || raw === "msi") {
    return null;
  }
  return raw;
}

function resolveRemoteBackendUrl(): string | null {
  const raw = process.env.BACKEND_URL?.trim();
  if (!raw) return null;
  return raw.replace(/\/+$/, "");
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

function createRemoteBackendDbClient(backendUrl: string): Client {
  const backendSecret = process.env.BACKEND_API_SECRET?.trim() || "";
  const timeoutMs = Number(process.env.BACKEND_TIMEOUT_MS || 30000);
  let isClosed = false;

  async function postJson<T>(endpoint: string, payload: unknown): Promise<T> {
    if (isClosed) {
      throw new Error("Database client is closed.");
    }
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (backendSecret) {
      headers["Authorization"] = `Bearer ${backendSecret}`;
    }

    const res = await fetch(`${backendUrl}${endpoint}`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        typeof data?.error === "string"
          ? data.error
          : `Remote backend DB error (HTTP ${res.status})`
      );
    }
    return data as T;
  }

  const client = {
    get closed() {
      return isClosed;
    },
    protocol: "http",
    async execute(stmt: InStatement | string, args?: InArgs): Promise<ResultSet> {
      const sql = typeof stmt === "string" ? stmt : stmt.sql;
      const boundArgs =
        typeof stmt === "string" ? args ?? [] : stmt.args ?? [];

      const data = await postJson<{
        columns?: string[];
        rows?: Record<string, unknown>[];
        rowsAffected?: number;
        lastInsertRowid?: number | null;
      }>("/api/db/execute", { sql, args: boundArgs });

      const columns = Array.isArray(data.columns) ? data.columns : [];
      const rows = (Array.isArray(data.rows) ? data.rows : []) as unknown as Row[];

      return {
        columns,
        columnTypes: columns.map(() => ""),
        rows,
        rowsAffected: Number(data.rowsAffected ?? 0),
        lastInsertRowid:
          typeof data.lastInsertRowid === "number"
            ? BigInt(data.lastInsertRowid)
            : undefined,
        toJSON() {
          return { columns, rows };
        },
      } as ResultSet;
    },
    async executeMultiple(sql: string): Promise<void> {
      await postJson("/api/db/execute-multiple", { sql });
    },
    close() {
      isClosed = true;
    },
  };

  return client as unknown as Client;
}

export function getDbClient(): Client {
  const explicitUrl = resolveDatabaseUrl();
  const remoteBackendUrl = resolveRemoteBackendUrl();

  // If DATABASE_URL is not explicitly set (or is "backend"/"msi") and BACKEND_URL
  // is configured (e.g. Vercel -> MSI tunnel), route SQLite queries to api_server.py.
  if (!explicitUrl && remoteBackendUrl) {
    const key = `remote:${remoteBackendUrl}`;
    if (cachedClient && cachedKey === key) {
      return cachedClient;
    }
    cachedClient = createRemoteBackendDbClient(remoteBackendUrl);
    cachedKey = key;
    return cachedClient;
  }

  const url = explicitUrl || "file:./data/platform.db";
  const key = `libsql:${url}`;
  if (cachedClient && cachedKey === key) {
    return cachedClient;
  }

  ensureLocalDirectoryForFileUrl(url);
  const authToken = process.env.DATABASE_AUTH_TOKEN?.trim() || undefined;
  cachedClient = createClient({
    url,
    ...(authToken ? { authToken } : {}),
  });
  cachedKey = key;
  return cachedClient;
}

export function resetDbClientForTests(): void {
  if (cachedClient) {
    cachedClient.close();
  }
  cachedClient = null;
  cachedKey = null;
}
