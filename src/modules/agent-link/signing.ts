import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signed HTTPS messages between Command Center and a product server (architecture notes §6).
 * The signature covers "<timestamp>.<raw body>" with a secret used only for one direction of one link.
 * Trade uses the same scheme in bmspro-trade-adminpanel lib/ai/agent-link/signing.ts.
 */
export const LINK_TIMESTAMP_HEADER = "x-bmspro-link-timestamp";
export const LINK_SIGNATURE_HEADER = "x-bmspro-link-signature";
export const LINK_MAX_SKEW_SECONDS = 300;

export function linkSignature(secret: string, timestamp: number, rawBody: string): string {
  return `v1=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}`;
}

export function signLinkRequest(secret: string, rawBody: string, now = new Date()): Record<string, string> {
  const timestamp = Math.floor(now.getTime() / 1000);
  return { [LINK_TIMESTAMP_HEADER]: String(timestamp), [LINK_SIGNATURE_HEADER]: linkSignature(secret, timestamp, rawBody) };
}

/** True only for a fresh timestamp and a matching signature. */
export function verifyLinkRequest(input: { secret: string; rawBody: string; timestamp: string | undefined; signature: string | undefined; now?: Date }): boolean {
  const timestamp = Number(input.timestamp);
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (!Number.isInteger(timestamp) || Math.abs(nowSeconds - timestamp) > LINK_MAX_SKEW_SECONDS) return false;
  const expected = Buffer.from(linkSignature(input.secret, timestamp, input.rawBody));
  const supplied = Buffer.from(input.signature?.trim() ?? "");
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}
