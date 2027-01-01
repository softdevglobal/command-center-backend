import { Router, type Request, type RequestHandler, type Response } from "express";
import { requireSuperAdminOrSetup } from "../../middleware/super-admin-or-setup.middleware.js";
import { SalesError } from "../../modules/sales/errors.js";
import { createSalesTrainingService, type SalesTrainingService, type TrainingAction } from "../../modules/sales/training.js";
import { actorId } from "./call-scripts.routes.js";

/**
 * The Training Centre page (Command Center frontend). Mounted at /api/super-admin/sales-training.
 * Same sign-in as call scripts: a super admin's bearer token.
 */
export function createSalesTrainingRouter(options: { service?: SalesTrainingService; authorize?: RequestHandler } = {}) {
  const router = Router();
  const service = options.service ?? createSalesTrainingService();

  router.use(options.authorize ?? requireSuperAdminOrSetup, (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (!actorId(res)) { res.status(403).json({ error: "Sign in as a super admin to use the Training Centre." }); return; }
    next();
  });

  const handle = (run: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try { res.json(await run(req, res)); }
    catch (error) {
      if (error instanceof SalesError) { res.status(error.status).json({ error: error.message, code: error.code }); return; }
      console.error("[sales-training] Request failed", { path: req.route?.path ?? "", reason: error instanceof Error ? error.name : "unknown" });
      res.status(503).json({ error: "The Training Centre is unavailable right now. Try again." });
    }
  };
  const decide = (action: TrainingAction) => handle((req, res) => service.decide(
    String(req.params.lessonId ?? ""), Number(req.params.version), action, req.body,
    { id: actorId(res) as string, email: String(res.locals.superAdminAuth?.user?.email ?? "") },
  ));

  router.get("/lessons", handle(() => service.lessons()));
  router.get("/active", handle(() => service.active()));
  router.post("/lessons/:lessonId/versions/:version/approve", decide("approve"));
  router.post("/lessons/:lessonId/versions/:version/reject", decide("reject"));
  router.post("/lessons/:lessonId/versions/:version/retire", decide("retire"));
  router.delete("/lessons/:lessonId/versions/:version", handle((req, res) => service.remove(
    String(req.params.lessonId ?? ""), Number(req.params.version),
    { id: actorId(res) as string, email: String(res.locals.superAdminAuth?.user?.email ?? "") },
  )));
  return router;
}

export default createSalesTrainingRouter();
