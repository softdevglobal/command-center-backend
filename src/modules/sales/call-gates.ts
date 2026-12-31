/**
 * The call gates from the Tinara pack (R02, "Keep the pilot behind gates"). Pure code: every function answers with a
 * reason code when a call must be held, or null when this one check passes. Every gate fails closed: a missing or
 * stale input holds the call. The service runs them at approval and again at dispatch.
 */
import { isValidTimeZone, localParts, withinCallingHours, zonedLocalToUtc } from "./time.js";

export const AU_STATES = ["NSW", "ACT", "VIC", "QLD", "SA", "WA", "TAS", "NT"] as const;
export type AuState = (typeof AU_STATES)[number];

/**
 * The states a time zone can mean. Sydney covers NSW and ACT, so both calendars apply (the stricter reading).
 * A zone not listed here has no known state, and a pilot call to it is held.
 */
const ZONE_STATES: Readonly<Record<string, readonly AuState[]>> = {
  "Australia/Sydney": ["NSW", "ACT"], "Australia/Canberra": ["ACT"], "Australia/ACT": ["ACT"], "Australia/NSW": ["NSW"],
  "Australia/Melbourne": ["VIC"], "Australia/Victoria": ["VIC"],
  "Australia/Brisbane": ["QLD"], "Australia/Queensland": ["QLD"],
  "Australia/Adelaide": ["SA"], "Australia/South": ["SA"],
  "Australia/Perth": ["WA"], "Australia/West": ["WA"],
  "Australia/Hobart": ["TAS"], "Australia/Tasmania": ["TAS"],
  "Australia/Darwin": ["NT"], "Australia/North": ["NT"],
};

export function statesForZone(timeZone: string): readonly AuState[] { return ZONE_STATES[timeZone] ?? []; }

/** National dates apply everywhere. State dates apply to that state only. `years` are the years someone has confirmed. */
export type HolidayCalendar = {
  years: ReadonlySet<number>;
  national: ReadonlySet<string>;
  byState: ReadonlyMap<AuState, ReadonlySet<string>>;
};

export const EMPTY_CALENDAR: HolidayCalendar = { years: new Set(), national: new Set(), byState: new Map() };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-12-25" is national; "VIC:2026-11-03" is for one state. Anything else is dropped. */
export function parseHolidays(holidays: string | undefined, years: string | undefined): HolidayCalendar {
  const national = new Set<string>();
  const byState = new Map<AuState, Set<string>>();
  for (const item of (holidays ?? "").split(",").map(part => part.trim()).filter(Boolean)) {
    const [first, second] = item.includes(":") ? item.split(":") : [undefined, item];
    if (!second || !DATE.test(second)) continue;
    if (first === undefined) { national.add(second); continue; }
    const state = first.toUpperCase();
    if (!(AU_STATES as readonly string[]).includes(state)) continue;
    const set = byState.get(state as AuState) ?? new Set<string>();
    set.add(second);
    byState.set(state as AuState, set);
  }
  const confirmed = new Set((years ?? "").split(",").map(part => Number(part.trim())).filter(year => Number.isInteger(year) && year >= 2024 && year <= 2100));
  return { years: confirmed, national, byState };
}

/** The configured calendar plus the dates and confirmed years added from the Sales tab. It only ever adds. */
export function mergeHolidays(base: HolidayCalendar, added: readonly { date: string; state: string }[], years: readonly number[]): HolidayCalendar {
  const national = new Set(base.national);
  const byState = new Map([...base.byState].map(([state, dates]) => [state, new Set(dates)] as const));
  for (const { date, state } of added) {
    if (!state) national.add(date);
    else byState.set(state as AuState, (byState.get(state as AuState) ?? new Set<string>()).add(date));
  }
  return { years: new Set([...base.years, ...years]), national, byState };
}

export type GateHold = { code: string; message: string };
const hold = (code: string, message: string): GateHold => ({ code, message });

export type WindowMode = "pilot" | "standard" | "anytime";

/**
 * Pilot: weekdays 09:00-17:00 in the recipient's time zone, never on a national or applicable state holiday, and only
 * in a year whose holiday dates someone has confirmed and for a time zone with a known state. Standard: the legal
 * telemarketing hours in time.ts plus the blocked dates. Anytime: no hour, day or holiday limit, for testing with your
 * own numbers.
 */
export function windowHold(input: { instant: Date; timeZone: string; mode: WindowMode; blockedDates: ReadonlySet<string>; calendar: HolidayCalendar }): GateHold | null {
  const { instant, timeZone, mode, blockedDates, calendar } = input;
  if (!isValidTimeZone(timeZone) || Number.isNaN(instant.getTime())) return hold("TIMEZONE_INVALID", "The contact's time zone or the call time is not valid, so the calling window cannot be checked.");
  if (mode === "anytime") return null;
  const local = localParts(instant, timeZone);
  const states = statesForZone(timeZone);
  const publicHoliday = calendar.national.has(local.date) || states.some(state => calendar.byState.get(state)?.has(local.date));
  if (mode === "standard") {
    if (publicHoliday) return hold("HOLIDAY", "That date is a public holiday where the contact is.");
    return withinCallingHours(instant, timeZone, blockedDates) ? null : hold("OUTSIDE_CALLING_WINDOW", "That time is outside the allowed calling hours for the contact's time zone.");
  }
  if (blockedDates.has(local.date)) return hold("HOLIDAY", "That date is blocked for calls.");
  if (!calendar.years.has(local.year)) return hold("HOLIDAY_CALENDAR_STALE", `No public holiday dates are confirmed for ${local.year}, so no pilot call can be made.`);
  if (!states.length) return hold("STATE_UNKNOWN", "The contact's time zone does not identify an Australian state, so holidays cannot be checked.");
  if (publicHoliday) return hold("HOLIDAY", "That date is a public holiday where the contact is.");
  const minutes = local.hour * 60 + local.minute;
  const weekday = local.weekday >= 1 && local.weekday <= 5;
  return weekday && minutes >= 9 * 60 && minutes < 17 * 60 ? null : hold("OUTSIDE_CALLING_WINDOW", "The pilot calls only on weekdays from 9am to 5pm in the contact's time zone.");
}

/** Counts calls already made to one lead, newest window only. `plans` need only these fields. */
export type DialledPlan = { id: string; dialled: boolean; dueAt: string; timezone: string };

export function attemptCapHold(input: {
  plans: readonly DialledPlan[]; excludePlanId?: string; now: Date; timeZone: string; maxInWindow: number; windowDays: number; maxPerDay: number;
}): GateHold | null {
  const since = input.now.getTime() - input.windowDays * 24 * 3600_000;
  const made = input.plans.filter(plan => plan.dialled && plan.id !== input.excludePlanId && new Date(plan.dueAt).getTime() >= since);
  if (made.length >= input.maxInWindow) return hold("ATTEMPT_CAP_REACHED", `This contact has already been called ${made.length} times in the last ${input.windowDays} days.`);
  const today = localParts(input.now, input.timeZone).date;
  if (made.filter(plan => localParts(new Date(plan.dueAt), input.timeZone).date === today).length >= input.maxPerDay) {
    return hold("DAILY_CAP_REACHED", "This contact has already been called today.");
  }
  return null;
}

export const DNCR_RESULTS = ["not_registered", "registered", "exempt"] as const;
export type DncrResult = (typeof DNCR_RESULTS)[number];
export type DncrEvidence = { result: DncrResult; checkedAt: string };

/** Evidence from a person's Do Not Call Register check on this number. Missing, stale or "registered" holds the call. */
export function dncrHold(input: { evidence: DncrEvidence | null; now: Date; maxAgeDays: number }): GateHold | null {
  const { evidence, now, maxAgeDays } = input;
  if (!evidence) return hold("DNCR_EVIDENCE_MISSING", "There is no Do Not Call Register check on record for this number.");
  if (evidence.result === "registered") return hold("DNCR_REGISTERED", "This number is on the Do Not Call Register.");
  const age = now.getTime() - new Date(evidence.checkedAt).getTime();
  if (!Number.isFinite(age) || age > maxAgeDays * 24 * 3600_000) return hold("DNCR_EVIDENCE_STALE", `The Do Not Call Register check is older than ${maxAgeDays} days.`);
  return null;
}

/**
 * When the calling window that `instant` is in closes, or null if it cannot be worked out. The backend gives the voice
 * bridge a "dispatch by" time no later than this, so a request that waits too long is refused at the last step.
 */
export function windowClosesAt(instant: Date, timeZone: string, mode: WindowMode): Date | null {
  if (mode === "anytime" || !isValidTimeZone(timeZone) || Number.isNaN(instant.getTime())) return null;
  const local = localParts(instant, timeZone);
  const closeHour = mode === "pilot" ? 17 : local.weekday === 6 ? 17 : 20;
  return zonedLocalToUtc(`${local.date}T${String(closeHour).padStart(2, "0")}:00`, timeZone);
}
