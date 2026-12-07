/**
 * Emails the Sales team when a follow-up becomes due (AI_SALES_REMINDER_EMAIL_ENABLED, off by default).
 * The email holds the business name, the kind of follow-up, the due time and a link to Trade's Sales tab:
 * never the contact's name, number or email, and never call content. Sent through ZeptoMail with the same
 * system sender as Command Center's other notices.
 */
export type ReminderMail = { to: readonly string[]; subject: string; text: string; html: string };
export type ReminderDelivery = { status: "accepted" | "failed" | "not_configured"; code?: string };
export type ReminderMailer = (mail: ReminderMail) => Promise<ReminderDelivery>;

const TASK_LABELS: Record<string, string> = { follow_up: "Follow-up call", demo: "Demo", handover: "Handover" };

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);

function dueTime(dueAt: string, timezone: string): string {
  try {
    return `${new Intl.DateTimeFormat("en-AU", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(dueAt))} (${timezone})`;
  } catch {
    return `${new Date(dueAt).toISOString()} (UTC)`;
  }
}

export function reminderMail(input: { to: readonly string[]; businessName: string; taskType: string; dueAt: string; timezone: string; salesUrl: string | null }): ReminderMail {
  // One line only: a name cannot add headers or extra lines to the subject.
  const name = input.businessName.replace(/[\r\n\t]+/g, " ").trim().slice(0, 120) || "a lead";
  const label = TASK_LABELS[input.taskType] ?? "Follow-up";
  const when = dueTime(input.dueAt, input.timezone);
  const open = input.salesUrl ? `Open Sales in Trade: ${input.salesUrl}` : "Open Sales in Trade to see it.";
  return {
    to: input.to,
    subject: `Sales follow-up due: ${name}`,
    text: `${label} for ${name} is due ${when}.\n${open}\n\nSent by the BMS Pro Sales Agent. Mark it done in Sales when it is handled.`,
    html: `<p>${escapeHtml(label)} for <strong>${escapeHtml(name)}</strong> is due ${escapeHtml(when)}.</p>`
      + (input.salesUrl ? `<p><a href="${escapeHtml(input.salesUrl)}">Open Sales in Trade</a></p>` : "<p>Open Sales in Trade to see it.</p>")
      + "<p>Sent by the BMS Pro Sales Agent. Mark it done in Sales when it is handled.</p>",
  };
}

const zeptoToken = () => (process.env.ZEPTOMAIL_SYSTEM_TOKEN || process.env.ZEPTOMAIL_TOKEN || "").trim().replace(/^Zoho-enczapikey\s+/i, "");

/** Sends one reminder through ZeptoMail. Never throws; acceptance is not proof of delivery. */
export const zeptoReminderMailer: ReminderMailer = async mail => {
  const token = zeptoToken();
  if (!token) return { status: "not_configured" };
  const url = process.env.ZEPTOMAIL_URL?.trim() || "https://api.zeptomail.com.au/v1.1/email";
  try {
    if (new URL(url).protocol !== "https:") return { status: "failed", code: "EMAIL_HTTPS_REQUIRED" };
    const response = await fetch(url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { "Content-Type": "application/json", Authorization: `Zoho-enczapikey ${token}` },
      body: JSON.stringify({
        from: { address: process.env.ZEPTOMAIL_SYSTEM_FROM_ADDRESS?.trim() || "noreply@bmspros.com.au", name: process.env.ZEPTOMAIL_SYSTEM_FROM_NAME?.trim() || "BMS Pro" },
        to: mail.to.map(address => ({ email_address: { address } })),
        subject: mail.subject, htmlbody: mail.html, textbody: mail.text,
      }),
    });
    return response.ok ? { status: "accepted" } : { status: "failed", code: `EMAIL_HTTP_${response.status}` };
  } catch {
    return { status: "failed", code: "EMAIL_UNREACHABLE" };
  }
};
