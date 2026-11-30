import type { Client } from "@libsql/client";
import { getDbClient } from "./client";

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "001_initial_auth_retention_community",
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        password_hash TEXT,
        avatar_url TEXT,
        role TEXT NOT NULL DEFAULT 'user',
        preferences_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS oauth_accounts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        provider_account_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(provider, provider_account_id)
      );

      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        used_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS retention_records (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        item_id TEXT NOT NULL,
        item_title TEXT NOT NULL,
        status TEXT NOT NULL,
        last_confirmed_at TEXT,
        reconfirm_due_at TEXT,
        grace_ends_at TEXT,
        last_reminder_sent_at TEXT,
        last_reminder_status TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(user_id, item_id)
      );

      CREATE TABLE IF NOT EXISTS public_decks (
        id TEXT PRIMARY KEY,
        author_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        author_name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        cards_json TEXT NOT NULL,
        card_count INTEGER NOT NULL,
        origin_deck_id TEXT,
        origin_author_name TEXT,
        copy_count INTEGER NOT NULL DEFAULT 0,
        is_hidden INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS public_deck_comments (
        id TEXT PRIMARY KEY,
        deck_id TEXT NOT NULL REFERENCES public_decks(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        author_name TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS public_deck_reports (
        id TEXT PRIMARY KEY,
        deck_id TEXT NOT NULL REFERENCES public_decks(id) ON DELETE CASCADE,
        reporter_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        reason TEXT NOT NULL,
        details TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL
      );
    `,
  },
];

let migratedForClient: WeakSet<Client> = new WeakSet();

export async function ensureDatabaseMigrated(
  providedClient?: Client
): Promise<void> {
  const client = providedClient ?? getDbClient();
  if (migratedForClient.has(client)) {
    return;
  }

  await client.execute("PRAGMA foreign_keys = ON;");
  await client.execute(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRes = await client.execute(
    "SELECT version FROM schema_migrations ORDER BY version ASC"
  );
  const appliedVersions = new Set(
    appliedRes.rows.map((r) => Number(r.version))
  );

  for (const migration of MIGRATIONS) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }
    await client.executeMultiple(migration.sql);
    await client.execute({
      sql: "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
      args: [migration.version, migration.name, new Date().toISOString()],
    });
  }

  migratedForClient.add(client);
}

export function resetMigrationCacheForTests(): void {
  migratedForClient = new WeakSet();
}
