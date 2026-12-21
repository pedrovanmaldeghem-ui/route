import { authOn, currentUser, adminOk } from "../lib/auth.js";

export const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", ...extra } });
export const netId = (v) => String(v || "").replace(/[^a-z0-9_-]/gi, "").slice(0, 40);
export const RIGHT_KEYS = ["kijken", "bouwer"];
export const cleanRights = (r) => { const o = {}; for (const k of RIGHT_KEYS) o[k] = !!(r && r[k]); return o; };
// Beheerderswachtwoord: na 5 foute pogingen is dat IP-adres 15 minuten geblokkeerd (null).
export async function adminTry(req, env, c, w) {
  if (!w) return false;
  const key = `rl/beheer/${req.headers.get("CF-Connecting-IP") || "?"}`, nowT = Date.now();
  const rl = (await c.authSt.get(key, { type: "json" })) || { n: 0 };
  if (rl.until > nowT) return null;
  if (adminOk(env, w)) { if (rl.n) await c.authSt.delete(key).catch(() => {}); return true; }
  rl.n = (rl.n || 0) + 1;
  if (rl.n >= 5) { rl.n = 0; rl.until = nowT + 15 * 60 * 1000; }
  await c.authSt.setJSON(key, rl);
  return false;
}
export async function hasRight(req, env, c, keyName, manage) {
  if (!authOn(env) || (await adminTry(req, env, c, manage))) return true;
  const u = await currentUser(c.authSt, env, req);
  if (!u) return false;
  const r = u.rechten || {};
  return !!(r[keyName] || (keyName === "kijken" && r.bouwer));
}
export const loggedIn = async (req, env, c) => !authOn(env) || !!(await currentUser(c.authSt, env, req));
