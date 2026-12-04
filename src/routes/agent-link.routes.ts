import { Router } from "express";
import { LINK_SIGNATURE_HEADER, LINK_TIMESTAMP_HEADER, verifyLinkRequest } from "../modules/agent-link/signing.js";
import { superAgentConfig, type SuperAgentConfig } from "../modules/super-agent/config.js";
import { SuperAgentError, type SuperAgent } from "../modules/super-agent/orchestrator.js";

/**
 * Reports from product servers to the Super Agent (architecture notes §6), mounted at /api/agent-link.
 * app.ts gives /api/agent-link/events the raw request bytes, because the signature covers them exactly.
 */
export function createAgentLinkRouter(options: { superAgent?: SuperAgent; config?: () => SuperAgentConfig; now?: () => Date } = {}) {
  const router = Router();
  router.post("/events", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const config = (options.config ?? superAgentConfig)();
    if (!config.enabled) { res.status(404).json({ error: "The Super Agent is disabled." }); return; }
    const product = req.header("x-bmspro-product")?.trim();
    const secret = product === "trade" ? config.tradeEventsSecret : null;
    if (!product || !secret) { res.status(403).json({ error: "Unknown product." }); return; }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0 || req.body.length > 16_384) { res.status(400).json({ error: "Send the report as a JSON body." }); return; }
    const raw = req.body.toString("utf8");
    const verified = verifyLinkRequest({
      secret, rawBody: raw, timestamp: req.header(LINK_TIMESTAMP_HEADER), signature: req.header(LINK_SIGNATURE_HEADER),
      ...(options.now ? { now: options.now() } : {}),
    });
    if (!verified) { res.status(401).json({ error: "Invalid or stale signature." }); return; }
    let body: unknown;
    try { body = JSON.parse(raw); } catch { res.status(400).json({ error: "Invalid JSON." }); return; }
    if (typeof body !== "object" || body === null || (body as { product?: unknown }).product !== product) {
      res.status(403).json({ error: "The report's product does not match its signature." }); return;
    }
    try {
      const superAgent = options.superAgent ?? (await import("../modules/super-agent/default.js")).defaultSuperAgent();
      const result = await superAgent.receive(body);
      res.status(result.duplicate ? 200 : 202).json({ accepted: true, duplicate: result.duplicate });
    } catch (error) {
      if (error instanceof SuperAgentError) { res.status(error.status).json({ error: error.message, code: error.code }); return; }
      console.error("[agent-link] Report not stored", { reason: error instanceof Error ? error.name : "unknown" });
      res.status(503).json({ error: "The report was not stored. Retry with the same event id." });
    }
  });
  return router;
}

export default createAgentLinkRouter();
