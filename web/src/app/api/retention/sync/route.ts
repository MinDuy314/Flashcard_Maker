import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { getDbClient } from "@/lib/db/client";
import { ensureDatabaseMigrated } from "@/lib/db/migrations";
import { requireSameOrigin } from "@/lib/security/csrf";

const syncSchema = z.object({
  itemId: z.string().min(1),
  itemTitle: z.string().min(1).max(200),
  status: z.enum(["protected", "grace_period", "archived", "retained"]),
  lastConfirmedAt: z.string().nullable().optional(),
  reconfirmDueAt: z.string().nullable().optional(),
  graceEndsAt: z.string().nullable().optional(),
});

export async function GET() {
  const auth = await requireAuthenticatedUser();
  if (auth.errorResponse) return auth.errorResponse;

  await ensureDatabaseMigrated();
  const db = getDbClient();
  const res = await db.execute({
    sql: "SELECT * FROM retention_records WHERE user_id = ? ORDER BY updated_at DESC",
    args: [auth.user.id],
  });
  return NextResponse.json({ records: res.rows });
}

export async function POST(req: Request) {
  const csrfError = requireSameOrigin(req);
  if (csrfError) return csrfError;

  const auth = await requireAuthenticatedUser();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = syncSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid retention sync payload." }, { status: 400 });
    }

    await ensureDatabaseMigrated();
    const db = getDbClient();
    const nowIso = new Date().toISOString();

    await db.execute({
      sql: `INSERT INTO retention_records (
              id, user_id, item_id, item_title, status,
              last_confirmed_at, reconfirm_due_at, grace_ends_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id, item_id) DO UPDATE SET
              item_title = excluded.item_title,
              status = excluded.status,
              last_confirmed_at = excluded.last_confirmed_at,
              reconfirm_due_at = excluded.reconfirm_due_at,
              grace_ends_at = excluded.grace_ends_at,
              updated_at = excluded.updated_at`,
      args: [
        crypto.randomUUID(),
        auth.user.id,
        parsed.data.itemId,
        parsed.data.itemTitle,
        parsed.data.status,
        parsed.data.lastConfirmedAt ?? null,
        parsed.data.reconfirmDueAt ?? null,
        parsed.data.graceEndsAt ?? null,
        nowIso,
      ],
    });

    return NextResponse.json({ ok: true, syncedAt: nowIso });
  } catch {
    return NextResponse.json({ error: "Failed to sync retention status." }, { status: 500 });
  }
}
