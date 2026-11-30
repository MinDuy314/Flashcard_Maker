import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { getDbClient } from "@/lib/db/client";
import { ensureDatabaseMigrated } from "@/lib/db/migrations";
import { buildRetentionReminderEmail } from "@/lib/email/templates";
import { sendTransactionalEmail } from "@/lib/email/transport";
import { requireSameOrigin } from "@/lib/security/csrf";

const remindSchema = z.object({
  itemId: z.string().min(1),
  itemTitle: z.string().min(1).max(200),
  reconfirmDueAt: z.string().min(1),
  graceEndsAt: z.string().min(1),
});

export async function POST(req: Request) {
  const csrfError = requireSameOrigin(req);
  if (csrfError) return csrfError;

  const auth = await requireAuthenticatedUser();
  if (auth.errorResponse) return auth.errorResponse;

  if (auth.user.isDemo) {
    return NextResponse.json(
      {
        delivered: false,
        reason: "Demo sandbox account does not send external emails.",
      },
      { status: 400 }
    );
  }

  try {
    const body = await req.json();
    const parsed = remindSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid reminder payload." }, { status: 400 });
    }

    const origin = process.env.AUTH_URL?.trim() || new URL(req.url).origin;
    const backupUrl = `${origin.replace(/\/+$/, "")}/backup`;

    const initialEmail = buildRetentionReminderEmail({
      itemTitle: parsed.data.itemTitle,
      reconfirmDueAt: parsed.data.reconfirmDueAt,
      graceEndsAt: parsed.data.graceEndsAt,
      backupUrl,
      isRetry: false,
    });

    // Retry once on transient failure
    let delivery = await sendTransactionalEmail({
      to: auth.user.email,
      ...initialEmail,
    });

    if (!delivery.delivered && delivery.provider !== "none") {
      const retryEmail = buildRetentionReminderEmail({
        itemTitle: parsed.data.itemTitle,
        reconfirmDueAt: parsed.data.reconfirmDueAt,
        graceEndsAt: parsed.data.graceEndsAt,
        backupUrl,
        isRetry: true,
      });
      delivery = await sendTransactionalEmail({
        to: auth.user.email,
        ...retryEmail,
      });
    }

    await ensureDatabaseMigrated();
    const db = getDbClient();
    const nowIso = new Date().toISOString();
    const statusText = delivery.delivered
      ? `sent:${delivery.provider}`
      : `unconfirmed:${delivery.reason || "failed"}`;

    await db.execute({
      sql: `UPDATE retention_records
            SET last_reminder_sent_at = ?, last_reminder_status = ?, updated_at = ?
            WHERE user_id = ? AND item_id = ?`,
      args: [nowIso, statusText, nowIso, auth.user.id, parsed.data.itemId],
    });

    if (!delivery.delivered) {
      return NextResponse.json(
        {
          delivered: false,
          provider: delivery.provider,
          reason: delivery.reason || "Email delivery could not be confirmed.",
        },
        { status: delivery.provider === "none" ? 503 : 502 }
      );
    }

    return NextResponse.json({
      delivered: true,
      provider: delivery.provider,
      messageId: delivery.messageId,
    });
  } catch {
    return NextResponse.json(
      { delivered: false, reason: "Failed to process retention reminder." },
      { status: 500 }
    );
  }
}
