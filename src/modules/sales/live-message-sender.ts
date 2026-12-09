import { SmsServiceError, sendTextBeeSms } from "../../services/sms.service.js";
import { normalizeEmail, normalizePhone } from "./phone.js";
import { zeptoReminderMailer, type ReminderMailer } from "./reminder-mail.js";
import type { MessageSender, MessageSendResult } from "./message-sender.js";

/**
 * The production MessageSender: email through ZeptoMail (the system sender Command Center already uses) and SMS through
 * TextBee (the SMS gateway the Command Center SMS inbox already uses). Both are existing services; nothing new is connected.
 *
 * Off by default. AI_SALES_MESSAGE_SENDER=live turns it on; without it default.ts passes no sender, the call tools say
 * the link could not be confirmed, and a person sends it. While the release hold is on (calls only to test numbers), the
 * sender also refuses any destination that is not a test number (SMS) or listed in AI_SALES_MESSAGE_TEST_EMAILS (email).
 *
 * "ok" means the provider accepted the message. A network failure or a timeout is UNKNOWN, never ok, so Tinara never says
 * a link was sent that may not have been.
 */
export type MessageSenderConfig = {
  live: boolean;
  releaseHold: boolean;
  testNumbers: ReadonlySet<string>;
  testEmails: ReadonlySet<string>;
};

export function messageSenderEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.AI_SALES_MESSAGE_SENDER === "live";
}

export function parseTestEmails(value: string | undefined): ReadonlySet<string> {
  return new Set((value ?? "").split(",").map(item => normalizeEmail(item)).filter((item): item is string => item !== null));
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
const SEND_TIMEOUT_MS = 12_000;

export function createLiveMessageSender(deps: {
  config: () => MessageSenderConfig;
  mailer?: ReminderMailer;
  sms?: (input: { recipient: string; message: string }) => Promise<unknown>;
}): MessageSender {
  const mailer = deps.mailer ?? zeptoReminderMailer;
  const sms = deps.sms ?? sendTextBeeSms;
  // A second send with the same key (a retry) never sends twice. The call tool's receipt is the durable guard.
  const done = new Map<string, MessageSendResult>();

  return {
    async send(input) {
      const config = deps.config();
      if (!config.live) return { ok: false, code: "UNAVAILABLE" };
      const earlier = done.get(input.key);
      if (earlier) return earlier;
      const text = input.text.trim();
      if (!text || text.length > 1000) return { ok: false, code: "REJECTED" };

      let result: MessageSendResult;
      if (input.channel === "sms") {
        const to = normalizePhone(input.to);
        if (!to) return { ok: false, code: "REJECTED" };
        if (config.releaseHold && !config.testNumbers.has(to)) return { ok: false, code: "REJECTED" };
        result = await guard(async () => { await sms({ recipient: to, message: text }); return { ok: true }; });
      } else {
        const to = normalizeEmail(input.to);
        if (!to) return { ok: false, code: "REJECTED" };
        if (config.releaseHold && !config.testEmails.has(to)) return { ok: false, code: "REJECTED" };
        result = await guard(async () => {
          const delivery = await mailer({ to: [to], subject: "Your BMS Pro Trade demo", text, html: `<p>${escapeHtml(text).replace(/\n/g, "<br>")}</p>` });
          if (delivery.status === "accepted") return { ok: true };
          if (delivery.status === "not_configured") return { ok: false, code: "UNAVAILABLE" };
          return { ok: false, code: delivery.code === "EMAIL_UNREACHABLE" ? "UNKNOWN" : "REJECTED" };
        });
      }
      if (result.ok || result.code === "REJECTED") done.set(input.key, result);
      return result;
    },
  };
}

/** Runs one send with a time limit. A thrown error or a timeout means we cannot tell whether it went, so it is UNKNOWN. */
async function guard(run: () => Promise<MessageSendResult>): Promise<MessageSendResult> {
  try {
    return await Promise.race([
      run(),
      new Promise<MessageSendResult>(resolve => setTimeout(() => resolve({ ok: false, code: "UNKNOWN" }), SEND_TIMEOUT_MS).unref()),
    ]);
  } catch (error) {
    if (error instanceof SmsServiceError) return { ok: false, code: error.status === 500 ? "UNAVAILABLE" : "REJECTED" };
    return { ok: false, code: "UNKNOWN" };
  }
}
