import { Router, type Request, type RequestHandler, type Response } from "express";
import { getSuperAdminRoleForInsert } from "../../config/supabase-app-role.js";
import { requireSuperAdminOrSetup } from "../../middleware/super-admin-or-setup.middleware.js";
import type { CallScriptsService } from "../../modules/sales/call-scripts-service.js";
import { SalesError } from "../../modules/sales/errors.js";

/**
 * The Call scripts page in Sophie Inbox (Command Center frontend). Mounted at /api/super-admin/sales-call-scripts.
 * Same sign-in as Sophie Mail: a super admin's bearer token. The setup secret carries no user, so it can not edit or publish.
 * Editing works while Sales is switched off; the worker only uses published scripts while SALES_CALL_SCRIPTS_ENABLED is true.
 */
export function actorId(res: Response): string | null {
  const auth = res.locals.superAdminAuth;
  const roles = new Set([getSuperAdminRoleForInsert(), "super_admin", "super-admin", "superadmin"]);
  if (auth?.kind !== "bearer" || !auth.roles.some((role: string) => roles.has(role))) return null;
  return auth.user.id;
}

export function createCallScriptsRouter(options: { service?: CallScriptsService; authorize?: RequestHandler } = {}) {
  const router = Router();
  const service = async () => options.service ?? (await import("../../modules/sales/default.js")).callScriptsService;

  router.use(options.authorize ?? requireSuperAdminOrSetup, (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (!actorId(res)) { res.status(403).json({ error: "Sign in as a super admin to edit call scripts." }); return; }
    next();
  });

  const handle = (status: number, run: (svc: CallScriptsService, req: Request, actor: string) => Promise<unknown> | unknown) =>
    async (req: Request, res: Response) => {
      try { res.status(status).json(await run(await service(), req, actorId(res) as string)); }
      catch (error) {
        if (error instanceof SalesError) { res.status(error.status).json({ error: error.message, code: error.code }); return; }
        console.error("[call-scripts] Request failed", { path: req.route?.path ?? "", reason: error instanceof Error ? error.name : "unknown" });
        res.status(503).json({ error: "Call scripts are unavailable right now. Check that scripts/add-sales-call-scripts.sql has been applied." });
      }
    };
  const key = (req: Request) => String(req.params.key ?? "");

  const ruleKey = (req: Request) => String(req.params.ruleKey ?? "");
  // The protected rules (booking, link, handoff, recording, brief, campaign, core safety text, demo screens). Publishing also needs a typed
  // confirmation and proof that the current draft was reviewed against the built-in text.
  router.get("/rules", handle(200, svc => svc.admin.rules.overview()));
  router.get("/rules/:ruleKey/diff", handle(200, (svc, req) => svc.admin.rules.diff(ruleKey(req))));
  router.post("/rules/:ruleKey/validate", handle(200, (svc, req) => svc.admin.rules.validate(ruleKey(req), req.body)));
  router.put("/rules/:ruleKey/draft", handle(200, (svc, req, actor) => svc.admin.rules.saveDraft(ruleKey(req), req.body, actor)));
  router.delete("/rules/:ruleKey/draft", handle(200, (svc, req, actor) => svc.admin.rules.discardDraft(ruleKey(req), actor)));
  router.post("/rules/:ruleKey/publish", handle(200, (svc, req, actor) => svc.admin.rules.publish(ruleKey(req), req.body, actor)));
  router.post("/rules/:ruleKey/rollback", handle(200, (svc, req, actor) => svc.admin.rules.rollback(ruleKey(req), req.body, actor)));

  router.get("/", handle(200, svc => svc.admin.overview()));
  router.get("/applied", handle(200, svc => svc.admin.applied()));
  router.post("/:key/validate", handle(200, (svc, req) => svc.admin.validate(key(req), req.body)));
  router.post("/:key/preview", handle(200, (svc, req) => svc.admin.preview(key(req), req.body)));
  router.put("/:key/draft", handle(200, (svc, req, actor) => svc.admin.saveDraft(key(req), req.body, actor)));
  router.delete("/:key/draft", handle(200, (svc, req, actor) => svc.admin.discardDraft(key(req), actor)));
  router.post("/:key/publish", handle(200, (svc, req, actor) => svc.admin.publish(key(req), actor)));
  router.post("/:key/rollback", handle(200, (svc, req, actor) => svc.admin.rollback(key(req), req.body, actor)));
  return router;
}

export default createCallScriptsRouter();
