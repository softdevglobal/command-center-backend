import { createHmac, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { salesConfig, type SalesConfig } from "../../modules/sales/config.js";
import { SalesError } from "../../modules/sales/errors.js";
import type { SalesService } from "../../modules/sales/service.js";

/**
 * Signed product events (docs/sales-events.md), mounted at /api/sales/events. app.ts gives this path the
 * raw request bytes, because the signature covers them exactly.
 *
 * Headers: x-bmspro-product, x-bmspro-timestamp (Unix seconds), x-bmspro-signature: v1=<hex HMAC-SHA256 of
 * "<timestamp>.<raw body>" with that product's secret>.
 */
const MAX_SKEW_SECONDS = 300;

export function signSalesEvent(secret: string, timestamp: number, rawBody: string): string {
  return `v1=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}`;
}

export function createSalesEventsRouter(options: { service?: SalesService; config?: () => SalesConfig; now?: () => Date } = {}) {
  const router = Router();
  router.post("/", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const config = (options.config ?? salesConfig)();
    if (!config.eventsEnabled) { res.status(404).json({ error: "Product events are disabled." }); return; }
    const product = req.header("x-bmspro-product")?.trim();
    // One secret per product. Only Trade is connected today.
    const secret = product === "trade" ? config.eventsSecret : null;
    if (!product || !secret) { res.status(403).json({ error: "Unknown product." }); return; }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0 || req.body.length > 16_384) { res.status(400).json({ error: "Send the event as a JSON body." }); return; }
    const timestamp = Number(req.header("x-bmspro-timestamp"));
    const nowSeconds = Math.floor((options.now?.() ?? new Date()).getTime() / 1000);
    if (!Number.isInteger(timestamp) || Math.abs(nowSeconds - timestamp) > MAX_SKEW_SECONDS) { res.status(401).json({ error: "Stale or invalid timestamp." }); return; }
    const raw = req.body.toString("utf8");
    const expected = Buffer.from(signSalesEvent(secret, timestamp, raw));
    const supplied = Buffer.from(req.header("x-bmspro-signature")?.trim() ?? "");
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) { res.status(401).json({ error: "Invalid signature." }); return; }
    let body: unknown;
    try { body = JSON.parse(raw); }
    catch { res.status(400).json({ error: "Invalid JSON." }); return; }
    if (typeof body !== "object" || body === null || (body as { product?: unknown }).product !== product) {
      res.status(403).json({ error: "The event's product does not match its signature." }); return;
    }
    try {
      const service = options.service ?? (await import("../../modules/sales/default.js")).salesService;
      const result = await service.handleProductEvent(body);
      res.status(200).json({ accepted: true, status: result.status });
    } catch (error) {
      if (error instanceof SalesError) { res.status(error.status).json({ error: error.message, code: error.code }); return; }
      console.error("[sales-events] Event failed", { reason: error instanceof Error ? error.name : "unknown" });
      res.status(503).json({ error: "The event was not stored. Retry with the same event id." });
    }
  });
  return router;
}

export default createSalesEventsRouter();

/**
 * Signed facts from the demo environment, mounted at /api/sales/demo-events with its own secret
 * (SALES_DEMO_EVENTS_SECRET) and switch (AI_SALES_DEMO_EVENTS_ENABLED). Same signing scheme as product events.
 */
export function createDemoEventsRouter(options: { service?: SalesService; config?: () => SalesConfig; now?: () => Date } = {}) {
  const router = Router();
  router.post("/", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const config = (options.config ?? salesConfig)();
    if (!config.demoEventsEnabled) { res.status(404).json({ error: "Demo events are disabled." }); return; }
    const secret = config.demoEventsSecret;
    if (!secret) { res.status(403).json({ error: "Demo events are not configured." }); return; }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0 || req.body.length > 16_384) { res.status(400).json({ error: "Send the event as a JSON body." }); return; }
    const timestamp = Number(req.header("x-bmspro-timestamp"));
    const nowSeconds = Math.floor((options.now?.() ?? new Date()).getTime() / 1000);
    if (!Number.isInteger(timestamp) || Math.abs(nowSeconds - timestamp) > MAX_SKEW_SECONDS) { res.status(401).json({ error: "Stale or invalid timestamp." }); return; }
    const raw = req.body.toString("utf8");
    const expected = Buffer.from(signSalesEvent(secret, timestamp, raw));
    const supplied = Buffer.from(req.header("x-bmspro-signature")?.trim() ?? "");
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) { res.status(401).json({ error: "Invalid signature." }); return; }
    let body: unknown;
    try { body = JSON.parse(raw); }
    catch { res.status(400).json({ error: "Invalid JSON." }); return; }
    try {
      const service = options.service ?? (await import("../../modules/sales/default.js")).salesService;
      const result = await service.handleDemoEvent(body);
      res.status(200).json({ accepted: true, status: result.status });
    } catch (error) {
      if (error instanceof SalesError) { res.status(error.status).json({ error: error.message, code: error.code }); return; }
      console.error("[sales-demo-events] Event failed", { reason: error instanceof Error ? error.name : "unknown" });
      res.status(503).json({ error: "The event was not stored. Retry with the same event id." });
    }
  });
  return router;
}

export const demoEventsRoutes = createDemoEventsRouter();

/**
 * Trade's TenantProvisionResolved.v1 answer, mounted at /api/sales/provision-resolved with its own secret
 * (SALES_PROVISION_RESOLVED_SECRET) and switch (AI_SALES_PROVISION_ENABLED). Same signing scheme as product events.
 */
export function createProvisionResolvedRouter(options: { service?: SalesService; config?: () => SalesConfig; now?: () => Date } = {}) {
  const router = Router();
  router.post("/", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const config = (options.config ?? salesConfig)();
    if (!config.provisionEnabled) { res.status(404).json({ error: "Provision answers are disabled." }); return; }
    const secret = config.provisionResolvedSecret;
    if (!secret) { res.status(403).json({ error: "Provision answers are not configured." }); return; }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0 || req.body.length > 16_384) { res.status(400).json({ error: "Send the event as a JSON body." }); return; }
    const timestamp = Number(req.header("x-bmspro-timestamp"));
    const nowSeconds = Math.floor((options.now?.() ?? new Date()).getTime() / 1000);
    if (!Number.isInteger(timestamp) || Math.abs(nowSeconds - timestamp) > MAX_SKEW_SECONDS) { res.status(401).json({ error: "Stale or invalid timestamp." }); return; }
    const raw = req.body.toString("utf8");
    const expected = Buffer.from(signSalesEvent(secret, timestamp, raw));
    const supplied = Buffer.from(req.header("x-bmspro-signature")?.trim() ?? "");
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) { res.status(401).json({ error: "Invalid signature." }); return; }
    let body: unknown;
    try { body = JSON.parse(raw); }
    catch { res.status(400).json({ error: "Invalid JSON." }); return; }
    try {
      const service = options.service ?? (await import("../../modules/sales/default.js")).salesService;
      const result = await service.handleProvisionResolved(body);
      res.status(200).json({ accepted: true, status: result.status });
    } catch (error) {
      if (error instanceof SalesError) { res.status(error.status).json({ error: error.message, code: error.code }); return; }
      console.error("[sales-provision-resolved] Event failed", { reason: error instanceof Error ? error.name : "unknown" });
      res.status(503).json({ error: "The event was not stored. Retry with the same event id." });
    }
  });
  return router;
}

export const provisionResolvedRoutes = createProvisionResolvedRouter();
