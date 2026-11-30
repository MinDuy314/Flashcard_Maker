import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { getDbClient } from "@/lib/db/client";
import { ensureDatabaseMigrated } from "@/lib/db/migrations";
import { sendTransactionalEmail } from "@/lib/email/transport";

const remindSchema = z.object({
  itemId: z.string().min(1),
  itemTitle: z.string().min(1).max(200),
  reconfirmDueAt: z.string().min(1),
  graceEndsAt: z.string().min(1),
});

export async function POST(req: Request) {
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

    // Retry once on transient failure
    let delivery = await sendTransactionalEmail({
      to: auth.user.email,
      subject: `Action required: Reconfirm protected source "${parsed.data.itemTitle}"`,
      text: `Your protected source "${parsed.data.itemTitle}" reached its 30-day reconfirmation date (${parsed.data.reconfirmDueAt}). Reconfirm by ${parsed.data.graceEndsAt} (7-day grace period) at ${backupUrl}, or it will be archived into a downloadable ZIP and removed from active in-app storage.`,
      html: `<p>Your protected source <strong>${parsed.data.itemTitle}</strong> reached its 30-day reconfirmation date.</p><p>Please <a href="${backupUrl}">reconfirm protection</a> before <strong>${parsed.data.graceEndsAt}</strong> (7-day grace period), otherwise it will be archived into a downloadable ZIP and deactivated inside the app.</p>`,
    });

    if (!delivery.delivered && delivery.provider !== "none") {
      delivery = await sendTransactionalEmail({
        to: auth.user.email,
        subject: `Action required: Reconfirm protected source "${parsed.data.itemTitle}"`,
        text: `Please reconfirm protection for "${parsed.data.itemTitle}" before ${parsed.data.graceEndsAt} at ${backupUrl}.`,
        html: `<p>Please <a href="${backupUrl}">reconfirm protection</a> for <strong>${parsed.data.itemTitle}</strong> before ${parsed.data.graceEndsAt}.</p>`,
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
