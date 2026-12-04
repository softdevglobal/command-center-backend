import { signLinkRequest } from "./signing.js";

/** A task sent down the agent link. The action id makes a retry safe: the product does each action once. */
export type LinkTask = {
  actionId: string;
  type: string;
  product: "trade";
  businessId: string;
  incidentId: string;
  payload: Record<string, string>;
  issuedAt: string;
};

export type SendResult =
  | { outcome: "done"; code: string }
  | { outcome: "retry"; code: string }
  | { outcome: "exception"; code: string };

export interface TaskSender {
  send(task: LinkTask): Promise<SendResult>;
}

/** Sends to Trade's POST /api/ai/agent-link/tasks (bmspro-trade-adminpanel). */
export function createTradeTaskSender(input: { baseUrl: string; secret: string; fetcher?: typeof fetch; now?: () => Date }): TaskSender {
  const fetcher = input.fetcher ?? fetch;
  return {
    async send(task) {
      const body = JSON.stringify(task);
      let response: Response;
      try {
        response = await fetcher(`${input.baseUrl}/api/ai/agent-link/tasks`, {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
          headers: { "Content-Type": "application/json", "x-bmspro-product": "command-center", ...signLinkRequest(input.secret, body, input.now?.() ?? new Date()) },
          body,
        });
      } catch {
        return { outcome: "retry", code: "PRODUCT_UNREACHABLE" };
      }
      let reply: { status?: unknown; code?: unknown } = {};
      try { reply = await response.json() as typeof reply; } catch { /* handled by status below */ }
      const code = typeof reply.code === "string" ? reply.code.slice(0, 64) : `HTTP_${response.status}`;
      if (response.ok && (reply.status === "done" || reply.status === "duplicate")) return { outcome: "done", code: String(reply.status) };
      if (response.status === 429 || response.status >= 500) return { outcome: "retry", code };
      // A refusal, a bad signature or an unknown task needs a person to look at it.
      return { outcome: "exception", code };
    },
  };
}
