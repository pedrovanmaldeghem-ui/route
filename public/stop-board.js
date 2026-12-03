const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const P = new URLSearchParams(location.search);
const NET_ID = (P.get("net") || "").trim();
const STOP = P.get("h") || "";
const LIVE = P.get("live") === "1";
const _toMin = t => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || "")); return m ? (+m[1]) * 60 + (+m[2]) : null; };
const _fmtMin = m => { m = ((Math.round(m) % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); };
const _norm = s => String(s || "").replace(/\s*perron.*$/i, "").trim().toLowerCase();
const DAY_NAME = ["", "ma", "di", "wo", "do", "vr", "za", "zo"];
function daysLabel(ds) {
  const a = [...new Set((ds || []).map(Number).filter(d => d >= 1 && d <= 7))].sort((x, y) => x - y);
  if (!a.length) return "";
  const groups = []; let i = 0;
  while (i < a.length) { let j = i; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++; groups.push(j > i ? `${DAY_NAME[a[i]]}-${DAY_NAME[a[j]]}` : DAY_NAME[a[i]]); i = j + 1; }
  return groups.join(", ");
}
let NET = null;

async function loadNet() {
  const r = await (await fetch("/api/net", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actie: "publiek-halte", id: NET_ID }) })).json();
  if (r.fout) throw new Error(r.fout);
  return r.net;
}
function allStops(proj) {
  const set = new Map();
  for (const rt of Object.values(proj.routes || {})) for (const h of (rt.haltes || [])) if (h[0]) set.set(_norm(h[0]), h[0]);
  return [...set.values()].sort((a, b) => a.localeCompare(b, "nl"));
}
function passages(proj, stopName) {
  const hn = _norm(stopName), out = [];
  for (const [label, trips] of Object.entries(proj.omlopen || {})) {
    for (const r of trips) {
      const route = proj.routes && proj.routes[r[8] || ""]; if (!route || !route.haltes) continue;
      const hs = route.haltes;
      const vi = hs.findIndex(h => _norm(h[0]) === hn); if (vi < 0 || vi === hs.length - 1) continue;
      let t = _toMin(r[4]); if (t == null) continue;
      for (let i = 0; i < vi; i++) t += (hs[i][3] || 0);
      out.push({ lijn: r[1] || "", bestemming: hs[hs.length - 1][0] || r[3] || "", tijdMin: t, dagen: r[6] || [], omloop: label, rit: String(r[0] || "") });
    }
  }
  return out;
}
async function fetchLive() {
  try {
    const r = await (await fetch("/api/eigenpos", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actie: "lees", net: NET_ID }) })).json();
    return (r && r.buses) || [];
  } catch { return []; }
}
function liveUrl() {
  return location.origin + location.pathname + "?net=" + encodeURIComponent(NET_ID) + "&h=" + encodeURIComponent(stopCanonical()) + "&live=1";
}
let _stopCan = null;
function stopCanonical() { return _stopCan || STOP; }

function render() {
  if (!NET_ID) { $("root").innerHTML = `<h1>Haltebord</h1><p class="muted">Geen net opgegeven.</p>`; return; }
  const proj = NET.projectie || {};
  if (!proj.omlopen || !proj.routes) { $("root").innerHTML = `<h1>${esc(NET.naam || "Haltebord")}</h1><p class="muted">Dit net heeft nog geen routes. Open het in de net-bouwer en klik Bewaren.</p>`; return; }
  if (!STOP) return renderIndex(proj);
  const hs = allStops(proj); _stopCan = hs.find(n => _norm(n) === _norm(STOP)) || STOP;
  return LIVE ? renderLive(proj) : renderBoard(proj);
}

function renderIndex(proj) {
  const hs = allStops(proj);
  document.title = `Halteborden · ${NET.naam || ""}`.trim();
  $("root").innerHTML = `<h1>Halteborden - ${esc(NET.naam || "")}</h1>` +
    `<p class="muted">Kies een halte. Je krijgt een printbaar bord met de uren en een QR-code naar de live doorkomsten.</p>` +
    (NET.publiek === false ? `<p class="muted">⚠ "Publiek haltebord" staat nog uit voor dit net - de QR werkt dan enkel voor ingelogde gebruikers. Zet het aan in de net-bouwer.</p>` : "") +
    `<div class="haltelijst">${hs.map(n => `<a href="?net=${encodeURIComponent(NET_ID)}&h=${encodeURIComponent(n)}">${esc(n)}</a>`).join("")}</div>`;
}

function group(dk) {
  const map = new Map();
  for (const d of dk) {
    const k = d.lijn + "||" + d.bestemming;
    const g = map.get(k) || (map.set(k, { lijn: d.lijn, bestemming: d.bestemming, perDag: new Map() }), map.get(k));
    const dk2 = (d.dagen || []).slice().sort((a, b) => a - b).join(",");
    const list = g.perDag.get(dk2) || (g.perDag.set(dk2, []), g.perDag.get(dk2));
    list.push(d.tijdMin);
  }
  return [...map.values()].sort((a, b) => String(a.lijn).localeCompare(String(b.lijn)) || a.bestemming.localeCompare(b.bestemming));
}

function renderBoard(proj) {
  const dk = passages(proj, stopCanonical());
  document.title = `${stopCanonical()} · ${NET.naam || ""}`.trim();
  const groups = group(dk);
  let blocks = groups.map(g => {
    const dayRows = [...g.perDag.entries()]
      .map(([dstr, tl]) => ({ dagen: dstr ? dstr.split(",").map(Number) : [], tl: tl.slice().sort((a, b) => a - b) }))
      .sort((a, b) => (a.dagen[0] || 0) - (b.dagen[0] || 0));
    const rows = dayRows.map(dr =>
      `<div class="dagrij"><span class="daglabel">${esc(daysLabel(dr.dagen) || "elke dag")}</span><span class="tijden">${dr.tl.map(m => `<span>${esc(_fmtMin(m))}</span>`).join("")}</span></div>`
    ).join("");
    return `<div class="richtingblok"><div class="richtingkop"><span class="badge">${esc(g.lijn || "–")}</span> richting ${esc(g.bestemming)}</div>${rows || '<p class="muted">Geen uren.</p>'}</div>`;
  }).join("");
  if (!groups.length) blocks = `<p class="muted">Geen doorkomsten aan deze halte.</p>`;
  $("root").innerHTML =
    `<div class="balk noprint"><a href="?net=${encodeURIComponent(NET_ID)}">← alle halteborden</a></div>` +
    `<h1>${esc(stopCanonical())}</h1><div class="muted">${esc(NET.naam || "")} · geplande doorkomsten</div>` +
    blocks +
    `<h2>Live doorkomsten</h2>` +
    `<div class="qrdoos"><div id="qr"></div><div><b>Scan voor de live doorkomsten</b><div class="muted">Op je telefoon zie je de eerstvolgende bussen aan deze halte, met een aftelling, en de live kaart.</div><div class="balk noprint"><a class="knop" id="livelink" href="${esc(liveUrl())}" target="_blank" rel="noopener">Open live pagina</a> <a class="knop" href="/eigenkaart.html?net=${encodeURIComponent(NET_ID)}" target="_blank" rel="noopener">🗺️ Live kaart</a></div></div></div>` +
    `<div class="balk noprint"><button class="accent" onclick="window.print()">Haltebord afdrukken</button></div>`;
  drawQR("qr", liveUrl());
}

function drawQR(elId, url) {
  const el = $(elId); if (!el) return;
  try {
    const qr = qrcode(0, "M"); qr.addData(url); qr.make();
    el.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  } catch (e) { el.innerHTML = `<span class="muted">QR kon niet gemaakt worden.</span>`; }
}

let _liveTimer = null;
function renderLive(proj) {
  document.title = `Live · ${stopCanonical()}`;
  const draw = async () => {
    const buses = await fetchLive();
    const liveMap = new Map();
    for (const b of buses) {
      if (b.vertraging == null) continue;
      liveMap.set((b.omloop || "") + "|" + (b.rit || ""), { vertraging: b.vertraging, busnr: b.busnr });
    }
    const now = new Date();
    const wd = now.getDay() || 7, nowMin = now.getHours() * 60 + now.getMinutes();
    const dk = passages(proj, stopCanonical())
      .filter(d => (d.dagen || []).map(Number).includes(wd))
      .map(d => {
        const lv = liveMap.get(d.omloop + "|" + d.rit);
        const dep = lv ? lv.vertraging : null;
        const effMin = d.tijdMin + (dep || 0);
        return { ...d, vert: dep, live: !!lv, effMin, over: effMin - nowMin };
      })
      .filter(d => d.over >= -1)
      .sort((a, b) => a.effMin - b.effMin)
      .slice(0, 10);
    const rows = dk.length ? dk.map(d => {
      const over = Math.round(d.over);
      const overTxt = over <= 0 ? "nu" : over < 60 ? `over ${over} min` : _fmtMin(d.effMin);
      const liveTxt = d.live
        ? ` <span class="livemerk">🟢 ${d.vert > 0 ? "+" + d.vert + " min" : (d.vert < 0 ? d.vert + " min te vroeg" : "op tijd")}</span>`
        : "";
      return `<tr><td><span class="badge">${esc(d.lijn || "–")}</span></td><td>${esc(d.bestemming)}</td><td class="n">${esc(_fmtMin(d.tijdMin))}</td><td class="n ${over >= 0 && over < 15 ? "straks" : ""}">${esc(overTxt)}${liveTxt}</td></tr>`;
    }).join("") : `<tr><td colspan="4" class="muted">Geen doorkomsten meer vandaag aan deze halte.</td></tr>`;
    const nLive = dk.filter(d => d.live).length;
    $("root").innerHTML =
      `<div class="balk noprint"><a href="?net=${encodeURIComponent(NET_ID)}&h=${encodeURIComponent(stopCanonical())}">← haltebord</a> <a class="knop" href="/eigenkaart.html?net=${encodeURIComponent(NET_ID)}" target="_blank" rel="noopener">🗺️ Live kaart</a></div>` +
      `<h1>${esc(stopCanonical())}</h1><div class="muted">${esc(NET.naam || "")} · live doorkomsten · ${now.toLocaleString("nl-BE", { weekday: "long", hour: "2-digit", minute: "2-digit" })}</div>` +
      `<div class="live"><table><tr><th>Lijn</th><th>Richting</th><th>Uur</th><th>Binnen</th></tr>${rows}</table></div>` +
      `<p class="muted" style="margin-top:12px">${nLive ? "🟢 toont de echte verwachte tijd van een rijdende bus (met vertraging). " : ""}Overige uren zijn gepland volgens de dienstregeling. Ververst automatisch; de rijdende bus zie je live op de kaart.</p>`;
  };
  draw();
  clearInterval(_liveTimer);
  _liveTimer = setInterval(() => { if (!document.hidden) draw(); }, 15000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) draw(); });
}

(async () => {
  if (!NET_ID) { render(); return; }
  try { NET = await loadNet(); } catch (e) {
    $("root").innerHTML = `<h1>Haltebord</h1><p class="muted">${esc(e.message || "Kon het net niet laden.")}</p>` +
      `<p class="muted">Zet "Publiek haltebord" aan in de net-bouwer om de QR voor iedereen te laten werken.</p>`;
    return;
  }
  render();
})();
