import { cleanNet } from "../lib/net.js";
import { _messageCache } from "./positions.js";
import { hasRight, json, netId } from "./shared.js";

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
export async function apiNet(req, env, c) {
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
export async function apiRoute(req, env, c) {
  if (req.method !== "POST") return json({ fout: "methode" }, 405);
  const b = await req.json().catch(() => ({}));
  const action = b.actie || "lijst";
  if (action === "bericht-lees") {
    const id = netId(b.id), nowT = Date.now();
    let m = _messageCache.get(id);
    if (!m || nowT - m.t > 15000) { m = { t: nowT, b: await c.st.getJSONveilig(`routebericht/${id}`, null) }; _messageCache.set(id, m); }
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
      const out = [], seen = new Set();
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
          seen.add(k); out.push({ naam: nameStr, lat: +lat.toFixed(6), lon: +lon.toFixed(6) });
          if (out.length >= 5000) break;
        }
      }
      return json({ haltes: out });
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
