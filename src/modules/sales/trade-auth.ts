import type { Request } from "express";
import { getFirebaseBlueApp } from "../../db/firebase/firebase.blue.js";

/**
 * Trade's Sales tab forwards the signed-in Trade user's Firebase ID token. Only Trade super admins may
 * use the Sales API, using the same test as Trade's own super-admin check (lib/callcenter/auth.ts).
 */
export type TradeSalesActor = { uid: string };
export type TradeSalesAuthorizer = (req: Request) => Promise<{ ok: true; actor: TradeSalesActor } | { ok: false; status: 401 | 403 | 503; error: string }>;

export const authorizeTradeSuperAdmin: TradeSalesAuthorizer = async req => {
  const token = /^Bearer\s+(.+)$/i.exec(req.header("authorization") ?? "")?.[1]?.trim() ?? "";
  if (!token) return { ok: false, status: 401, error: "Sign in to Trade again to use Sales." };
  const app = getFirebaseBlueApp();
  if (!app) return { ok: false, status: 503, error: "Trade sign-in checks are not configured on this Command Center." };
  let uid: string;
  let claims: Record<string, unknown>;
  try {
    const decoded = await app.auth().verifyIdToken(token, true);
    uid = decoded.uid;
    claims = decoded;
  } catch {
    return { ok: false, status: 401, error: "Your Trade session has expired. Sign in again." };
  }
  if (claims.superAdmin === true || claims.role === "super_admin") return { ok: true, actor: { uid } };
  try {
    const snap = await app.firestore().collection("super_admins").doc(uid).get();
    if (snap.exists && snap.data()?.isActive !== false) return { ok: true, actor: { uid } };
  } catch {
    return { ok: false, status: 503, error: "Could not check Trade super-admin access. Try again." };
  }
  return { ok: false, status: 403, error: "Super-admin access required." };
};
