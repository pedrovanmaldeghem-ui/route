import { d1SetOwnPos, d1ReadOwnPos } from "../lib/d1.js";
import { cleanNet } from "../lib/net.js";
import { hasRight, json, loggedIn, netId } from "./shared.js";

export async function apiOwnPos(req, env, c) {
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
  const nowT = Date.now();
  let n = _posNet.get(id);
  if (!n || nowT - n.t > 60000) {
    const v = await c.st.getJSONveilig(`net/${id}`, null);
    n = { t: nowT, net: v ? cleanNet(v, v) : null };
    _posNet.set(id, n);
  }
  const net = n.net;
  if (!net) return json({ fout: "Net niet gevonden." }, 404);
  if (!net.publiekHaltebord && !(await hasRight(req, env, c, "kijken"))) return json({ fout: "Niet openbaar." }, 403);
  let p = _posRead.get(id);
  if (!p || nowT - p.t > 5000) {
    let buses = [];
    try { buses = await d1ReadOwnPos(env, id, 180000); } catch { buses = []; }
    p = { t: nowT, buses };
    _posRead.set(id, p);
  }
  return json({ naam: net.naam, buses: p.buses }, 200, { "cache-control": "max-age=5" });
}
export const _posNet = new Map(), _posRead = new Map(), _messageCache = new Map();
export const apiQuiet = async () => json({ ok: true });
