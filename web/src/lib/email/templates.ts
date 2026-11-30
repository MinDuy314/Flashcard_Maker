export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function sanitizeEmailHeaderText(raw: string): string {
  return raw.replace(/[\r\n]+/g, " ").trim();
}

export function buildRetentionReminderEmail(input: {
  itemTitle: string;
  reconfirmDueAt: string;
  graceEndsAt: string;
  backupUrl: string;
  isRetry?: boolean;
}): { subject: string; text: string; html: string } {
  const safeTitleText = sanitizeEmailHeaderText(input.itemTitle);
  const safeDueText = sanitizeEmailHeaderText(input.reconfirmDueAt);
  const safeGraceText = sanitizeEmailHeaderText(input.graceEndsAt);

  const escapedTitle = escapeHtml(safeTitleText);
  const escapedGrace = escapeHtml(safeGraceText);
  const escapedUrl = escapeHtml(input.backupUrl);

  const subject = `Action required: Reconfirm protected source "${safeTitleText}"`;

  if (input.isRetry) {
    return {
      subject,
      text: `Please reconfirm protection for "${safeTitleText}" before ${safeGraceText} at ${input.backupUrl}.`,
      html: `<p>Please <a href="${escapedUrl}">reconfirm protection</a> for <strong>${escapedTitle}</strong> before ${escapedGrace}.</p>`,
    };
  }

  return {
    subject,
    text: `Your protected source "${safeTitleText}" reached its 30-day reconfirmation date (${safeDueText}). Reconfirm by ${safeGraceText} (7-day grace period) at ${input.backupUrl}, or it will be archived into a downloadable ZIP and removed from active in-app storage.`,
    html: `<p>Your protected source <strong>${escapedTitle}</strong> reached its 30-day reconfirmation date.</p><p>Please <a href="${escapedUrl}">reconfirm protection</a> before <strong>${escapedGrace}</strong> (7-day grace period), otherwise it will be archived into a downloadable ZIP and deactivated inside the app.</p>`,
  };
}

export function buildPasswordResetEmail(input: {
  resetUrl: string;
}): { subject: string; text: string; html: string } {
  const escapedUrl = escapeHtml(input.resetUrl);
  return {
    subject: "Reset your Flashcard Learning Platform password",
    text: `You requested a password reset. Open this link within 1 hour to set a new password:\n\n${input.resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
    html: `<p>You requested a password reset.</p><p><a href="${escapedUrl}">Reset your password</a> (valid for 1 hour).</p><p>If you did not request this, you can safely ignore this email.</p>`,
  };
}
