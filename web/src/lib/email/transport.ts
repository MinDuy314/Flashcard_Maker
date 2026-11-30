import nodemailer from "nodemailer";

export interface EmailPayload {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailDeliveryResult {
  delivered: boolean;
  provider: "resend" | "smtp" | "none";
  messageId?: string;
  reason?: string;
}

export function getEmailTransportStatus(): {
  configured: boolean;
  provider: "resend" | "smtp" | "none";
} {
  const from = process.env.EMAIL_FROM?.trim();
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const smtpHost = process.env.SMTP_HOST?.trim();

  if (resendKey && from) {
    return { configured: true, provider: "resend" };
  }
  if (smtpHost && from) {
    return { configured: true, provider: "smtp" };
  }
  return { configured: false, provider: "none" };
}

/**
 * Sends transactional email via Resend or SMTP.
 * Never simulates or falsely claims delivery if transport is unconfigured or fails.
 */
export async function sendTransactionalEmail(
  payload: EmailPayload
): Promise<EmailDeliveryResult> {
  const from = process.env.EMAIL_FROM?.trim();
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const smtpHost = process.env.SMTP_HOST?.trim();

  if (resendKey && from) {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${resendKey}`,
        },
        body: JSON.stringify({
          from,
          to: [payload.to],
          subject: payload.subject,
          text: payload.text,
          html: payload.html,
        }),
        signal: AbortSignal.timeout(10000),
      });

      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        return {
          delivered: false,
          provider: "resend",
          reason: body?.message || `Resend returned HTTP ${response.status}.`,
        };
      }
      return {
        delivered: true,
        provider: "resend",
        messageId: typeof body?.id === "string" ? body.id : undefined,
      };
    } catch (error) {
      return {
        delivered: false,
        provider: "resend",
        reason:
          error instanceof Error ? error.message : "Resend request failed.",
      };
    }
  }

  if (smtpHost && from) {
    try {
      const port = Number(process.env.SMTP_PORT || 587);
      const secure = process.env.SMTP_SECURE === "true";
      const user = process.env.SMTP_USER?.trim();
      const pass = process.env.SMTP_PASS?.trim();

      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port,
        secure,
        ...(user && pass ? { auth: { user, pass } } : {}),
      });

      const info = await transporter.sendMail({
        from,
        to: payload.to,
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
      });

      const accepted = Array.isArray(info.accepted) && info.accepted.length > 0;
      return {
        delivered: accepted,
        provider: "smtp",
        messageId: info.messageId,
        ...(accepted ? {} : { reason: "SMTP server did not accept recipient." }),
      };
    } catch (error) {
      return {
        delivered: false,
        provider: "smtp",
        reason: error instanceof Error ? error.message : "SMTP delivery failed.",
      };
    }
  }

  return {
    delivered: false,
    provider: "none",
    reason:
      "Email transport is not configured. Set RESEND_API_KEY or SMTP_HOST along with EMAIL_FROM.",
  };
}
