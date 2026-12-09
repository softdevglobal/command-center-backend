import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * A demo link token: "sdl1.<link id>.<signature>". It carries only the link id. Who it was issued for, whether it is
 * revoked and when it expires live in sales_demo_links, so a link can be switched off after it is sent. It has its own
 * prefix and its own secret, so it can never be used as a call scope token or any other credential.
 */
const PREFIX = "sdl1";
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const sign = (secret: string, linkId: string) => createHmac("sha256", secret).update(`${PREFIX}.${linkId}`).digest("base64url");

export function createDemoLinkToken(secret: string, linkId: string): string {
  return `${PREFIX}.${linkId}.${sign(secret, linkId)}`;
}

/** The link id when the token is genuine, otherwise null. */
export function verifyDemoLinkToken(secret: string, token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== PREFIX || !ID.test(parts[1]!)) return null;
  const expected = Buffer.from(sign(secret, parts[1]!));
  const supplied = Buffer.from(parts[2]!);
  return expected.length === supplied.length && timingSafeEqual(expected, supplied) ? parts[1]! : null;
}

/** The address to put in a message, or null when the base address is missing. */
export function demoLinkUrl(baseUrl: string | null, token: string): string | null {
  if (!baseUrl) return null;
  const url = new URL(baseUrl);
  url.searchParams.set("t", token);
  return url.toString();
}
