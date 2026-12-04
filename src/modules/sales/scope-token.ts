import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/**
 * A short-lived token the worker gives the voice bridge for one approved call. The sales call tools
 * accept only this token, and only for its lead, plan, call and number. Format: sst1.<payload>.<signature>.
 */
const payloadSchema = z.object({
  v: z.literal(1),
  product: z.literal("trade"),
  tenantId: z.string().min(1).max(80),
  leadId: z.string().regex(/^[a-f0-9]{64}$/),
  planId: z.string().regex(/^[a-f0-9]{64}$/),
  callId: z.string().uuid(),
  phone: z.string().regex(/^\+61[23478]\d{8}$/),
  exp: z.number().int().positive(),
}).strict();

export type CallScope = Omit<z.infer<typeof payloadSchema>, "v" | "exp"> & { expiresAt: Date };

export const SCOPE_TOKEN_TTL_MS = 60 * 60_000;

const sign = (payload: string, secret: string) => createHmac("sha256", secret).update(`sst1.${payload}`).digest("base64url");

export function createScopeToken(scope: Omit<CallScope, "expiresAt">, secret: string, now = new Date()): string {
  const payload = Buffer.from(JSON.stringify({ v: 1, ...scope, exp: now.getTime() + SCOPE_TOKEN_TTL_MS })).toString("base64url");
  return `sst1.${payload}.${sign(payload, secret)}`;
}

/** Null for a malformed, tampered or expired token. */
export function verifyScopeToken(token: string, secret: string, now = new Date()): CallScope | null {
  const match = /^sst1\.([A-Za-z0-9_-]{20,2000})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match?.[1] || !match[2]) return null;
  const expected = Buffer.from(sign(match[1], secret));
  const supplied = Buffer.from(match[2]);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return null;
  let decoded: unknown;
  try { decoded = JSON.parse(Buffer.from(match[1], "base64url").toString("utf8")); }
  catch { return null; }
  const parsed = payloadSchema.safeParse(decoded);
  if (!parsed.success || parsed.data.exp <= now.getTime()) return null;
  const { v: _version, exp, ...scope } = parsed.data;
  return { ...scope, expiresAt: new Date(exp) };
}
