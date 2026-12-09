import { createHash, timingSafeEqual } from "node:crypto";

type Env = Readonly<Record<string, string | undefined>>;

/** Every shared secret Command Center knows about. A new secret must differ from all of them. */
export const KNOWN_SECRET_NAMES = [
  "SETUP_SECRET_KEY",
  "AI_VOICE_BRIDGE_SECRET",
  "AI_ONBOARDING_BRIDGE_SECRET",
  "AI_SALES_TRADE_SCOPE_SECRET",
  "AI_SALES_TRADE_CONTROL_SECRET",
  "SALES_EVENTS_SECRET_TRADE",
  "AGENT_LINK_TRADE_EVENTS_SECRET",
  "AGENT_LINK_TRADE_TASKS_SECRET",
  "AI_SALES_DEMO_LINK_SECRET",
  "SALES_DEMO_EVENTS_SECRET",
  "SALES_PROVISION_RESOLVED_SECRET",
] as const;

export type KnownSecretName = (typeof KNOWN_SECRET_NAMES)[number];

/**
 * Returns the secret only when it is at least 32 characters and not reused by any other known secret.
 * Otherwise returns null, so the feature that needs it stays unavailable.
 */
export function dedicatedSecret(name: KnownSecretName, env: Env = process.env): string | null {
  const value = env[name]?.trim() ?? "";
  if (value.length < 32) return null;
  for (const other of KNOWN_SECRET_NAMES) {
    if (other !== name && env[other]?.trim() === value) return null;
  }
  return value;
}

/** Constant-time comparison of two strings of any length. */
export function secretsMatch(supplied: string, expected: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return supplied.length > 0 && expected.length > 0 && timingSafeEqual(digest(supplied), digest(expected));
}
