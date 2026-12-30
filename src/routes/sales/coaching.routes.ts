import { Router, type Request, type Response } from "express";
import { createSalesCoachingService, type SalesCoachingService } from "../../modules/sales/coaching.js";
import { SalesError } from "../../modules/sales/errors.js";
import { authorizeTradeSuperAdmin } from "../../modules/sales/trade-auth.js";

function coachingActorId(res: Response): string | null {
  const actor = res.locals.salesCoachingActorUid;
  return typeof actor === "string" && actor ? actor : null;
}

export function createSalesCoachingRouter(options: { service?: SalesCoachingService } = {}) {
  const router = Router();
  const service = options.service ?? createSalesCoachingService();
  router.use(async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const auth = await authorizeTradeSuperAdmin(req);
      if (!auth.ok) { res.status(auth.status).json({ error: auth.error }); return; }
      res.locals.salesCoachingActorUid = auth.actor.uid;
      next();
    } catch {
      res.status(503).json({ error: "Could not verify Trade super-admin access. Try again." });
    }
  });

  const respond = (run: (req: Request, actor: string, signal?: AbortSignal) => Promise<unknown>) => async (req: Request, res: Response) => {
    const actor = coachingActorId(res);
    if (!actor) { res.status(403).json({ error: "Sign in as a Trade super admin." }); return; }
    const controller = new AbortController();
    res.once("close", () => { if (!res.writableEnded) controller.abort(); });
    try {
      const result = await run(req, actor, controller.signal);
      if (!res.destroyed) res.json(result);
    } catch (error) {
      if (error instanceof SalesError) { if (!res.destroyed) res.status(error.status).json({ error: error.message, code: error.code }); return; }
      console.error("[sales-coaching] Request failed", { route: req.route?.path ?? "", reason: error instanceof Error ? error.name : "unknown" });
      if (!res.destroyed) res.status(503).json({ error: "Sales Coaching is unavailable. Check its database migration and retry." });
    }
  };

  router.get("/", respond(async (_req, actor) => ({ ...(await service.overview()), viewerId: actor })));
  router.post("/drafts", respond((req, actor) => service.createDraft(req.body, actor)));
  router.put("/drafts/:id", respond((req, actor) => service.saveDraft(String(req.params.id ?? ""), req.body, actor)));
  router.post("/drafts/:id/test", respond((req, actor, signal) => service.runTests(String(req.params.id ?? ""), req.body, actor, signal)));
  router.post("/drafts/:id/publish", respond((req, actor) => service.publish(String(req.params.id ?? ""), req.body, actor)));
  router.post("/lessons/:lessonId/new-version", respond((req, actor) => service.createVersion(String(req.params.lessonId ?? ""), actor)));
  return router;
}

export default createSalesCoachingRouter();
