# 07. Sales MCP tools

**Goal:** a separate endpoint that gives a sales call its instructions and tools.

**Repo:** command-center-backend

## Read first
- `src/routes/ai/onboarding-call.routes.ts` (copy this shape)
- `src/services/ai/live-onboarding.service.ts` (tool specifications and instructions)
- `src/routes/index.ts`
- `tests/ai-onboarding.test.ts`

## Do
1. Create `src/routes/ai/sales-call.routes.ts` and mount it at `/ai/mcp/sales-call`.
2. Settings:
   - `AI_SALES_ENABLED` (off by default; return 404 when off).
   - `AI_SALES_BRIDGE_SECRET`: 32+ characters, different from `AI_VOICE_BRIDGE_SECRET` and `AI_ONBOARDING_BRIDGE_SECRET`.
   - `AI_SALES_DIDS_JSON`: allowed numbers. Return 409 if one is mapped to a business or listed for onboarding.
3. Require headers `x-bmspro-did` and a UUID call ID. Compare secrets with `timingSafeEqual`.
4. Expose resource `bmspro://sales/call` with `mode: "sales"`, instructions and greeting. The greeting says the caller is talking to an AI.
5. Tools, each calling the step 06 service:

| Tool | Rule |
|---|---|
| `find_lead` | Uses the caller number the server holds for this call. If the bridge does not send it, say so and stop |
| `search_sales_knowledge` | Uses `searchSuperKnowledge` |
| `record_call_outcome` | One per call |
| `set_stage` | Limits from step 06 |
| `schedule_follow_up` | Future time, with the caller's agreement |
| `book_demo` | Creates a demo **request** until a calendar is chosen. Never say it is booked |
| `send_sign_up_link` | Requires recorded consent. Sends once per call, to a fixed approved link |
| `request_human` | Creates a handover task. Does not claim a transfer happened |

6. Instructions: answer plans and prices only from `search_sales_knowledge`. Never invent a discount. Never ask for passwords or card details.
7. Errors return a stable code and no private detail.
8. Add `tests/ai-sales-mcp.test.ts`.

## Don't
- Reuse the onboarding secret or give these tools to other modes.

## Acceptance
- Tests: disabled gives 404, wrong secret 401, unlisted number 403, link refused without consent, AI cannot set paid.
- Test added to `test:ai`; build and suite pass.

## Stop and report if
- The sign-up link, SMS sender or consent wording has not been approved.
