const enc = new TextEncoder();

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

const MAX_ITER = 100000;
const ITER = 100000;
const ITER_LEGACY = 100000;
async function deriveHash(password, saltBytes, iter) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: saltBytes, iterations: Math.min(iter || ITER, MAX_ITER), hash: "SHA-256" }, key, 256);
  return b64url(bits);
}
export async function hashPassword(password, salt, iter = ITER) {
  salt = salt || b64url(crypto.getRandomValues(new Uint8Array(16)));
  return `${salt}:${iter}:${await deriveHash(password, fromB64url(salt), iter)}`;
}
export async function checkPassword(password, saved) {
  if (!saved || !saved.includes(":")) return false;
  const p = saved.split(":");
  let salt, iter, hash;
  if (p.length >= 3) { salt = p[0]; iter = parseInt(p[1], 10) || ITER; hash = p[2]; }
  else { salt = p[0]; iter = ITER_LEGACY; hash = p[1]; }
  const fresh = await deriveHash(password, fromB64url(salt), iter);
  if (fresh.length !== hash.length) return false;
  let diff = 0;
  for (let i = 0; i < fresh.length; i++) diff |= fresh.charCodeAt(i) ^ hash.charCodeAt(i);
  return diff === 0;
}
export const hashStale = (saved) => {
  const p = String(saved || "").split(":");
  return p.length < 3 || (parseInt(p[1], 10) || 0) < ITER;
};

const secretKey = (env) => env && env.AUTH_SECRET;
export const authOn = (env) => !!secretKey(env);
async function hmac(env, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secretKey(env)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}
export const newSid = () => b64url(crypto.getRandomValues(new Uint8Array(12)));
export async function makeToken(env, email, sid) {
  const body = b64url(enc.encode(JSON.stringify({ email, t: Date.now(), sid })));
  return `${body}.${await hmac(env, body)}`;
}
export async function readToken(env, token) {
  if (!token || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig || (await hmac(env, body)) !== sig) return null;
  try {
    const d = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (!d.email || Date.now() - d.t > 30 * 86400000) return null;
    return { email: d.email, sid: d.sid || null };
  } catch { return null; }
}

export const emailKey = (email) => "users/" + String(email || "").trim().toLowerCase().replace(/[^a-z0-9._%+@-]/g, "_");
export const validEmail = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(e || "").trim());
export async function getUser(st, email) { return (await st.get(emailKey(email), { type: "json" })) || null; }
export async function setUser(st, u) { await st.setJSON(emailKey(u.email), u); }
export async function allUsers(st) {
  const { blobs } = await st.list({ prefix: "users/" });
  const out = await Promise.all(blobs.map((b) => st.get(b.key, { type: "json" })));
  return out.filter(Boolean);
}

export const cookieSet = (token) => `sessie=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 86400}`;
export const cookieClear = () => "sessie=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
export function tokenOutReq(req) { const m = (req.headers.get("cookie") || "").match(/(?:^|;\s*)sessie=([^;]+)/); return m ? m[1] : null; }
export const MAX_SESSIONS = 2;
export async function currentUser(st, env, req) {
  const tok = await readToken(env, tokenOutReq(req));
  if (!tok) return null;
  const u = await getUser(st, tok.email);
  if (!u || u.status !== "approved") return null;
  if (Array.isArray(u.sessies) && u.sessies.length) {
    if (!tok.sid || !u.sessies.some((s) => s.sid === tok.sid)) return null;
  }
  return u;
}
export const adminOk = (env, w) => {
  const a = env && env.ADMIN_WACHTWOORD;
  if (!a || typeof w !== "string" || w.length !== a.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= w.charCodeAt(i) ^ a.charCodeAt(i);
  return diff === 0;
};
