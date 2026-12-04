/** Time-zone helpers without a date library. */

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || timeZone.length > 64) return false;
  try { new Intl.DateTimeFormat("en-AU", { timeZone }); return true; }
  catch { return false; }
}

export type LocalParts = { year: number; month: number; day: number; hour: number; minute: number; weekday: number; date: string };

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function localParts(instant: Date, timeZone: string): LocalParts {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-AU", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short",
  }).formatToParts(instant).map(part => [part.type, part.value]));
  const year = Number(parts.year), month = Number(parts.month), day = Number(parts.day);
  return {
    year, month, day, hour: Number(parts.hour), minute: Number(parts.minute),
    weekday: WEEKDAYS[parts.weekday ?? ""] ?? 0,
    date: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

/**
 * Converts a wall-clock time ("2026-12-08T10:30") in a time zone to an instant.
 * Returns null for malformed input, or for a time that does not exist because clocks went forward.
 */
export function zonedLocalToUtc(local: string, timeZone: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!match || !isValidTimeZone(timeZone)) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const seen = localParts(new Date(guess), timeZone);
    const shown = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute);
    guess += wanted - shown;
  }
  const check = localParts(new Date(guess), timeZone);
  const same = check.year === year && check.month === month && check.day === day && check.hour === hour && check.minute === minute;
  return same ? new Date(guess) : null;
}

/**
 * Australian telemarketing calling hours, in the recipient's time zone: weekdays 9am to 8pm,
 * Saturday 9am to 5pm, never Sunday, and never on a configured blocked date (public holidays).
 */
export function withinCallingHours(instant: Date, timeZone: string, blockedDates: ReadonlySet<string> = new Set()): boolean {
  const local = localParts(instant, timeZone);
  if (blockedDates.has(local.date)) return false;
  const minutes = local.hour * 60 + local.minute;
  if (local.weekday === 0) return false;
  if (local.weekday === 6) return minutes >= 9 * 60 && minutes < 17 * 60;
  return minutes >= 9 * 60 && minutes < 20 * 60;
}

export function formatLocal(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-AU", { timeZone, dateStyle: "full", timeStyle: "short" }).format(instant);
}
