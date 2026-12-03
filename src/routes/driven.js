import { authOn, currentUser } from "../lib/auth.js";
import { json, netId } from "./shared.js";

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
export async function apiDriven(req, env, c) {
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
    const list = await Promise.all(ids.map((id) => c.st.getJSONveilig(pre + "trk/" + id, null)));
    const points = {}; ids.forEach((id, i) => { points[id] = list[i] || []; });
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
    const list = Array.isArray(b.wijzigingen) ? b.wijzigingen : [b];
    for (const w of list) {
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
