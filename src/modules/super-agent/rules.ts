import type { ActionType, Incident, LinkEvent, SuperAgentAction } from "./types.js";

/**
 * Fixed rules that propose actions for an incident. An AI may propose later; it would go through the same gate.
 * One notification per incident: Trade notifies the owner once, however many reports arrive.
 */
export function proposeActions(incident: Incident, event: LinkEvent, existing: SuperAgentAction[]): { type: ActionType; payload: SuperAgentAction["payload"] }[] {
  if (incident.status !== "open") return [];
  if (incident.kind === "mailbox_disconnected" && event.type === "mailbox.disconnected") {
    const alreadyProposed = existing.some(action => action.type === "owner.notify_mailbox_reconnect" && action.status !== "rejected" && action.status !== "cancelled");
    if (alreadyProposed) return [];
    return [{ type: "owner.notify_mailbox_reconnect", payload: event.detail.connectionId ? { connectionId: event.detail.connectionId } : {} }];
  }
  return [];
}
