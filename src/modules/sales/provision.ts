/**
 * The request that asks Trade to set up a tenant for a lead who has bought (TenantProvisionRequested.v1), and the sender
 * that delivers it. There is no production sender until Trade's receiving endpoint is agreed, so the default reports itself
 * unavailable and nothing is sent. The request carries references and labels only: never a transcript, a recording, a
 * credential, a rating or payment details.
 */
export type ProvisionRequest = {
  event_id: string;
  event_type: "TenantProvisionRequested";
  version: "1";
  action_id: string;
  correlation_id: string;
  prospect_id: string;
  authorised_owner_ref: string;
  business_display_name: string;
  offer_version: string;
  currency: "AUD";
  verified_purchase_ref: string;
  agreed_setup_scope: string;
  handoff_version: "1";
};

export type ProvisionSendResult = { ok: true } | { ok: false; code: "UNAVAILABLE" | "REJECTED" | "UNKNOWN" };

export interface ProvisionSender {
  /** Must deliver once per action_id, even if called twice, and say UNKNOWN when it cannot tell. */
  send(request: ProvisionRequest): Promise<ProvisionSendResult>;
}
