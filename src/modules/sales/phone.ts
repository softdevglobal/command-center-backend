import { createHash } from "node:crypto";

/**
 * Normalises a phone number to E.164. Australian local numbers (0412 345 678) become +61.
 * Returns null when the input is not a plausible number.
 */
export function normalizePhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let value = trimmed.replace(/[\s().-]/g, "");
  if (value.startsWith("00")) value = `+${value.slice(2)}`;
  if (/^0[23478]\d{8}$/.test(value)) value = `+61${value.slice(1)}`;
  if (/^61[23478]\d{8}$/.test(value)) value = `+${value}`;
  return /^\+[1-9]\d{6,14}$/.test(value) ? value : null;
}

/** The voice bridge only dials Australian mobile and landline numbers in this form. */
export function isAustralianDiallable(phone: string): boolean {
  return /^\+61[23478]\d{8}$/.test(phone);
}

/** Suppressions store this instead of the number, so an opt-out survives lead deletion without keeping the number. */
export function phoneHash(phone: string): string {
  return createHash("sha256").update(`bmspro-sales-suppression:v1:${phone}`).digest("hex");
}
