/**
 * Approved wording candidates for Tinara's messages (R02 pack, KB-09). These are templates for operator review, not
 * permission to send: the delivery service must still check consent, render the verified sender identity and
 * business contact details, and add any unsubscribe link. Pure code, no sending.
 *
 * A template renders only when every field it needs is present and plain. A leftover placeholder is an error,
 * because the pack says never to speak or send unresolved fields.
 */
export const MESSAGE_TEMPLATE_IDS = ["demo_link", "demo_booked", "requested_information", "demo_followup", "tenant_onboarding_status"] as const;
export type MessageTemplateId = (typeof MESSAGE_TEMPLATE_IDS)[number];

type TemplateSpec = { purpose: string; fields: readonly string[]; body: string };

const TEMPLATES: Readonly<Record<MessageTemplateId, TemplateSpec>> = {
  demo_link: {
    purpose: "Immediate link, after the person agreed to receive it",
    fields: ["verified_link"],
    body: "Here's the BMS Pro Trade desktop demo link we discussed: {verified_link} It opens the sample job we'll run together. No customer data or software connection is needed.",
  },
  demo_booked: {
    purpose: "Booked demo, after a calendar receipt",
    fields: ["verified_local_datetime", "joining_instructions"],
    body: "Your BMS Pro Trade demo is booked for {verified_local_datetime}. Join from a computer so you can try the sample job yourself. {joining_instructions}",
  },
  requested_information: {
    purpose: "Information the person asked for, sent once; not marketing consent",
    fields: ["plan_summary"],
    body: "Thanks for speaking with me. BMS Pro Trade helps a trade business handle enquiries, draft replies and quotes, and organise follow-ups. {plan_summary}",
  },
  demo_followup: {
    purpose: "After a demo, when a follow-up was agreed",
    fields: ["finished_demo_action", "verified_next_action"],
    body: "Today you tried {finished_demo_action} in the sample workspace. The next step we agreed was {verified_next_action}. Nothing is connected to your live business until your authorised admin approves it.",
  },
  tenant_onboarding_status: {
    purpose: "Tenant onboarding status, after a signed receipt",
    fields: [],
    body: "Your BMS Pro Trade workspace is ready for setup. You'll receive the admin invitation separately. Your assistant will stay in test mode while you review its duties and we verify the channels you choose.",
  },
};

export class TemplateError extends Error {
  constructor(readonly code: "UNKNOWN_TEMPLATE" | "MISSING_FIELD" | "UNEXPECTED_FIELD" | "BAD_FIELD_VALUE", message: string) { super(message); }
}

export const isMessageTemplateId = (value: unknown): value is MessageTemplateId =>
  typeof value === "string" && (MESSAGE_TEMPLATE_IDS as readonly string[]).includes(value);

export function templateInfo(id: MessageTemplateId): { id: MessageTemplateId; purpose: string; fields: readonly string[] } {
  const spec = TEMPLATES[id];
  return { id, purpose: spec.purpose, fields: spec.fields };
}

/** A field value is one short plain line: no line breaks, no braces or brackets that could look like a placeholder. */
const PLAIN = /^[^\r\n{}<>[\]]{1,300}$/;

export function renderTemplate(id: string, fields: Readonly<Record<string, string | undefined>> = {}): string {
  if (!isMessageTemplateId(id)) throw new TemplateError("UNKNOWN_TEMPLATE", "That message template does not exist.");
  const spec = TEMPLATES[id];
  for (const name of Object.keys(fields)) {
    if (!spec.fields.includes(name)) throw new TemplateError("UNEXPECTED_FIELD", `This template has no field "${name}".`);
  }
  let text = spec.body;
  for (const name of spec.fields) {
    const value = fields[name]?.trim();
    if (!value) throw new TemplateError("MISSING_FIELD", `The field "${name}" is required.`);
    if (!PLAIN.test(value)) throw new TemplateError("BAD_FIELD_VALUE", `The field "${name}" must be one short line of plain text.`);
    text = text.split(`{${name}}`).join(value);
  }
  if (/\{[a-z_]+\}/.test(text)) throw new TemplateError("MISSING_FIELD", "The message still has an unresolved field.");
  return text.replace(/\s+$/, "");
}
