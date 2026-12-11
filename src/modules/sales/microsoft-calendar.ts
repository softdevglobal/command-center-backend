import { createHash } from "node:crypto";

import type { DemoCalendar } from "./demo-calendar.js";
import { CalendarHttpError, createEventCalendar, demoGridFromEnv, type CalendarEvent, type EventStore, type NewEvent } from "./event-calendar.js";

/**
 * Microsoft 365 (Outlook) as the demo calendar (AI_SALES_CALENDAR_PROVIDER=microsoft), through Microsoft Graph with an app
 * registration (client credentials) that has Calendars.ReadWrite. Restrict it to the one mailbox with an application access
 * policy. It never reads any other mailbox.
 *
 * MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET, MS_CALENDAR_USER (the mailbox address that owns the calendar).
 * Not yet exercised against the real Graph API: it is tested against a fake of it.
 *
 * Graph cannot refuse a duplicate event, so duplicates are prevented by an idempotent create (transactionId from the slot and
 * key) plus the look-again step in event-calendar.ts.
 */
export type MicrosoftConfig = { tenantId: string; clientId: string; clientSecret: string; user: string };
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export function microsoftConfigFromEnv(env: NodeJS.ProcessEnv = process.env): MicrosoftConfig | null {
  const tenantId = env.MS_TENANT_ID?.trim(), clientId = env.MS_CLIENT_ID?.trim(), clientSecret = env.MS_CLIENT_SECRET?.trim(), user = env.MS_CALENDAR_USER?.trim();
  return tenantId && clientId && clientSecret && user ? { tenantId, clientId, clientSecret, user } : null;
}

type GraphEvent = {
  id: string; "@odata.etag"?: string; isCancelled?: boolean; showAs?: string; categories?: string[];
  start?: { dateTime?: string }; end?: { dateTime?: string };
};
const MARK = "tinara-demo";
const GRAPH = "https://graph.microsoft.com/v1.0";
// Graph returns UTC wall-clock text without a zone when asked for UTC.
const asUtc = (text: string) => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(text) ? text : `${text}Z`).toISOString();

export function createMicrosoftEventStore(config: MicrosoftConfig, deps: { fetch?: Fetch; now?: () => Date } = {}): EventStore {
  const http = deps.fetch ?? ((url, init) => fetch(url, init));
  const now = deps.now ?? (() => new Date());
  let token: { value: string; expires: number } | null = null;

  async function accessToken(): Promise<string> {
    if (token && token.expires > now().getTime() + 60_000) return token.value;
    const response = await http(`https://login.microsoftonline.com/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: config.clientId, client_secret: config.clientSecret, scope: "https://graph.microsoft.com/.default" }).toString(),
    });
    if (!response.ok) throw new CalendarHttpError(response.status, "Microsoft refused the sign-in.");
    const body = await response.json() as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new CalendarHttpError(502, "Microsoft sent no access token.");
    token = { value: body.access_token, expires: now().getTime() + (body.expires_in ?? 3600) * 1000 };
    return token.value;
  }
  async function call(path: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
    return http(`${GRAPH}/users/${encodeURIComponent(config.user)}${path}`, { ...init, headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json", prefer: 'outlook.timezone="UTC"', ...(init.headers ?? {}) } });
  }
  const categories = (state: string, keyHash: string, heldUntil: string | null) => [MARK, `state:${state}`, `key:${keyHash}`, ...(heldUntil ? [`until:${heldUntil}`] : [])];
  const read = (item: GraphEvent): CalendarEvent | null => {
    if (item.isCancelled || item.showAs === "free" || !item.start?.dateTime || !item.end?.dateTime) return null;
    const tags = item.categories ?? [], own = tags.includes(MARK);
    const tag = (prefix: string) => tags.find(value => value.startsWith(prefix))?.slice(prefix.length) ?? null;
    const state = tag("state:");
    return {
      id: item.id, startsAt: asUtc(item.start.dateTime), endsAt: asUtc(item.end.dateTime), own,
      state: own && (state === "held" || state === "booked") ? state : null, keyHash: own ? tag("key:") : null, heldUntil: own ? tag("until:") : null, etag: item["@odata.etag"] ?? null,
    };
  };
  const must = async (response: Response, what: string) => { if (!response.ok) throw new CalendarHttpError(response.status, `Microsoft ${what} failed (${response.status}).`); return response; };
  const fields = (state: string, keyHash: string, heldUntil: string | null) => ({
    subject: state === "booked" ? "BMS Pro demo (booked by Tinara)" : "BMS Pro demo (held by Tinara)",
    showAs: state === "booked" ? "busy" : "tentative", categories: categories(state, keyHash, heldUntil),
  });

  return {
    async list(from, to) {
      const events: CalendarEvent[] = [];
      let url: string | null = `/calendarView?${new URLSearchParams({ startDateTime: from, endDateTime: to, $top: "100", $select: "id,start,end,showAs,isCancelled,categories" }).toString()}`;
      for (let page = 0; url && page < 5; page += 1) {
        const data = await (await must(await call(url), "list")).json() as { value?: GraphEvent[]; "@odata.nextLink"?: string };
        for (const item of data.value ?? []) { const parsed = read(item); if (parsed) events.push(parsed); }
        url = data["@odata.nextLink"] ? data["@odata.nextLink"].replace(`${GRAPH}/users/${encodeURIComponent(config.user)}`, "") : null;
      }
      return events;
    },
    async create(event: NewEvent) {
      const transactionId = createHash("sha256").update(`tinara-demo:${config.user}:${event.slotId}:${event.keyHash}`).digest("hex").slice(0, 36);
      const response = await call("/events", { method: "POST", body: JSON.stringify({ ...fields(event.state, event.keyHash, event.heldUntil), start: { dateTime: event.startsAt.replace("Z", ""), timeZone: "UTC" }, end: { dateTime: event.endsAt.replace("Z", ""), timeZone: "UTC" }, transactionId }) });
      return read(await (await must(response, "create")).json() as GraphEvent);
    },
    async update(event, change) {
      const response = await call(`/events/${encodeURIComponent(event.id)}`, { method: "PATCH", headers: event.etag ? { "if-match": event.etag } : {}, body: JSON.stringify(fields(change.state, change.keyHash, change.heldUntil)) });
      if (response.status === 412 || response.status === 404) return null;
      return read(await (await must(response, "update")).json() as GraphEvent);
    },
    async remove(event) {
      const response = await call(`/events/${encodeURIComponent(event.id)}`, { method: "DELETE" });
      if (response.status === 404) return;
      await must(response, "delete");
    },
  };
}

export function createMicrosoftCalendar(config: MicrosoftConfig, deps: { fetch?: Fetch; now?: () => Date; holdMinutes: () => number }): DemoCalendar {
  return createEventCalendar({ name: "microsoft", store: createMicrosoftEventStore(config, deps), grid: () => demoGridFromEnv(), holdMinutes: deps.holdMinutes, ...(deps.now ? { now: deps.now } : {}) });
}
