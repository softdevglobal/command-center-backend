# 11. Product events

**Goal:** a lead becomes `trial`, `paid` or `active` only when a product says so.

**Repo:** command-center-backend

## Read first
- `src/app.ts` (note the raw body parser used for the OpenAI webhook, before the JSON parser)
- `src/modules/sales/stages.ts` from step 06

## Do
1. Add `POST /api/sales/events`. Flag `AI_SALES_EVENTS_ENABLED`, off by default.
2. One secret per product: `SALES_EVENTS_SECRET_BLACK`, `_TRADE`, `_PINK`.
3. Sign the timestamp and the raw body with HMAC-SHA256. Reject a timestamp older than 5 minutes. Compare with `timingSafeEqual`. Parse the raw body in `app.ts` before the JSON parser.
4. Body: `{ eventId, type, product, businessRef, leadRef?, occurredAt }`, with `type` one of `trial.started`, `subscription.paid`, `account.active`.
5. The product named in the body must match the secret used.
6. Store in `sales_events_inbox` first. A repeated `eventId` returns success and changes nothing.
7. Events may arrive out of order. Never move a lead backwards.
8. An event that matches no lead, or several, stays unprocessed for a person to link.
9. Add `tests/sales-events.test.ts` and document the format for the product teams in `docs/sales-events.md`.

## Don't
- Edit any product's Stripe webhook in this step. That is a separate task in each product repo.

## Acceptance
- Tests: bad signature, old timestamp, wrong product, repeat, out of order, unknown lead.
- Test added to `test:ai`; build and suite pass.

## Stop and report if
- There is no reliable way to link a product account to a lead. A human must choose one, such as a reference in the sign-up link.
