# Signed product events

How a BMS Pro product tells Command Center that a sales lead has started a trial, paid or become active. Command Center uses these events to move the lead's stage. **Paid** and **active** are set only by these events: never by a person or by the AI.

Only Trade is connected today. Trade sends:

| Trade moment | Event |
|---|---|
| The owner of a business on a free trial activates their account | `trial.started` |
| Stripe pays the subscription's first invoice (`subscription_create`) | `subscription.paid` |
| Stripe pays the first renewal (`subscription_cycle`) | `account.active` |

Trade sends events only for a business linked to a lead: by the lead's sign-up link (`/onboard?salesRef=<lead id>`), or by a super admin in the Sales tab. Its event id is `trade:<type>:<hash of business and lead>`, so it is the same on every retry. Code: bmspro-trade-adminpanel `lib/sales/`.

## Endpoint

`POST {COMMAND_CENTER_API}/sales/events`

The endpoint is off unless `AI_SALES_EVENTS_ENABLED=true`. While it is off, it answers `404`.

## Headers

| Header | Value |
|---|---|
| `Content-Type` | `application/json` |
| `x-bmspro-product` | `trade` |
| `x-bmspro-timestamp` | Current Unix time in seconds |
| `x-bmspro-signature` | `v1=` followed by the hex HMAC-SHA256 of `"<timestamp>.<raw body>"` |

The key is the product's own secret. For Trade that is `SALES_EVENTS_SECRET_TRADE`. It must be at least 32 characters, and it must not be used for anything else.

Sign the exact bytes you send. If the body is re-serialised after signing, the signature will not match.

A timestamp more than 5 minutes from Command Center's clock is refused.

## Body

```json
{
  "eventId": "evt_01HZX3Q8K2",
  "type": "trial.started",
  "product": "trade",
  "businessRef": "trade-business-id",
  "leadRef": "64-character lead id from the sign-up link",
  "occurredAt": "2026-12-07T00:00:00.000Z"
}
```

| Field | Rules |
|---|---|
| `eventId` | 8–100 characters: letters, digits, and `_ . : -`. Unique per event. A retry must reuse the same id. |
| `type` | One of `trial.started`, `subscription.paid` or `account.active`. |
| `product` | Must match the `x-bmspro-product` header. |
| `businessRef` | The product's own id for the business (1–128 characters). |
| `leadRef` | Optional. The Sales lead id (64 lowercase hex characters), carried through the sign-up link. |
| `occurredAt` | ISO 8601 time, with a time zone offset. |

Any other field is refused.

## What each event does

| Event | Lead moves to |
|---|---|
| `trial.started` | trial |
| `subscription.paid` | paid |
| `account.active` | active |

A lead only moves **forward**, in this order: screen, qualify, demo, trial, paid, active. A lost lead can still move forward when an event arrives. An event that arrives late (for example, `trial.started` after `subscription.paid`) is stored and does nothing.

Command Center never matches an event to a lead by business name, phone number or email. With no `leadRef`, or a `leadRef` that matches no lead, the event is stored as `unmatched` for a person to link.

### Unmatched events

A Trade super admin sees unmatched events in Trade's Sales tab (**Trade account events**), through the Sales API:

- `GET /api/sales/trade/events/unmatched`: the newest 100, with event id, type, business ref, lead ref and times.
- `POST /api/sales/trade/events/:eventId/dismiss` with `{ "reason": "..." }` (optional, up to 200 characters): marks one unmatched event `ignored`, audited as `product_event.dismissed`. Any other status returns `404`.

To link instead, the person links the business to a lead in Trade, and Trade sends the business's events again with that `leadRef`. When an event for a business reaches a lead, Command Center marks the earlier unmatched events for the same `businessRef` as `ignored` with that lead (audited as `product_event.superseded`). They never move a stage themselves.

## Responses

| Status | Body | Meaning |
|---|---|---|
| `200` | `{ "accepted": true, "status": "processed" }` | The lead moved. |
| `200` | `{ "accepted": true, "status": "ignored" }` | Stored. The lead was already at or past that stage. |
| `200` | `{ "accepted": true, "status": "unmatched" }` | Stored for a person to link. |
| `200` | `{ "accepted": true, "status": "duplicate" }` | This `eventId` was already received. Nothing changed. |
| `400` | `{ "error": "...", "code": "INVALID_INPUT" }` | The body is malformed. Fix it; do not retry it unchanged. |
| `401` | `{ "error": "..." }` | The signature is invalid, or the timestamp is too old. |
| `403` | `{ "error": "..." }` | Unknown product, or the body's product does not match the header. |
| `404` | | Events are turned off. |
| `503` | `{ "error": "..." }` | Not stored. Retry later with the same `eventId`. |

Retry only a `503` or a network failure, with backoff and the same `eventId`. Duplicates are safe.

## Example (Node)

```ts
import { createHmac, randomUUID } from "node:crypto";

const body = JSON.stringify({
  eventId: `trade_${randomUUID()}`, type: "trial.started", product: "trade",
  businessRef, leadRef, occurredAt: new Date().toISOString(),
});
const timestamp = Math.floor(Date.now() / 1000);
const signature = `v1=${createHmac("sha256", process.env.SALES_EVENTS_SECRET_TRADE!).update(`${timestamp}.${body}`).digest("hex")}`;
await fetch(`${commandCenterApi}/sales/events`, {
  method: "POST",
  headers: { "Content-Type": "application/json", "x-bmspro-product": "trade", "x-bmspro-timestamp": String(timestamp), "x-bmspro-signature": signature },
  body,
});
```

Never log the secret or the signature.
