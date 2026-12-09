/**
 * Tinara's ten routes to one desktop demo (R02 pack, KB-03), and which of them the tested demo build can really show.
 * Pure code. The list of routes is fixed; which ones are verified comes from the environment, off by default, so
 * Tinara never offers a screen nobody has tested ("do not claim a feature exists until the tested demo can show it").
 */
export const DEMO_ROUTES = [
  "missed_calls", "inbox_overload", "quote_writing", "stale_quotes", "overdue_payments",
  "rescheduling", "existing_receptionist", "existing_software", "cost", "busy_send_info",
] as const;
export type DemoRoute = (typeof DEMO_ROUTES)[number];

export const isDemoRoute = (value: unknown): value is DemoRoute =>
  typeof value === "string" && (DEMO_ROUTES as readonly string[]).includes(value);

/** Keeps only known route ids, once each, in the fixed order. Unknown values are dropped, never passed on. */
export function parseVerifiedRoutes(value: string | undefined): ReadonlySet<DemoRoute> {
  const wanted = new Set((value ?? "").split(",").map(item => item.trim()).filter(Boolean));
  return new Set(DEMO_ROUTES.filter(route => wanted.has(route)));
}
