# 09. Follow-up worker

**Goal:** due tasks reach a person on time.

**Repo:** command-center-backend

## Read first
- `src/server.ts` and `src/jobs/` (empty today)
- Trade `lib/ai/agent/events.ts` and `config.ts` (leases, attempts, dedupe), on branch `ai-agent-development`

## Do
1. Create `src/jobs/sales-tasks.worker.ts`, run as its own process: add `npm run worker:sales`.
2. Add a database function that claims due tasks with `for update skip locked`, so two workers never take the same one. Put it in `scripts/add-sales-worker.sql`, with execute limited to `service_role`.
3. Each claim sets a lease and raises `attempts`. After 5 attempts, mark the task `failed` and show it to a person.
4. A due task creates a reminder for a human agent. Reuse an existing in-app notification if there is one, and report which.
5. Flag `AI_SALES_WORKER_ENABLED`, off by default. Stop cleanly on shutdown.
6. Add `tests/sales-worker.test.ts`.

## Don't
- Place calls, or send SMS or email to leads.

## Acceptance
- Tests: no double claim, expired lease is retried, disabled worker does nothing.
- Test added to `test:ai`; build and suite pass.

## Stop and report if
- The hosting cannot run a second long-lived process.
