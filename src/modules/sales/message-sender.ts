/**
 * Sends one prospect message (an SMS or an email). There is no production sender yet, so nothing is ever delivered and the
 * call tools say they have no confirmation. A real sender must confirm delivery to the provider before returning ok, and
 * must send once per key even if called twice.
 */
export type MessageSendResult = { ok: true } | { ok: false; code: "UNAVAILABLE" | "REJECTED" | "UNKNOWN" };

export interface MessageSender {
  send(input: { channel: "sms" | "email"; to: string; text: string; key: string }): Promise<MessageSendResult>;
}
