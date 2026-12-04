import { Router, type Request, type RequestHandler, type Response } from "express";
import { getSuperAdminRoleForInsert } from "../config/supabase-app-role.js";
import { requireSuperAdminOrSetup } from "../middleware/super-admin-or-setup.middleware.js";
import { superAgentConfig, type SuperAgentConfig } from "../modules/super-agent/config.js";
import { SuperAgentError, type SuperAgent } from "../modules/super-agent/orchestrator.js";

/**
 * Command Center super admins review incidents, approve or reject proposed actions, retry the exception
 * queue and pause the Super Agent. Mounted at /api/super-agent. The setup secret cannot act as a person.
 */
function actorId(res: Response): string | null {
  const auth = res.locals.superAdminAuth;
  const roles = new Set([getSuperAdminRoleForInsert(), "super_admin", "super-admin", "superadmin"]);
  if (auth?.kind !== "bearer" || !auth.roles.some((role: string) => roles.has(role))) return null;
  return auth.user.id;
}

export function createSuperAgentRouter(options: { superAgent?: SuperAgent; authenticate?: RequestHandler; config?: () => SuperAgentConfig } = {}) {
  const router = Router();
  router.use(options.authenticate ?? requireSuperAdminOrSetup, (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (!actorId(res)) { res.status(403).json({ error: "Sign in as a super admin to use the Super Agent." }); return; }
    if (!(options.config ?? superAgentConfig)().enabled) { res.status(503).json({ error: "The Super Agent is turned off on this Command Center." }); return; }
    next();
  });
  const agent = async () => options.superAgent ?? (await import("../modules/super-agent/default.js")).defaultSuperAgent();
  const handle = (run: (agent: SuperAgent, req: Request, actor: string) => Promise<unknown>) => async (req: Request, res: Response) => {
    try { res.json(await run(await agent(), req, actorId(res)!)); }
    catch (error) {
      if (error instanceof SuperAgentError) { res.status(error.status).json({ error: error.message, code: error.code }); return; }
      console.error("[super-agent] Request failed", { reason: error instanceof Error ? error.name : "unknown" });
      res.status(503).json({ error: "The Super Agent is unavailable. Check that scripts/add-super-agent.sql has been applied." });
    }
  };
  const id = (req: Request) => String(req.params.id ?? "");
  router.get("/incidents", handle((sa, req) => sa.overview({ ...(req.query.status === "open" || req.query.status === "resolved" || req.query.status === "closed" ? { status: req.query.status } : {}) })));
  router.get("/incidents/:id", handle((sa, req) => sa.incidentDetail(id(req))));
  router.post("/incidents/:id/knowledge-search", handle((sa, req, actor) => sa.searchKnowledge(id(req), req.body, actor)));
  router.post("/actions/:id/approve", handle((sa, req, actor) => sa.approve(id(req), req.body, actor)));
  router.post("/actions/:id/reject", handle((sa, req, actor) => sa.reject(id(req), req.body, actor)));
  router.post("/actions/:id/retry", handle((sa, req, actor) => sa.retry(id(req), actor)));
  router.post("/settings/pause", handle((sa, req, actor) => sa.setPaused(req.body, actor)));
  return router;
}

export default createSuperAgentRouter();
