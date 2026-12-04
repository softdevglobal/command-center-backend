# 10. Admin pipeline API

**Goal:** a super admin can see the pipeline, correct it and pause the Sales Agent.

**Repo:** command-center-backend

## Read first
- `src/routes/sophie-mail.routes.ts` (`requireSuperAdminOrSetup` and `actorId`)
- `src/routes/index.ts`

## Do
Create `src/routes/sales-admin.routes.ts`, mounted at `/sales`, for signed-in super admins only.

| API | Does |
|---|---|
| `GET /api/sales/pipeline?product=&stage=&limit=&offset=` | Leads by stage |
| `GET /api/sales/leads/:id/timeline` | Stage events, outcomes and tasks |
| `PATCH /api/sales/leads/:id` | Correct allowed fields; stage changes need a reason |
| `POST /api/sales/pause` | `{ "paused": true }`, stored in the database |

- While paused, the sales MCP tools that write must refuse, and the greeting offers a human follow-up.
- Write each change to the system audit log.
- Add `tests/sales-admin.test.ts`.

## Don't
- Let the setup secret act as a person. Follow the `actorId` check.
- Add outbound approval yet.

## Acceptance
- Tests: no login 401, not super admin 403, pause blocks writes.
- Test added to `test:ai`; build and suite pass.
