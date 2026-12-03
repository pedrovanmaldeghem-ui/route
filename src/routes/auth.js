import { authOn, currentUser, getUser, setUser, allUsers, emailKey, checkPassword, hashPassword, hashStale, validEmail, makeToken, readToken, tokenOutReq, cookieSet, cookieClear, adminOk, newSid, MAX_SESSIONS } from "../lib/auth.js";
import { RIGHT_KEYS, cleanRights, json, netId } from "./shared.js";

const RL_MAX = 8, RL_WINDOW = 15 * 60 * 1000, RL_BLOCK = 15 * 60 * 1000;
export async function authLogin(req, env, c) {
  if (req.method !== "POST") return json({ fout: "methode" }, 405);
  try {
    if (!authOn(env)) return json({ fout: "Login staat nog niet aan (AUTH_SECRET ontbreekt)." }, 503);
    const nowT = Date.now();
    const ip = req.headers.get("CF-Connecting-IP") || "?";
    const rlKey = `rl/login/${ip}`;
    const rl = (await c.authSt.get(rlKey, { type: "json" })) || { n: 0, start: nowT };
    if (rl.until && rl.until > nowT) return json({ fout: "Te veel mislukte pogingen. Wacht enkele minuten en probeer opnieuw." }, 429);
    if (nowT - (rl.start || 0) > RL_WINDOW) { rl.n = 0; rl.start = nowT; }
    const b = await req.json().catch(() => ({}));
    const email = String(b.email || "").trim().toLowerCase(), password = String(b.wachtwoord || "");
    const u = await getUser(c.authSt, email);
    if (!u || !(await checkPassword(password, u.wachtwoord))) {
      rl.n = (rl.n || 0) + 1;
      if (rl.n >= RL_MAX) rl.until = nowT + RL_BLOCK;
      await c.authSt.setJSON(rlKey, rl);
      return json({ fout: "E-mailadres of wachtwoord klopt niet." }, 401);
    }
    if (u.status !== "approved") return json({ fout: "Je account wacht nog op goedkeuring door de beheerder.", status: u.status }, 403);
    await c.authSt.delete(rlKey).catch(() => {});
    if (hashStale(u.wachtwoord)) { try { u.wachtwoord = await hashPassword(password); } catch {} }
    const sid = newSid();
    const place = [req.cf && req.cf.city, req.cf && req.cf.country].filter(Boolean).join(", ") || "onbekend";
    const sessions = (Array.isArray(u.sessies) ? u.sessies : []).filter((s) => s && s.sid);
    sessions.unshift({ sid, wanneer: nowT, ip, plaats: place });
    u.sessies = sessions.slice(0, MAX_SESSIONS);
    await setUser(c.authSt, u);
    return json({ ok: true, voornaam: u.voornaam }, 200, { "set-cookie": cookieSet(await makeToken(env, email, sid)) });
  } catch (e) {
    return json({ fout: "Serverfout bij inloggen: " + (e?.message || e) }, 500);
  }
}
export async function authRegister(req, env, c) {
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
export async function authLogout(req, env, c) {
  try {
    const tok = authOn(env) ? await readToken(env, tokenOutReq(req)) : null;
    if (tok && tok.sid) {
      const u = await getUser(c.authSt, tok.email);
      if (u && Array.isArray(u.sessies)) { u.sessies = u.sessies.filter((s) => s.sid !== tok.sid); await setUser(c.authSt, u); }
    }
  } catch { }
  return json({ ok: true }, 200, { "set-cookie": cookieClear() });
}
export async function authMe(req, env, c) {
  if (!authOn(env)) return json({ nodig: false, ingelogd: true, rechten: cleanRights({ kijken: true, bouwer: true }) });
  const u = await currentUser(c.authSt, env, req);
  if (!u) return json({ nodig: true, ingelogd: false });
  const r = cleanRights(u.rechten);
  if (r.bouwer) r.kijken = true;
  return json({ nodig: true, ingelogd: true, voornaam: u.voornaam, naam: u.naam, email: u.email, rechten: r });
}
export async function authAdmin(req, env, c) {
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
    const list = Array.isArray(b.nets) ? b.nets.slice(0, 50) : [];
    const out = [];
    for (const raw of list) {
      const n = raw && typeof raw === "object" && raw.net && typeof raw.net === "object" ? raw.net : raw;
      const id = netId(n && n.id);
      if (!id || !Array.isArray(n.lijnen)) { out.push({ id: id || "?", naam: (n && n.naam) || "", status: "geen geldig net" }); continue; }
      if (!b.overschrijf && (await c.st.get(`net/${id}`))) { out.push({ id, naam: n.naam, status: "bestond al" }); continue; }
      if (JSON.stringify(n).length > 20 * 1024 * 1024) { out.push({ id, naam: n.naam, status: "te groot" }); continue; }
      await c.st.setJSON(`net/${id}`, n);
      out.push({ id, naam: n.naam, status: "overgenomen" });
    }
    return json({ ok: true, nets: out });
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
      const out = [];
      for (const n of nets) {
        const id = netId(n.id);
        if (!id) continue;
        if (!b.overschrijf && (await c.st.get(`net/${id}`))) { out.push({ id, naam: n.naam, status: "bestond al" }); continue; }
        const { net } = await ask({ actie: "laad", id });
        if (!net) { out.push({ id, naam: n.naam, status: "niet gevonden" }); continue; }
        await c.st.setJSON(`net/${id}`, net);
        out.push({ id, naam: net.naam || n.naam, status: "overgenomen" });
      }
      return json({ ok: true, nets: out });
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
