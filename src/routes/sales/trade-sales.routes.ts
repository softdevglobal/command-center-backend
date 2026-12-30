import { readSalesTranscript } from "../../modules/sales/transcripts.js";
import { createHmac } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { salesConfig, type SalesConfig } from "../../modules/sales/config.js";
import { SalesError } from "../../modules/sales/errors.js";
import { authorizeTradeSuperAdmin, type TradeSalesAuthorizer } from "../../modules/sales/trade-auth.js";
import { getLeadBrief, saveLeadBrief } from "../../modules/sales/lead-brief.js";
import type { DemoSlotsAdmin } from "../../modules/sales/demo-slots-admin.js";
import type { SalesService } from "../../modules/sales/service.js";
import type { Actor } from "../../modules/sales/types.js";

/**
 * The API behind Trade's Sales tab (bmspro-trade-adminpanel app/api/sales/*), mounted at /api/sales/trade.
 * Trade forwards the signed-in Trade super admin's Firebase token; Command Center checks it again here.
 */
export function createTradeSalesRouter(options: { service?: SalesService; authorize?: TradeSalesAuthorizer; config?: () => SalesConfig; slots?: DemoSlotsAdmin } = {}) {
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
  /** Demo times (the internal calendar). They need no SalesService, only the slot admin. */
  const slotsAdmin = async () => options.slots ?? (await import("../../modules/sales/default.js")).demoSlotsAdmin;
  const handleSlots = (status: number, run: (slots: DemoSlotsAdmin, req: Request, actor: Actor) => Promise<unknown>) =>
    async (req: Request, res: Response) => {
      try { res.status(status).json(await run(await slotsAdmin(), req, res.locals.salesActor as Actor)); }
      catch (error) {
        if (error instanceof SalesError) { res.status(error.status).json({ error: error.message, code: error.code }); return; }
        console.error("[sales] Demo times request failed", { path: req.route?.path ?? "", reason: error instanceof Error ? error.name : "unknown" });
        res.status(503).json({ error: "Demo times are unavailable right now. Try again in a moment." });
      }
    };
  const param = (req: Request, name: string) => String(req.params[name] ?? "");
  const query = (req: Request, name: string) => (typeof req.query[name] === "string" ? req.query[name] as string : undefined);
  const tenantId = () => {
    const id = (options.config ?? salesConfig)().tenantId;
    if (!id) throw new SalesError(503, "NOT_CONFIGURED", "Trade Sales is not configured on this Command Center.");
    return id;
  };

  router.get("/demo-slots", handleSlots(200, slots => slots.list()));
  router.post("/demo-slots", handleSlots(201, (slots, req, actor) => slots.create(req.body, actor)));
  router.delete("/demo-slots/:id", handleSlots(200, (slots, req) => slots.cancel(param(req, "id"))));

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
  router.get("/leads/:id/brief", handle(200, (sales, req) => {
    void sales;
    return getLeadBrief(tenantId(), param(req, "id"));
  }));
  router.put("/leads/:id/brief", handle(200, (sales, req, actor) => {
    void sales;
    return saveLeadBrief(tenantId(), param(req, "id"), req.body, actor.id);
  }));
  router.get("/leads/:id/timeline", handle(200, (sales, req) => sales.admin.timeline(param(req, "id"))));

  router.get("/leads/:id/call-plans", handle(200, (sales, req) => sales.admin.listPlans(param(req, "id"))));
  router.post("/leads/:id/call-plans", handle(201, (sales, req, actor) => sales.admin.createPlan(param(req, "id"), req.body, actor)));
  router.post("/leads/:id/call-plans/:planId/cancel", handle(200, (sales, req, actor) => sales.admin.cancelPlan(param(req, "id"), param(req, "planId"), actor)));
  router.post("/leads/:id/call-plans/:planId/approve", handle(200, (sales, req, actor) => sales.admin.approvePlan(param(req, "id"), param(req, "planId"), req.body, actor)));
  router.post("/leads/:id/call-plans/:planId/outcome", handle(200, (sales, req, actor) => sales.admin.setPlanOutcome(param(req, "id"), param(req, "planId"), req.body, actor)));
  router.post("/leads/:id/call-plans/:planId/call-result", handle(200, (sales, req, actor) => sales.admin.saveCallResult(param(req, "id"), param(req, "planId"), req.body, actor)));
  router.post("/leads/:id/suppress", handle(200, (sales, req, actor) => sales.admin.suppressContact(param(req, "id"), req.body, actor)));
  router.get("/suppressions", handle(200, sales => sales.admin.listSuppressed()));
  router.post("/leads/:id/unsuppress", handle(200, (sales, req, actor) => sales.admin.removeSuppression(param(req, "id"), req.body, actor)));
  router.get("/leads/:id/call-readiness", handle(200, (sales, req) => sales.admin.callReadiness(param(req, "id"))));
  router.get("/leads/:id/memory", handle(200, (sales, req) => sales.admin.getMemory(param(req, "id"))));
  router.put("/leads/:id/memory", handle(200, (sales, req, actor) => sales.admin.saveMemory(param(req, "id"), req.body, actor)));
  router.delete("/leads/:id/memory", handle(200, (sales, req, actor) => sales.admin.deleteMemory(param(req, "id"), actor)));
  router.get("/leads/:id/handoff", handle(200, (sales, req) => sales.admin.handoffStatus(param(req, "id"))));
  router.post("/leads/:id/handoff", handle(200, (sales, req, actor) => sales.admin.setHandoff(param(req, "id"), req.body, actor)));
  router.post("/leads/:id/provision-request", handle(200, (sales, req, actor) => sales.admin.requestProvision(param(req, "id"), req.body, actor)));
  router.post("/leads/:id/dncr-check", handle(201, (sales, req, actor) => sales.admin.recordDncrCheck(param(req, "id"), req.body, actor)));
  router.delete("/leads/:id/call-plans/:planId", handle(200, (sales, req, actor) => sales.admin.deletePlan(param(req, "id"), param(req, "planId"), actor)));

  router.get("/leads/:id/call-plans/:planId/transcript", handle(200, async (sales,req)=>{
    const binding=await sales.admin.recordingBinding(param(req,"id"),param(req,"planId"));
    const tenantId=(options.config ?? salesConfig)().tenantId;
    if(!tenantId) throw new SalesError(503,"NOT_CONFIGURED","Sales scope is not configured.");
    return readSalesTranscript({tenantId,...binding});
  }));

  router.get("/leads/:id/call-plans/:planId/recording-context", handle(200, async (sales, req) => {
    if ((options.config ?? salesConfig)().recordingMode !== "on") return { context:null, reason:"Recording is off for Sales calls, so no recording details are kept or released." };
    const binding = await sales.admin.recordingBinding(param(req, "id"), param(req, "planId"));
    const config = (options.config ?? salesConfig)();
    if (!config.bridgeUrl || !config.controlSecret) throw new SalesError(503, "BRIDGE_NOT_CONFIGURED", "Sales Voice Bridge is not configured.");
    const url = new URL(`${config.bridgeUrl}/tinara-sales-call/status`);
    url.searchParams.set("id", binding.planId);
    const response = await fetch(url, { headers:{Authorization:`Bearer ${config.controlSecret}`}, redirect:"error", signal:AbortSignal.timeout(10000) });
    if (response.status === 404) return { context:null, reason:"Call timing is unavailable on the bridge." };
    if (!response.ok) throw new SalesError(503, "BRIDGE_UNAVAILABLE", "Cannot check Sales call timing.");
    const body = await response.json();
    if (body.recordingDeclined === true) return { context:null, reason:"The person asked to stop recording on this call. Do not release it; staff remove it from the phone system." };
    const context = body.recordingContext;
    if (!context) return { context:null, reason:"Recording is pending or call timing is unavailable." };
    if (context.numberHash !== createHmac("sha256", config.controlSecret).update(binding.phone).digest("hex") ||
        context.callId !== binding.callId || context.leadId !== binding.leadId ||
        !/^\+?\d{6,15}$/.test(context.callerId) || !/^\d{0,6}$/.test(context.dialPrefix ?? "") ||
        !Number.isSafeInteger(context.answeredAt) || !Number.isSafeInteger(context.endedAt) || context.endedAt < context.answeredAt)
      throw new SalesError(503, "CALL_BINDING_INVALID", "Sales call timing could not be verified.");
    return { context:{...binding, callerId:context.callerId, dialPrefix:context.dialPrefix ?? "", answeredAt:context.answeredAt, endedAt:context.endedAt} };
  }));

  router.get("/funnel-events", handle(200, (sales, req) => sales.admin.funnelEvents({ ...(query(req, "from") ? { from: query(req, "from") } : {}), ...(query(req, "to") ? { to: query(req, "to") } : {}) })));
  router.get("/costs", handle(200, (sales, req) => sales.admin.costs({ ...(query(req, "from") ? { from: query(req, "from") } : {}), ...(query(req, "to") ? { to: query(req, "to") } : {}) })));
  router.get("/metrics", handle(200, (sales, req) => sales.admin.metrics({ ...(query(req, "from") ? { from: query(req, "from") } : {}), ...(query(req, "to") ? { to: query(req, "to") } : {}) })));
  router.get("/stops", handle(200, sales => sales.admin.stops()));
  router.post("/stops", handle(201, (sales, req, actor) => sales.admin.raiseStop(req.body, actor)));
  router.post("/stops/:stopId/clear", handle(200, (sales, req, actor) => sales.admin.clearStop(param(req, "stopId"), req.body, actor)));
  router.get("/release-readiness", handle(200, sales => sales.admin.releaseReadiness()));
  router.post("/signoffs", handle(200, (sales, req, actor) => sales.admin.recordSignoff(req.body, actor)));
  router.get("/pipeline", handle(200, (sales, req) => sales.admin.pipeline(req.query)));
  router.get("/settings", handle(200, sales => sales.admin.settings()));
  router.post("/settings/pause", handle(200, (sales, req, actor) => sales.admin.setPaused(req.body, actor)));
  router.get("/holidays", handle(200, sales => sales.admin.holidays()));
  router.post("/holidays", handle(201, (sales, req, actor) => sales.admin.addHoliday(req.body, actor)));
  router.post("/holidays/remove", handle(200, (sales, req, actor) => sales.admin.removeHoliday(req.body, actor)));
  router.post("/holidays/years", handle(200, (sales, req, actor) => sales.admin.setHolidayYear(req.body, actor)));
  router.get("/leads/:id/consents", handle(200, (sales, req) => sales.admin.consents(param(req, "id"))));
  router.post("/leads/:id/consents", handle(201, (sales, req, actor) => sales.admin.recordConsent(param(req, "id"), req.body, actor)));
  router.get("/exceptions", handle(200, sales => sales.admin.exceptions()));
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
