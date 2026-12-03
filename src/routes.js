import { d1SetOwnPos, d1ReadOwnPos } from "./lib/d1.js";
import {
  authOn, currentUser, getUser, setUser, allUsers, emailKey,
  checkPassword, hashPassword, hashStale, validEmail, makeToken, readToken, tokenOutReq,
  cookieSet, cookieClear, adminOk, newSid, MAX_SESSIONS,
} from "./lib/auth.js";
import { cleanNet } from "./lib/net.js";

export const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", ...extra } });

const netId = (v) => String(v || "").replace(/[^a-z0-9_-]/gi, "").slice(0, 40);

const RIGHT_KEYS = ["kijken", "bouwer"];
const cleanRights = (r) => { const o = {}; for (const k of RIGHT_KEYS) o[k] = !!(r && r[k]); return o; };
async function hasRight(req, env, c, keyName, manage) {
  if (!authOn(env) || adminOk(env, manage)) return true;
  const u = await currentUser(c.authSt, env, req);
  if (!u) return false;
  const r = u.rechten || {};
  return !!(r[keyName] || (keyName === "kijken" && r.bouwer));
}
const loggedIn = async (req, env, c) => !authOn(env) || !!(await currentUser(c.authSt, env, req));

const RL_MAX = 8, RL_WINDOW = 15 * 60 * 1000, RL_BLOCK = 15 * 60 * 1000;
async function authLogin(req, env, c) {
  if (req.method !== "POST") return json({ fout: "methode" }, 405);
  try {
    if (!authOn(env)) return json({ fout: "Login staat nog niet aan (AUTH_SECRET ontbreekt)." }, 503);
    const nowMs = Date.now();
    const ip = req.headers.get("CF-Connecting-IP") || "?";
    const rlKey = `rl/login/${ip}`;
    const rl = (await c.authSt.get(rlKey, { type: "json" })) || { n: 0, start: nowMs };
    if (rl.until && rl.until > nowMs) return json({ fout: "Te veel mislukte pogingen. Wacht enkele minuten en probeer opnieuw." }, 429);
    if (nowMs - (rl.start || 0) > RL_WINDOW) { rl.n = 0; rl.start = nowMs; }
    const b = await req.json().catch(() => ({}));
    const email = String(b.email || "").trim().toLowerCase(), password = String(b.wachtwoord || "");
    const u = await getUser(c.authSt, email);
    if (!u || !(await checkPassword(password, u.wachtwoord))) {
      rl.n = (rl.n || 0) + 1;
      if (rl.n >= RL_MAX) rl.until = nowMs + RL_BLOCK;
      await c.authSt.setJSON(rlKey, rl);
      return json({ fout: "E-mailadres of wachtwoord klopt niet." }, 401);
    }
    if (u.status !== "approved") return json({ fout: "Je account wacht nog op goedkeuring door de beheerder.", status: u.status }, 403);
    await c.authSt.delete(rlKey).catch(() => {});
    if (hashStale(u.wachtwoord)) { try { u.wachtwoord = await hashPassword(password); } catch {} }
    const sid = newSid();
    const place = [req.cf && req.cf.city, req.cf && req.cf.country].filter(Boolean).join(", ") || "onbekend";
    const sessions = (Array.isArray(u.sessies) ? u.sessies : []).filter((s) => s && s.sid);
    sessions.unshift({ sid, wanneer: nowMs, ip, plaats: place });
    u.sessies = sessions.slice(0, MAX_SESSIONS);
    await setUser(c.authSt, u);
    return json({ ok: true, voornaam: u.voornaam }, 200, { "set-cookie": cookieSet(await makeToken(env, email, sid)) });
  } catch (e) {
    return json({ fout: "Serverfout bij inloggen: " + (e?.message || e) }, 500);
  }
}
async function authRegister(req, env, c) {
  if (req.method !== "POST") return json({ fout: "methode" }, 405);
  try {
    const b = await req.json().catch(() => ({}));
    const firstName = String(b.voornaam || "").trim().slice(0, 60), nameStr = String(b.naam || "").trim().slice(0, 60);
    const email = String(b.email || "").trim().toLowerCase(), password = String(b.wachtwoord || "");
    if (!firstName || !nameStr) return json({ fout: "Vul je voornaam en naam in." }, 400);
    if (!validEmail(email)) return json({ fout: "Geef een geldig e-mailadres." }, 400);
    if (password.length < 8) return json({ fout: "Kies een wachtwoord van minstens 8 tekens." }, 400);
    if (await getUser(c.authSt, email)) return json({ fout: "Er bestaat al een account met dit e-mailadres." }, 409);
    await setUser(c.authSt, { email, voornaam: firstName, naam: nameStr, wachtwoord: await hashPassword(password), status: "pending", aangemaakt: Date.now(), rechten: cleanRights({ kijken: true }) });
    return json({ ok: true, status: "pending" });
  } catch (e) {
    return json({ fout: "Serverfout bij registreren: " + (e?.message || e) }, 500);
  }
}
async function authLogout(req, env, c) {
  try {
    const tok = authOn(env) ? await readToken(env, tokenOutReq(req)) : null;
    if (tok && tok.sid) {
      const u = await getUser(c.authSt, tok.email);
      if (u && Array.isArray(u.sessies)) { u.sessies = u.sessies.filter((s) => s.sid !== tok.sid); await setUser(c.authSt, u); }
    }
  } catch { }
  return json({ ok: true }, 200, { "set-cookie": cookieClear() });
}
async function authMe(req, env, c) {
  if (!authOn(env)) return json({ nodig: false, ingelogd: true, rechten: cleanRights({ kijken: true, bouwer: true }) });
  const u = await currentUser(c.authSt, env, req);
  if (!u) return json({ nodig: true, ingelogd: false });
  const r = cleanRights(u.rechten);
  if (r.bouwer) r.kijken = true;
  return json({ nodig: true, ingelogd: true, voornaam: u.voornaam, naam: u.naam, email: u.email, rechten: r });
}
async function authAdmin(req, env, c) {
  if (req.method !== "POST") return json({ fout: "methode" }, 405);
  const b = await req.json().catch(() => ({}));
  if (!adminOk(env, b.beheer)) return json({ fout: "Beheerderswachtwoord klopt niet." }, 401);
  const action = b.actie || "lijst";
  if (action === "lijst") {
    const rank = (s) => (s === "pending" ? 0 : 1);
    const users = (await allUsers(c.authSt)).map(({ wachtwoord: password, sessies: sessions, ...rest }) => ({ ...rest, rechten: cleanRights(rest.rechten) }))
      .sort((a, z) => rank(a.status) - rank(z.status) || (z.aangemaakt || 0) - (a.aangemaakt || 0));
    return json({ users, rechten: RIGHT_KEYS });
  }
  if (action === "importeer-json") {
    const listItems = Array.isArray(b.nets) ? b.nets.slice(0, 50) : [];
    const outbound = [];
    for (const raw of listItems) {
      const n = raw && typeof raw === "object" && raw.net && typeof raw.net === "object" ? raw.net : raw;
      const id = netId(n && n.id);
      if (!id || !Array.isArray(n.lijnen)) { outbound.push({ id: id || "?", naam: (n && n.naam) || "", status: "geen geldig net" }); continue; }
      if (!b.overschrijf && (await c.st.get(`net/${id}`))) { outbound.push({ id, naam: n.naam, status: "bestond al" }); continue; }
      if (JSON.stringify(n).length > 20 * 1024 * 1024) { outbound.push({ id, naam: n.naam, status: "te groot" }); continue; }
      await c.st.setJSON(`net/${id}`, n);
      outbound.push({ id, naam: n.naam, status: "overgenomen" });
    }
    return json({ ok: true, nets: outbound });
  }
  if (action === "importeer") {
    let source;
    try { source = new URL(String(b.bron || "")); } catch { return json({ fout: "Geef het volledige adres van de oude site, bv. https://lijnkijker.….workers.dev" }, 400); }
    if (source.protocol !== "https:" && source.hostname !== "localhost") return json({ fout: "Het adres moet met https:// beginnen." }, 400);
    const head = { "content-type": "application/json" };
    if (b.tk) head["x-test-key"] = String(b.tk);
    const ask = async (body) => {
      const r = await fetch(new URL("/api/net", source), { method: "POST", headers: head, body: JSON.stringify({ beheer: b.oudBeheer || "", ...body }) });
      const t = await r.text();
      let d; try { d = JSON.parse(t); } catch { throw new Error(`oude site gaf geen JSON terug (${r.status}): ${t.slice(0, 120)}`); }
      if (!r.ok) throw new Error(d.fout || `fout ${r.status}`);
      return d;
    };
    try {
      const { nets = [] } = await ask({ actie: "lijst" });
      const outbound = [];
      for (const n of nets) {
        const id = netId(n.id);
        if (!id) continue;
        if (!b.overschrijf && (await c.st.get(`net/${id}`))) { outbound.push({ id, naam: n.naam, status: "bestond al" }); continue; }
        const { net } = await ask({ actie: "laad", id });
        if (!net) { outbound.push({ id, naam: n.naam, status: "niet gevonden" }); continue; }
        await c.st.setJSON(`net/${id}`, net);
        outbound.push({ id, naam: net.naam || n.naam, status: "overgenomen" });
      }
      return json({ ok: true, nets: outbound });
    } catch (e) { return json({ fout: "Overnemen mislukt: " + (e?.message || e) }, 502); }
  }
  const email = String(b.email || "").trim().toLowerCase();
  const u = await getUser(c.authSt, email);
  if (!u) return json({ fout: "Account niet gevonden." }, 404);
  if (action === "approve") { u.status = "approved"; await setUser(c.authSt, u); return json({ ok: true }); }
  if (action === "reject") { u.status = "rejected"; await setUser(c.authSt, u); return json({ ok: true }); }
  if (action === "delete") { await c.authSt.delete(emailKey(email)); return json({ ok: true }); }
  if (action === "recht") {
    const keyName = String(b.sleutel || "");
    if (!RIGHT_KEYS.includes(keyName)) return json({ fout: "onbekend recht" }, 400);
    u.rechten = cleanRights(u.rechten); u.rechten[keyName] = !!b.waarde;
    await setUser(c.authSt, u); return json({ ok: true, rechten: u.rechten });
  }
  return json({ fout: "onbekende actie" }, 400);
}

function summary(net) {
  return {
    id: net.id, naam: net.naam, stelplaatsen: net.stelplaatsen.length, lijnen: net.lijnen.length,
    lijnnrs: net.lijnen.map((l) => l.lijn).filter(Boolean),
    heeftProjectie: !!(net.projectie && net.projectie.omlopen && Object.keys(net.projectie.omlopen).length),
    publiekHaltebord: !!net.publiekHaltebord, gewijzigd: net.gewijzigd,
  };
}
async function allNets(c) {
  const { blobs } = await c.st.list({ prefix: "net/" });
  const nets = [];
  for (const { key } of blobs) {
    const v = await c.st.getJSONveilig(key, null);
    if (v) nets.push(summary(cleanNet(v, v)));
  }
  return nets.sort((a, z) => (z.gewijzigd || 0) - (a.gewijzigd || 0));
}
async function apiNet(req, env, c) {
  if (req.method !== "POST") return json({ fout: "methode" }, 405);
  const b = await req.json().catch(() => ({}));
  const action = b.actie || "lijst";
  if (action === "publiek-halte") {
    const v = await c.st.getJSONveilig(`net/${netId(b.id)}`, null);
    if (!v) return json({ fout: "Net niet gevonden." }, 404);
    const net = cleanNet(v, v);
    if (!net.publiekHaltebord && !(await hasRight(req, env, c, "kijken", b.beheer))) return json({ fout: "Dit haltebord is niet openbaar gezet." }, 403);
    return json({ net: { naam: net.naam, projectie: net.projectie, publiek: !!net.publiekHaltebord } }, 200, { "cache-control": "max-age=60" });
  }
  if (action === "publiek-lijst" || action === "publiek-laad") {
    if (!(await hasRight(req, env, c, "kijken", b.beheer))) return json({ fout: "Geen toegang tot de eigen netten. Log in of vraag de beheerder om toegang." }, 403);
    if (action === "publiek-lijst") return json({ nets: await allNets(c) });
    const v = await c.st.getJSONveilig(`net/${netId(b.id)}`, null);
    if (!v) return json({ fout: "Net niet gevonden." }, 404);
    return json({ net: v });
  }
  if (!(await hasRight(req, env, c, "bouwer", b.beheer))) return json({ fout: "Log in met een account dat netten mag bewerken, of geef het beheerderswachtwoord." }, 401);
  if (action === "lijst") return json({ nets: await allNets(c) });
  if (action === "laad") {
    const v = await c.st.getJSONveilig(`net/${netId(b.id)}`, null);
    if (!v) return json({ fout: "Net niet gevonden." }, 404);
    return json({ net: v });
  }
  if (action === "bewaar") {
    const id = netId(b.net && b.net.id);
    const existing = id ? await c.st.getJSONveilig(`net/${id}`, null) : null;
    const net = cleanNet(b.net || {}, existing);
    if (!net.lijnen.length) return json({ fout: "Voeg minstens één lijn toe." }, 400);
    if (!net.lijnen.some((l) => l.heen.length >= 2)) return json({ fout: "Teken voor minstens één lijn een heenroute van twee haltes." }, 400);
    await c.st.setJSON(`net/${net.id}`, net);
    return json({ ok: true, net });
  }
  if (action === "verwijder") {
    await c.st.delete(`net/${netId(b.id)}`).catch(() => {});
    return json({ ok: true });
  }
  return json({ fout: "onbekende actie" }, 400);
}

const MAX_GPX = 3 * 1024 * 1024;
async function apiRoute(req, env, c) {
  if (req.method !== "POST") return json({ fout: "methode" }, 405);
  const b = await req.json().catch(() => ({}));
  const action = b.actie || "lijst";
  if (action === "bericht-lees") {
    const id = netId(b.id), nowMs = Date.now();
    let m = _messageCache.get(id);
    if (!m || nowMs - m.t > 15000) { m = { t: nowMs, b: await c.st.getJSONveilig(`routebericht/${id}`, null) }; _messageCache.set(id, m); }
    return json({ bericht: m.b && m.b.tekst ? m.b : null });
  }
  if (action === "lijst" || action === "laad" || action === "haltes") {
    if (action !== "laad" && !(await hasRight(req, env, c, "kijken", b.beheer))) return json({ fout: "Log in om de routes te zien." }, 403);
    if (action === "laad") {
      const id = netId(b.id);
      const [meta, gpx] = await Promise.all([c.st.getJSONveilig(`routemeta/${id}`, null), c.st.get(`route/${id}`)]);
      if (!meta || !gpx) return json({ fout: "Route niet gevonden." }, 404);
      const gpxBack = meta.pendel ? await c.st.get(`routeterug/${id}`) : null;
      return json({ route: { ...meta, gpx, gpxTerug: gpxBack } });
    }
    const { blobs } = await c.st.list({ prefix: "routemeta/" });
    if (action === "haltes") {
      const outbound = [], seen = new Set();
      const ids = blobs.map(({ key }) => key.slice("routemeta/".length));
      const gpxs = await Promise.all(ids.flatMap((id) => [c.st.get(`route/${id}`), c.st.get(`routeterug/${id}`)]));
      for (const g of gpxs) {
        if (!g) continue;
        for (const m of String(g).matchAll(/<wpt\b([^>]*)>([\s\S]*?)<\/wpt>/g)) {
          const lat = Number((m[1].match(/lat="([-\d.]+)"/) || [])[1]), lon = Number((m[1].match(/lon="([-\d.]+)"/) || [])[1]);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          const nameStr = ((m[2].match(/<name>([\s\S]*?)<\/name>/) || [])[1] || "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim().slice(0, 80);
          const k = `${nameStr}|${lat.toFixed(4)}|${lon.toFixed(4)}`;
          if (seen.has(k)) continue;
          seen.add(k); outbound.push({ naam: nameStr, lat: +lat.toFixed(6), lon: +lon.toFixed(6) });
          if (outbound.length >= 5000) break;
        }
      }
      return json({ haltes: outbound });
    }
    const routes = (await Promise.all(blobs.map(({ key }) => c.st.getJSONveilig(key, null)))).filter(Boolean);
    routes.sort((a, z) => String(a.naam).localeCompare(String(z.naam), "nl"));
    if (b.metBerichten) await Promise.all(routes.map(async (r) => { const calc = await c.st.getJSONveilig(`routebericht/${r.id}`, null); if (calc && calc.tekst) r.bericht = calc; }));
    return json({ routes });
  }
  if (!(await hasRight(req, env, c, "bouwer", b.beheer))) return json({ fout: "Log in met een account met het recht Bouwer om routes op te slaan." }, 401);
  if (action === "bewaar") {
    const nameStr = String(b.naam || "").trim().slice(0, 120);
    const gpx = String(b.gpx || "");
    if (!nameStr) return json({ fout: "Geef de route een naam." }, 400);
    if (!/<trkpt|<rtept/.test(gpx)) return json({ fout: "Dit is geen route (geen trackpunten)." }, 400);
    if (gpx.length > MAX_GPX) return json({ fout: "Deze route is te groot." }, 400);
    let shuttle = !!b.pendel, gpxBack = shuttle ? String(b.gpxTerug || "") : "";
    if (shuttle && !/<trkpt|<rtept/.test(gpxBack)) return json({ fout: "Geef voor een pendel ook de terugrit (GPX)." }, 400);
    if (gpxBack.length > MAX_GPX) return json({ fout: "De terugrit is te groot." }, 400);
    let id = netId(b.id);
    if (!id) {
      const { blobs } = await c.st.list({ prefix: "routemeta/" });
      for (const { key } of blobs) {
        const m = await c.st.getJSONveilig(key, null);
        if (m && String(m.naam).toLowerCase() === nameStr.toLowerCase()) { id = m.id; break; }
      }
    }
    if (!id) id = "rt_" + crypto.randomUUID().replace(/-/g, "").slice(0, 20);
    const oldMeta = await c.st.getJSONveilig(`routemeta/${id}`, null);
    let kmBackOld = 0;
    if (b.pendel === undefined && oldMeta && oldMeta.pendel) {
      const oldBack = await c.st.get(`routeterug/${id}`);
      if (oldBack) { shuttle = true; gpxBack = String(oldBack); kmBackOld = oldMeta.kmTerug || 0; }
    }
    const meta = { id, naam: nameStr, km: Math.round((Number(b.km) || 0) * 100) / 100, haltes: Math.max(0, parseInt(b.haltes, 10) || 0), gewijzigd: Date.now() };
    let info = String(b.info || "").trim().slice(0, 500);
    if (b.info === undefined) info = (oldMeta && oldMeta.info) || "";
    if (info) meta.info = info;
    if (shuttle) { meta.pendel = true; meta.kmTerug = Math.round((Number(b.kmTerug) || kmBackOld || 0) * 100) / 100; }
    await c.st.set(`route/${id}`, gpx);
    if (shuttle) await c.st.set(`routeterug/${id}`, gpxBack);
    else await c.st.delete(`routeterug/${id}`).catch(() => {});
    await c.st.setJSON(`routemeta/${id}`, meta);
    return json({ ok: true, route: meta });
  }
  if (action === "bericht") {
    const id = netId(b.id);
    if (!(await c.st.getJSONveilig(`routemeta/${id}`, null))) return json({ fout: "Route niet gevonden." }, 404);
    const labelText = String(b.tekst || "").trim().slice(0, 500);
    if (!labelText) { await c.st.delete(`routebericht/${id}`).catch(() => {}); _messageCache.delete(id); return json({ ok: true, bericht: null }); }
    const calc = { tekst: labelText, t: Date.now() };
    await c.st.setJSON(`routebericht/${id}`, calc);
    _messageCache.delete(id);
    return json({ ok: true, bericht: calc });
  }
  if (action === "info") {
    const id = netId(b.id);
    const meta = await c.st.getJSONveilig(`routemeta/${id}`, null);
    if (!meta) return json({ fout: "Route niet gevonden." }, 404);
    const info = String(b.info || "").trim().slice(0, 500);
    if (info) meta.info = info; else delete meta.info;
    meta.gewijzigd = Date.now();
    await c.st.setJSON(`routemeta/${id}`, meta);
    return json({ ok: true, route: meta });
  }
  if (action === "verwijder") {
    const id = netId(b.id);
    await Promise.all([`route/${id}`, `routeterug/${id}`, `routemeta/${id}`, `routebericht/${id}`].map((k) => c.st.delete(k).catch(() => {})));
    return json({ ok: true });
  }
  return json({ fout: "onbekende actie" }, 400);
}

async function apiOwnPos(req, env, c) {
  if (req.method !== "POST") return json({ fout: "methode" }, 405);
  const b = await req.json().catch(() => ({}));
  const action = b.actie || "lees";
  const id = netId(b.net);
  if (!id) return json({ fout: "net ontbreekt" }, 400);
  if (action === "post") {
    if (!(await loggedIn(req, env, c))) return json({ fout: "Log in om je positie te delen." }, 401);
    const busNo = String(b.busnr || "").slice(0, 20).trim();
    if (!busNo) return json({ fout: "busnummer ontbreekt" }, 400);
    const lat = Number(b.lat), lon = Number(b.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return json({ fout: "geen geldige positie" }, 400);
    try {
      await d1SetOwnPos(env, {
        net: id, busnr: busNo, type: String(b.type || "").slice(0, 40),
        lat: +lat.toFixed(6), lon: +lon.toFixed(6),
        hoek: Number.isFinite(+b.hoek) ? Math.round(+b.hoek) : null,
        omloop: String(b.omloop || "").slice(0, 40), rit: String(b.rit || "").slice(0, 12),
        lijn: String(b.lijn || "").slice(0, 12), bestemming: String(b.bestemming || "").slice(0, 80),
        tijd: Date.now(),
        vertraging: (b.vertraging != null && Number.isFinite(+b.vertraging)) ? Math.max(-120, Math.min(600, Math.round(+b.vertraging))) : null,
      });
      return json({ ok: true });
    } catch { return json({ ok: false, fout: "Opslaan van positie mislukt." }); }
  }
  const nowMs = Date.now();
  let n = _posNet.get(id);
  if (!n || nowMs - n.t > 60000) {
    const v = await c.st.getJSONveilig(`net/${id}`, null);
    n = { t: nowMs, net: v ? cleanNet(v, v) : null };
    _posNet.set(id, n);
  }
  const net = n.net;
  if (!net) return json({ fout: "Net niet gevonden." }, 404);
  if (!net.publiekHaltebord && !(await hasRight(req, env, c, "kijken"))) return json({ fout: "Niet openbaar." }, 403);
  let p = _posRead.get(id);
  if (!p || nowMs - p.t > 5000) {
    let buses = [];
    try { buses = await d1ReadOwnPos(env, id, 180000); } catch { buses = []; }
    p = { t: nowMs, buses };
    _posRead.set(id, p);
  }
  return json({ naam: net.naam, buses: p.buses }, 200, { "cache-control": "max-age=5" });
}
const _posNet = new Map(), _posRead = new Map(), _messageCache = new Map();

const apiQuiet = async () => json({ ok: true });


const DRIVEN_MAX = 500, DRIVEN_POINTS = 30000;
const COLOR_OK = (k) => /^#[0-9a-f]{6}$/i.test(String(k || "")) ? String(k).toLowerCase() : "#2563eb";
async function drivenUid(req, env, c) {
  if (!authOn(env)) return "open";
  const u = await currentUser(c.authSt, env, req);
  return u ? String(u.email).toLowerCase().replace(/[^a-z0-9._@-]/g, "_") : null;
}
function drivenKm(pts) {
  let m = 0;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]], r = Math.PI / 180;
    const x = (b[1] - a[1]) * r * Math.cos((a[0] + b[0]) * r / 2), y = (b[0] - a[0]) * r;
    m += Math.sqrt(x * x + y * y) * 6371000;
  }
  return Math.round(m / 100) / 10;
}
async function apiDriven(req, env, c) {
  if (req.method !== "POST") return json({ fout: "methode" }, 405);
  const uid = await drivenUid(req, env, c);
  if (!uid) return json({ fout: "Log in om je gereden routes te zien." }, 403);
  const b = await req.json().catch(() => ({}));
  const pre = `gereden/${uid}/`, idxKey = pre + "index";
  const index = (await c.st.getJSONveilig(idxKey, [])) || [];
  const action = b.actie || "lijst";
  if (action === "lijst") return json({ routes: index });
  if (action === "punten") {
    const ids = (Array.isArray(b.ids) ? b.ids : []).map(netId).filter((id) => index.some((r) => r.id === id)).slice(0, 60);
    const listItems = await Promise.all(ids.map((id) => c.st.getJSONveilig(pre + "trk/" + id, null)));
    const points = {}; ids.forEach((id, i) => { points[id] = listItems[i] || []; });
    return json({ punten: points });
  }
  if (action === "bewaar") {
    if (index.length >= DRIVEN_MAX) return json({ fout: `Je kan maximaal ${DRIVEN_MAX} routes bewaren.` }, 400);
    const pts = (Array.isArray(b.pts) ? b.pts : [])
      .map((p) => [Math.round(Number(p[0]) * 1e5) / 1e5, Math.round(Number(p[1]) * 1e5) / 1e5])
      .filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180);
    if (pts.length < 2) return json({ fout: "Een route heeft minstens twee punten nodig." }, 400);
    if (pts.length > DRIVEN_POINTS) return json({ fout: "Deze route heeft te veel punten." }, 400);
    const id = "g" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const r = {
      id, naam: String(b.naam || "Route").trim().slice(0, 100) || "Route", kleur: COLOR_OK(b.kleur), aan: true,
      km: drivenKm(pts), datum: /^\d{4}-\d{2}-\d{2}/.test(String(b.datum || "")) ? String(b.datum).slice(0, 10) : "",
      bron: ["kaart", "lijn"].includes(b.bron) ? b.bron : "gpx", toegevoegd: Date.now(),
    };
    if (b.bron === "lijn" && b.lijn && typeof b.lijn === "object") {
      r.lijn = { nr: String(b.lijn.nr || "").trim().slice(0, 8), bg: COLOR_OK(b.lijn.bg), fg: /^#[0-9a-f]{6}$/i.test(String(b.lijn.fg || "")) ? String(b.lijn.fg).toLowerCase() : "#ffffff", net: String(b.lijn.net || "").slice(0, 10) };
    }
    await c.st.setJSON(pre + "trk/" + id, pts);
    index.push(r);
    await c.st.setJSON(idxKey, index);
    return json({ route: r });
  }
  if (action === "wijzig") {
    const listItems = Array.isArray(b.wijzigingen) ? b.wijzigingen : [b];
    for (const w of listItems) {
      const r = index.find((x) => x.id === netId(w.id)); if (!r) continue;
      if (w.naam !== undefined) r.naam = String(w.naam).trim().slice(0, 100) || r.naam;
      if (w.kleur !== undefined) r.kleur = COLOR_OK(w.kleur);
      if (w.aan !== undefined) r.aan = !!w.aan;
      if (w.datum !== undefined) r.datum = /^\d{4}-\d{2}-\d{2}$/.test(String(w.datum)) ? String(w.datum) : "";
    }
    await c.st.setJSON(idxKey, index);
    return json({ routes: index });
  }
  if (action === "verwijder") {
    const id = netId(b.id);
    if (!index.some((r) => r.id === id)) return json({ fout: "Route niet gevonden." }, 404);
    await c.st.setJSON(idxKey, index.filter((r) => r.id !== id));
    await c.st.delete(pre + "trk/" + id).catch(() => {});
    return json({ ok: true });
  }
  return json({ fout: "Onbekende actie." }, 400);
}
export const ROUTES = {
  "/api/login": authLogin,
  "/api/register": authRegister,
  "/api/logout": authLogout,
  "/api/me": authMe,
  "/api/admin": authAdmin,
  "/api/net": apiNet,
  "/api/eigenpos": apiOwnPos,
  "/api/route": apiRoute,
  "/api/gereden": apiDriven,
  "/api/omloopgebruik": apiQuiet,
  "/api/melden": apiQuiet,
};
