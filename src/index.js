import { makeStore } from "./lib/kv.js";
import { ROUTES, json } from "./routes.js";

const context = (env) => ({ st: makeStore(env.EIGENNET, "eigennet"), authSt: makeStore(env.EIGENNET, "auth") });

const SECRET_NAMES = ["AUTH_SECRET", "ADMIN_WACHTWOORD"];
let secretCache = null, secretTime = 0;
async function withSecrets(env) {
  if (SECRET_NAMES.every((n) => env[n])) return env;
  const nowT = Date.now();
  if (!secretCache || nowT - secretTime > 60000) {
    const pairs = await Promise.all(SECRET_NAMES.map(async (n) => { try { return [n, await env.EIGENNET.get(n)]; } catch { return [n, null]; } }));
    secretCache = Object.fromEntries(pairs.filter(([, v]) => v));
    secretTime = nowT;
  }
  const out = { ...env };
  for (const n of SECRET_NAMES) if (!out[n] && secretCache[n]) out[n] = secretCache[n];
  return out;
}

const BENELUX = new Set(["BE", "NL", "LU"]);

const ALIAS = { "/bouwer": "/eigennet", "/kaart": "/eigenkaart" };

async function toBrouterWeb(req, env, url) {
  const z = Math.max(5, Math.min(19, parseInt(url.searchParams.get("z") || "", 10) || 14));
  const lat = Number(url.searchParams.get("lat")), lon = Number(url.searchParams.get("lon"));
  const spot = Number.isFinite(lat) && Number.isFinite(lon) && lat && lon ? `${z}/${lat.toFixed(5)}/${lon.toFixed(5)}` : `${z}/51.03570/3.71060`;
  let profile = "car-vario";
  try {
    const brf = await (await env.ASSETS.fetch(new Request(new URL("/routetekenaar/bus.brf", url)))).text();
    const d = await (await fetch("https://brouter.de/brouter/profile", { method: "POST", body: brf })).json();
    if (d && d.profileid && !d.error) profile = d.profileid;
  } catch { }
  return Response.redirect(`https://brouter.de/brouter-web/#map=${spot}/standard&profile=${encodeURIComponent(profile)}`, 302);
}

const SAFE_HEADERS = {
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-frame-options": "SAMEORIGIN",
  "referrer-policy": "strict-origin-when-cross-origin",
  "content-security-policy": "frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
};

export default {
  async fetch(req, env) {
    const res = await handle(req, env);
    const h = new Headers(res.headers);
    for (const [k, v] of Object.entries(SAFE_HEADERS)) h.set(k, v);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  },
};

async function handle(req, env) {
  const url = new URL(req.url);
  const land = req.cf && req.cf.country;
  if (env.GEO_BENELUX === "1" && land && !BENELUX.has(land)) {
    return new Response("Deze site is enkel toegankelijk vanuit de Benelux (België, Nederland, Luxemburg).", { status: 403, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  if (url.pathname === "/brouter") return toBrouterWeb(req, env, url);
  if (url.pathname === "/boord/manifest.json" && url.searchParams.get("route")) {
    const id = url.searchParams.get("route").replace(/[^a-z0-9_-]/gi, "").slice(0, 40);
    const m = await (await env.ASSETS.fetch(new Request(new URL("/boord/manifest.json", url)))).json();
    let nameStr = "";
    try { const meta = await context(env).st.getJSONveilig(`routemeta/${id}`, null); nameStr = (meta && meta.naam) || ""; } catch {}
    m.id = `/boord/?route=${id}`;
    m.start_url = `/boord/?route=${id}`;
    m.scope = "/boord/";
    if (nameStr) { m.name = `Buspilot · ${nameStr}`; m.short_name = nameStr.length <= 14 ? nameStr : "Buspilot"; }
    m.icons = m.icons.map((i) => ({ ...i }));
    return new Response(JSON.stringify(m), { headers: { "content-type": "application/manifest+json; charset=utf-8", "cache-control": "no-cache" } });
  }
  const handler = ROUTES[url.pathname];
  if (handler) {
    try { return await handler(req, await withSecrets(env), context(env)); }
    catch (e) { return json({ fout: "Serverfout: " + (e?.message || e) }, 500); }
  }
  let assetReq = req;
  if (ALIAS[url.pathname]) { const u2 = new URL(req.url); u2.pathname = ALIAS[url.pathname]; assetReq = new Request(u2, req); }
  const res = await env.ASSETS.fetch(assetReq);
  const ct = res.headers.get("content-type") || "";
  if (res.ok && /text\/html|application\/json/.test(ct)) {
    const h = new Headers(res.headers);
    h.set("cache-control", "no-cache");
    return new Response(res.body, { status: res.status, headers: h });
  }
  return res;
}
