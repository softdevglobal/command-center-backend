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

/** Lower-cases and trims an email address. Returns null when it is not plausibly an address. */
export function normalizeEmail(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  return /^[^\s@,<>"']{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/.test(value) ? value : null;
}

/**
 * Same idea as phoneHash, for an email address, so a "stop" sent by email also survives lead deletion without keeping the
 * address. It is stored in the same suppressions table, under its own hash prefix, so a phone and an email never collide.
 */
export function emailHash(email: string): string {
  return createHash("sha256").update(`bmspro-sales-suppression:v1:email:${email}`).digest("hex");
}
