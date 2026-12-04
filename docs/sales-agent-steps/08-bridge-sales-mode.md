# 08. Voice bridge sales mode

**Goal:** an inbound call to a sales number gets the sales agent.

**Repos:** bmspro-voice-bridge, then one change in command-center-backend

## Read first (bridge)
- `src/routing/tenant-routing.mjs` (follow how `onboarding` is handled)
- `src/agents/registry.mjs`
- `src/agents/onboarding/onboarding-tools.mjs`
- `src/dialog/flows.mjs`
- `src/server/bridge.mjs` (search for `onboarding` and `activityConfig.mode`)

## Do (bridge)
1. `loadTenantRoutes`: add an optional `sales` setting from `BMSPRO_SALES_DIDS_JSON` and `BMSPRO_SALES_BRIDGE_SECRET`. Reject numbers shared with onboarding and a secret reused elsewhere.
2. `configForDid` and `resolveConfigForDid`: check sales numbers next to onboarding, before Trade discovery.
3. Add `src/agents/sales/sales-tools.mjs`, modelled on the onboarding tools. Allow only the eight tools from step 07.
4. `registry.mjs`: add the `sales` mode and a greeting that says it is an AI assistant.
5. `flows.mjs`: add a sales flow. List the writing tools as writes and require consent before `send_sign_up_link`.
6. `bridge.mjs`: add `sales` to the mode and brand mapping used for activity events, and give the sales tools a safe argument size limit.
7. Update `.env.example`. Add `tests/sales.test.mjs`.

## Do (backend, same release)
`src/routes/ai/ai-agent-activity.routes.ts` accepts only `receptionist`, `trade` and `onboarding`, and picks the secret by mode. Add `sales` to `mode` and `brand`, and check `AI_SALES_BRIDGE_SECRET` for it. Check the database constraint found in step 01. Without this, sales activity events are rejected.

## Don't
- Add any outbound dialling.
- Change how Black, Trade, Pink or onboarding calls route.

## Acceptance

```bash
# bridge
npm test
# backend
npm run build && npm run test:ai
```

- Staging test call: correct greeting, an answer from published knowledge, an outcome saved once.
- Existing onboarding and Trade numbers behave as before.

## Stop and report if
- No dedicated sales number is available, or Yeastar does not pass the caller's number through.
