import { z } from "zod";

/**
 * Talks to the voice bridge's outbound Sales endpoint (bmspro-voice-bridge src/agents/sales/trade/outbound.mjs).
 * The bridge dials one approved call and answers once the dial has a result.
 */
/** `callType` only picks the opening line; an older bridge ignores it. */
export type DialRequest = { id: string; leadId: string; callId: string; number: string; contactName: string; scopeToken: string; callType?: string; suppressionVersion?: string;
  /** An editable opening (Call scripts). Small on purpose: the bridge refuses a request over 4096 bytes. An older bridge ignores it. */
  script?: { version: number; opening: string; askForContact: boolean };
  /** The bridge refuses to place the call after this time (ISO), so a request that waited too long is not dialled. */
  dispatchBy: string;
  /** False unless recording is approved. The bridge keeps no recording details for the call when false. */
  recording: boolean;
};
export type DialResult =
  /** `scriptApplied` is present only when a script was sent: true when the bridge used it. An older bridge never reports it. */
  | { status: "ANSWERED" | "NO_ANSWER" | "FAILED" | "UNKNOWN"; code: string | null; scriptApplied?: boolean }
  | { status: "BUSY" | "REJECTED"; code: string };

export interface SalesBridgeClient {
  dial(request: DialRequest): Promise<DialResult>;
  /** The bridge keeps results for a day, also across a restart. Null when it does not know the call. */
  status(id: string): Promise<DialResult | null>;
}

const resultSchema = z.object({ status: z.string(), code: z.string().max(80).nullish(), scriptApplied: z.boolean().optional() }).passthrough();

function mapStatus(raw: unknown): DialResult {
  const parsed = resultSchema.safeParse(raw);
  if (!parsed.success) return { status: "UNKNOWN", code: "BRIDGE_RESPONSE_INVALID" };
  const code = parsed.data.code ?? null;
  switch (parsed.data.status) {
    case "ANSWERED": case "NO_ANSWER": case "FAILED": case "UNKNOWN": return { status: parsed.data.status, code, ...(parsed.data.scriptApplied === undefined ? {} : { scriptApplied: parsed.data.scriptApplied }) };
    // Still dialling when the bridge answered: the result is checked again later.
    case "DIAL_REQUESTED": return { status: "UNKNOWN", code: code ?? "DIAL_IN_PROGRESS" };
    default: return { status: "UNKNOWN", code: "BRIDGE_STATUS_UNEXPECTED" };
  }
}

export function createSalesBridgeClient(input: { baseUrl: string; controlSecret: string; fetcher?: typeof fetch }): SalesBridgeClient {
  const fetcher = input.fetcher ?? fetch;
  const headers = { Authorization: `Bearer ${input.controlSecret}`, "Content-Type": "application/json" };
  return {
    async dial(request) {
      let response: Response;
      try {
        response = await fetcher(`${input.baseUrl}/tinara-sales-call`, {
          method: "POST", headers, body: JSON.stringify(request), redirect: "error",
          // The bridge answers after the phone rings out or is answered, so allow time for the dial.
          signal: AbortSignal.timeout(120_000),
        });
      } catch {
        return { status: "UNKNOWN", code: "BRIDGE_UNREACHABLE" };
      }
      if (response.status === 429) return { status: "BUSY", code: "BRIDGE_BUSY" };
      if (response.status === 401 || response.status === 403) return { status: "REJECTED", code: "BRIDGE_UNAUTHORIZED" };
      if (response.status === 409) {
        // The bridge says why when it refuses a request that is too late.
        const body = await response.json().catch(() => null) as { code?: unknown } | null;
        const code = typeof body?.code === "string" && /^[A-Z_]{3,60}$/.test(body.code) ? body.code : "BRIDGE_REJECTED_409";
        return { status: "REJECTED", code };
      }
      if (response.status === 400) return { status: "REJECTED", code: "BRIDGE_REJECTED_400" };
      if (response.status === 404 || response.status === 405) return { status: "REJECTED", code: "BRIDGE_SALES_DISABLED" };
      if (!response.ok) return { status: "UNKNOWN", code: `BRIDGE_HTTP_${response.status}` };
      try { return mapStatus(await response.json()); }
      catch { return { status: "UNKNOWN", code: "BRIDGE_RESPONSE_INVALID" }; }
    },
    async status(id) {
      let response: Response;
      try {
        response = await fetcher(`${input.baseUrl}/tinara-sales-call/status?id=${encodeURIComponent(id)}`, {
          method: "GET", headers: { Authorization: headers.Authorization }, redirect: "error", signal: AbortSignal.timeout(15_000),
        });
      } catch {
        return null;
      }
      if (response.status === 404 || !response.ok) return null;
      try { return mapStatus(await response.json()); }
      catch { return null; }
    },
  };
}
