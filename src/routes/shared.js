import { authOn, currentUser, adminOk } from "../lib/auth.js";

export const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", ...extra } });
export const netId = (v) => String(v || "").replace(/[^a-z0-9_-]/gi, "").slice(0, 40);
export const RIGHT_KEYS = ["kijken", "bouwer"];
export const cleanRights = (r) => { const o = {}; for (const k of RIGHT_KEYS) o[k] = !!(r && r[k]); return o; };
export async function hasRight(req, env, c, keyName, manage) {
  if (!authOn(env) || adminOk(env, manage)) return true;
  const u = await currentUser(c.authSt, env, req);
  if (!u) return false;
  const r = u.rechten || {};
  return !!(r[keyName] || (keyName === "kijken" && r.bouwer));
}
export const loggedIn = async (req, env, c) => !authOn(env) || !!(await currentUser(c.authSt, env, req));
