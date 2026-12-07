import { Router, type Request, type Response } from "express";
import { salesConfig, type SalesConfig } from "../../modules/sales/config.js";
import { SalesError } from "../../modules/sales/errors.js";
import { authorizeTradeSuperAdmin, type TradeSalesAuthorizer } from "../../modules/sales/trade-auth.js";
import type { SalesService } from "../../modules/sales/service.js";
import type { Actor } from "../../modules/sales/types.js";

/**
 * The API behind Trade's Sales tab (bmspro-trade-adminpanel app/api/sales/*), mounted at /api/sales/trade.
 * Trade forwards the signed-in Trade super admin's Firebase token; Command Center checks it again here.
 */
export function createTradeSalesRouter(options: { service?: SalesService; authorize?: TradeSalesAuthorizer; config?: () => SalesConfig } = {}) {
  const router = Router();
  const service = async () => options.service ?? (await import("../../modules/sales/default.js")).salesService;

  router.use(async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (!(options.config ?? salesConfig)().enabled) { res.status(503).json({ error: "Trade Sales is turned off on this Command Center." }); return; }
    const auth = await (options.authorize ?? authorizeTradeSuperAdmin)(req);
    if (!auth.ok) { res.status(auth.status).json({ error: auth.error }); return; }
    res.locals.salesActor = { type: "human", id: `trade:${auth.actor.uid}` } satisfies Actor;
    next();
  });

  const handle = (status: number, run: (sales: SalesService, req: Request, actor: Actor) => Promise<unknown>) =>
    async (req: Request, res: Response) => {
      try { res.status(status).json(await run(await service(), req, res.locals.salesActor as Actor)); }
      catch (error) {
        if (error instanceof SalesError) { res.status(error.status).json({ error: error.message, code: error.code }); return; }
        console.error("[sales] Request failed", { path: req.route?.path ?? "", reason: error instanceof Error ? error.name : "unknown" });
        res.status(503).json({ error: "Sales is unavailable right now. Try again in a moment." });
      }
    };
  const param = (req: Request, name: string) => String(req.params[name] ?? "");
  const query = (req: Request, name: string) => (typeof req.query[name] === "string" ? req.query[name] as string : undefined);

  router.get("/leads", handle(200, (sales, req) => sales.admin.listLeads(query(req, "cursor"))));
  router.post("/leads", async (req, res, next) => {
    // A repeated request key returns the saved lead with 200 instead of 201.
    try {
      const sales = await service();
      const result = await sales.admin.createLead(req.body, res.locals.salesActor as Actor);
      res.status(result.created ? 201 : 200).json({ lead: result.lead });
    } catch (error) { next(error); }
  });
  router.patch("/leads/:id", handle(200, (sales, req, actor) => sales.admin.updateLead(param(req, "id"), req.body, actor)));
  router.delete("/leads/:id", handle(200, (sales, req, actor) => sales.admin.deleteLead(param(req, "id"), req.body ?? {}, actor)));
  router.get("/leads/:id/timeline", handle(200, (sales, req) => sales.admin.timeline(param(req, "id"))));

  router.get("/leads/:id/call-plans", handle(200, (sales, req) => sales.admin.listPlans(param(req, "id"))));
  router.post("/leads/:id/call-plans", handle(201, (sales, req, actor) => sales.admin.createPlan(param(req, "id"), req.body, actor)));
  router.post("/leads/:id/call-plans/:planId/cancel", handle(200, (sales, req, actor) => sales.admin.cancelPlan(param(req, "id"), param(req, "planId"), actor)));
  router.post("/leads/:id/call-plans/:planId/approve", handle(200, (sales, req, actor) => sales.admin.approvePlan(param(req, "id"), param(req, "planId"), req.body, actor)));
  router.post("/leads/:id/call-plans/:planId/outcome", handle(200, (sales, req, actor) => sales.admin.setPlanOutcome(param(req, "id"), param(req, "planId"), req.body, actor)));
  router.post("/leads/:id/call-plans/:planId/call-result", handle(200, (sales, req, actor) => sales.admin.saveCallResult(param(req, "id"), param(req, "planId"), req.body, actor)));
  router.delete("/leads/:id/call-plans/:planId", handle(200, (sales, req, actor) => sales.admin.deletePlan(param(req, "id"), param(req, "planId"), actor)));

  router.get("/pipeline", handle(200, (sales, req) => sales.admin.pipeline(req.query)));
  router.get("/settings", handle(200, sales => sales.admin.settings()));
  router.post("/settings/pause", handle(200, (sales, req, actor) => sales.admin.setPaused(req.body, actor)));
  router.get("/tasks", handle(200, sales => sales.admin.dueTasks()));
  router.post("/tasks/:taskId/done", handle(200, (sales, req, actor) => sales.admin.completeTask(param(req, "taskId"), actor)));
  router.get("/events/unmatched", handle(200, sales => sales.admin.unmatchedEvents()));
  router.post("/events/:eventId/dismiss", handle(200, (sales, req, actor) => sales.admin.dismissEvent(param(req, "eventId"), req.body ?? {}, actor)));

  router.use((error: unknown, req: Request, res: Response, _next: (error?: unknown) => void) => {
    if (error instanceof SalesError) { res.status(error.status).json({ error: error.message, code: error.code }); return; }
    console.error("[sales] Request failed", { path: req.path, reason: error instanceof Error ? error.name : "unknown" });
    res.status(503).json({ error: "Sales is unavailable right now. Try again in a moment." });
  });
  return router;
}

export default createTradeSalesRouter();
