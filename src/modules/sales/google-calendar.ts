import { createHash, createSign } from "node:crypto";

import type { DemoCalendar } from "./demo-calendar.js";
import { CalendarHttpError, createEventCalendar, demoGridFromEnv, type CalendarEvent, type EventStore, type NewEvent } from "./event-calendar.js";

/**
 * Google Calendar as the demo calendar (AI_SALES_CALENDAR_PROVIDER=google). It signs in as a service account that has been
 * shared on one calendar with "Make changes to events". It never reads any other calendar.
 *
 * GOOGLE_CALENDAR_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_SERVICE_ACCOUNT_KEY (the private key, newlines may be written \n).
 * Not yet exercised against the real Google API: it is tested against a fake of it.
 */
export type GoogleConfig = { calendarId: string; clientEmail: string; privateKey: string };
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const b64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");
const SCOPE = "https://www.googleapis.com/auth/calendar";
const API = "https://www.googleapis.com/calendar/v3/calendars";

export function googleConfigFromEnv(env: NodeJS.ProcessEnv = process.env): GoogleConfig | null {
  const calendarId = env.GOOGLE_CALENDAR_ID?.trim(), clientEmail = env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim(), privateKey = env.GOOGLE_SERVICE_ACCOUNT_KEY?.replace(/\\n/g, "\n").trim();
  return calendarId && clientEmail && privateKey ? { calendarId, clientEmail, privateKey } : null;
}

type GoogleEvent = {
  id: string; status?: string; etag?: string; transparency?: string;
  start?: { dateTime?: string }; end?: { dateTime?: string };
  extendedProperties?: { private?: Record<string, string> };
};

export function createGoogleEventStore(config: GoogleConfig, deps: { fetch?: Fetch; now?: () => Date } = {}): EventStore {
  const http = deps.fetch ?? ((url, init) => fetch(url, init));
  const now = deps.now ?? (() => new Date());
  let token: { value: string; expires: number } | null = null;

  async function accessToken(): Promise<string> {
    if (token && token.expires > now().getTime() + 60_000) return token.value;
    const iat = Math.floor(now().getTime() / 1000);
    const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iss: config.clientEmail, scope: SCOPE, aud: "https://oauth2.googleapis.com/token", iat, exp: iat + 3600 }))}`;
    const assertion = `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(config.privateKey).toString("base64url")}`;
    const response = await http("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString() });
    if (!response.ok) throw new CalendarHttpError(response.status, "Google refused the sign-in.");
    const body = await response.json() as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new CalendarHttpError(502, "Google sent no access token.");
    token = { value: body.access_token, expires: now().getTime() + (body.expires_in ?? 3600) * 1000 };
    return token.value;
  }
  async function call(path: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
    const response = await http(`${API}/${encodeURIComponent(config.calendarId)}/events${path}`, { ...init, headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json", ...(init.headers ?? {}) } });
    return response;
  }
  // The event id is derived from the slot, so Google itself refuses a second hold of the same time (409).
  const eventId = (slotId: string) => createHash("sha256").update(`tinara-demo-slot:${config.calendarId}:${slotId}`).digest("hex").slice(0, 40);
  const body = (event: { startsAt?: string; endsAt?: string; state: string; keyHash: string; heldUntil: string | null }) => ({
    ...(event.startsAt ? { start: { dateTime: event.startsAt }, end: { dateTime: event.endsAt } } : {}),
    summary: event.state === "booked" ? "BMS Pro demo (booked by Tinara)" : "BMS Pro demo (held by Tinara)",
    status: event.state === "booked" ? "confirmed" : "tentative",
    transparency: "opaque",
    extendedProperties: { private: { tinara: "1", state: event.state, keyHash: event.keyHash, heldUntil: event.heldUntil ?? "" } },
  });
  const read = (item: GoogleEvent): CalendarEvent | null => {
    if (item.status === "cancelled" || item.transparency === "transparent" || !item.start?.dateTime || !item.end?.dateTime) return null;
    const own = item.extendedProperties?.private ?? {};
    const isOwn = own.tinara === "1";
    return {
      id: item.id, startsAt: new Date(item.start.dateTime).toISOString(), endsAt: new Date(item.end.dateTime).toISOString(), own: isOwn,
      state: isOwn && (own.state === "held" || own.state === "booked") ? own.state : null, keyHash: isOwn ? own.keyHash ?? null : null, heldUntil: isOwn && own.heldUntil ? own.heldUntil : null, etag: item.etag ?? null,
    };
  };
  const must = async (response: Response, what: string) => { if (!response.ok) throw new CalendarHttpError(response.status, `Google ${what} failed (${response.status}).`); return response; };

  return {
    async list(from, to) {
      const events: CalendarEvent[] = [];
      let pageToken = "";
      for (let page = 0; page < 5; page += 1) {
        const query = new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: "true", showDeleted: "false", maxResults: "250", ...(pageToken ? { pageToken } : {}) });
        const data = await (await must(await call(`?${query.toString()}`), "list")).json() as { items?: GoogleEvent[]; nextPageToken?: string };
        for (const item of data.items ?? []) { const parsed = read(item); if (parsed) events.push(parsed); }
        if (!data.nextPageToken) break;
        pageToken = data.nextPageToken;
      }
      return events;
    },
    async create(event: NewEvent) {
      const id = eventId(event.slotId);
      const response = await call("", { method: "POST", body: JSON.stringify({ id, ...body(event) }) });
      if (response.status === 409) {
        // A deleted (released) hold keeps its id on Google. Bring it back; a live event with this id means the time is taken.
        const existing = await must(await call(`/${id}`), "read") ;
        const item = await existing.json() as GoogleEvent;
        if (item.status !== "cancelled") return null;
        const revived = await call(`/${id}`, { method: "PATCH", headers: item.etag ? { "if-match": item.etag } : {}, body: JSON.stringify(body(event)) });
        if (revived.status === 412) return null;
        return read(await (await must(revived, "revive")).json() as GoogleEvent);
      }
      return read(await (await must(response, "create")).json() as GoogleEvent);
    },
    async update(event, change) {
      const response = await call(`/${event.id}`, { method: "PATCH", headers: event.etag ? { "if-match": event.etag } : {}, body: JSON.stringify(body({ ...change })) });
      if (response.status === 412) return null;
      return read(await (await must(response, "update")).json() as GoogleEvent);
    },
    async remove(event) {
      const response = await call(`/${event.id}`, { method: "DELETE" });
      if (response.status === 404 || response.status === 410) return;
      await must(response, "delete");
    },
  };
}

export function createGoogleCalendar(config: GoogleConfig, deps: { fetch?: Fetch; now?: () => Date; holdMinutes: () => number }): DemoCalendar {
  return createEventCalendar({ name: "google", store: createGoogleEventStore(config, deps), grid: () => demoGridFromEnv(), holdMinutes: deps.holdMinutes, ...(deps.now ? { now: deps.now } : {}) });
}
