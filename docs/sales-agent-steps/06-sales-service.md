# 06. Sales service

**Goal:** all sales rules in code, in one place. Voice, chat and admin use the same functions.

**Repo:** command-center-backend

## Read first
- `src/services/sales-suburb-workshops.service.ts` and `src/services/shared/*sales*`
- `src/services/ai/onboarding.service.ts` (service and repository split, typed errors)

## Do
1. Create `src/modules/sales/` with `stages.ts`, `service.ts`, `repository.ts`, `errors.ts`.
2. `stages.ts` is pure code:

| From | AI may move to |
|---|---|
| screen | qualify, lost |
| qualify | demo, trial, lost |
| demo | trial, lost |
| trial | lost |

- Only a verified product event may set `paid` or `active` (step 11), or `trial` once a real trial exists.
- Decide with the human whether the AI may set `trial` at all. Default: no.
- A human super admin may correct any stage, with a reason.

3. `service.ts`: `findLeadByPhone`, `createInboundLead`, `recordCallOutcome`, `setStage`, `scheduleFollowUp`, `requestDemo`, `requestHuman`, `getContactPermission`, `setContactPermission`.
4. Normalise phone numbers before matching. If several leads match, return "ambiguous" and choose none.
5. Every stage change writes `sales_stage_events`. Repeating a request with the same dedupe key does nothing.
6. Respect the tenant on every query. Take the tenant from server settings (`AI_SALES_TENANT_ID`), never from the caller.
7. Add `tests/sales-service.test.ts`.

## Don't
- Treat a matching phone number as proof of identity. Do not read out lead history.

## Acceptance
- Tests prove the AI cannot set `paid` or `active`, duplicates are ignored and another tenant's lead is not returned.
- Test added to `test:ai`; build and suite pass.
