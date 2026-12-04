import type { ActionType, PolicyResult } from "./types.js";

/**
 * The policy gate: only listed actions exist, risky ones need a person, and everything is logged by the caller.
 * Every outgoing task passes through here, including ones a person approved.
 */
const POLICY: Readonly<Record<ActionType, PolicyResult>> = {
  // Contacts a business owner, so a super admin approves it first.
  "owner.notify_mailbox_reconnect": "needs_approval",
  // Read only: published passages of one business, asked by a super admin about an open incident.
  "business.knowledge_search": "allow",
};

export function policyFor(type: string): PolicyResult {
  return Object.hasOwn(POLICY, type) ? POLICY[type as ActionType] : "blocked";
}

/** A person may approve only an action the gate sent for approval. */
export function mayApprove(type: string, policyResult: PolicyResult): boolean {
  return policyResult === "needs_approval" && policyFor(type) === "needs_approval";
}

/** Checked again just before sending, so a policy change stops tasks already queued. */
export function maySend(type: string, policyResult: PolicyResult): boolean {
  const current = policyFor(type);
  return current !== "blocked" && (policyResult === "allow" || policyResult === "needs_approval") && current === policyResult;
}
