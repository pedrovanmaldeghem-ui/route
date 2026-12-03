"use strict";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const PALETTE = ["#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#db2777", "#65a30d", "#ca8a04", "#4f46e5"];
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

async function api(body) {
  const r = await fetch("/api/gereden", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 403) { $("hoofd").style.display = "none"; $("gate").style.display = "block"; throw new Error(d.fout || "Log in."); }
  if (!r.ok || d.fout) throw new Error(d.fout || "HTTP " + r.status);
  return d;
}
function notice(t, kind) { const m = $("melding"); m.textContent = t; m.className = kind || "muted"; }

const mapView = L.map("kaart", { doubleClickZoom: false }).setView([51.05, 3.72], 10);
const OSM = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-bijdragers';
const layers = {
  "Standaard": L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: OSM }),
  "Openbaar vervoer (ÖPNVKarte)": L.tileLayer("https://tile.memomaps.de/tilegen/{z}/{x}/{y}.png", { maxZoom: 18, attribution: OSM + ", kaart memomaps.de" }),
  "Fietskaart (CyclOSM)": L.tileLayer("https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png", { maxZoom: 20, subdomains: "abc", attribution: OSM + ", stijl CyclOSM" }),
  "Humanitair": L.tileLayer("https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png", { maxZoom: 19, subdomains: "abc", attribution: OSM + ", stijl HOT" }),
  "Luchtfoto": L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Luchtfoto &copy; Esri" }),
};
let layerName = lsGet("rt-laag", "Standaard"); if (!layers[layerName]) layerName = "Standaard";
layers[layerName].addTo(mapView);
L.control.layers(layers, null, { position: "topright" }).addTo(mapView);
mapView.on("baselayerchange", (e) => lsSet("rt-laag", e.name));

let ROUTES = [];
const POINTS = {};
const LINE = {};
let thickness = Math.max(2, Math.min(10, +lsGet("ger-dikte", "4") || 4));
$("dikte").value = thickness;

function drawLine(r) {
  const pts = POINTS[r.id]; if (!pts) return;
  if (!LINE[r.id]) {
    LINE[r.id] = L.polyline(pts, { color: r.kleur, weight: thickness, opacity: .85 })
      .bindPopup(() => { const x = ROUTES.find((y) => y.id === r.id) || r; return `<b>${esc(x.naam)}</b><br>${x.km} km${x.datum ? " · " + esc(x.datum) : ""}`; });
  }
  LINE[r.id].setStyle({ color: r.kleur, weight: thickness });
  if (r.aan) LINE[r.id].addTo(mapView); else LINE[r.id].remove();
}
async function loadPoints(ids) {
  const needed = ids.filter((id) => !POINTS[id]);
  for (let i = 0; i < needed.length; i += 50) {
    const d = await api({ actie: "punten", ids: needed.slice(i, i + 50) });
    Object.assign(POINTS, d.punten);
  }
}
async function start() {
  try {
    const d = await api({ actie: "lijst" });
    ROUTES = d.routes || [];
    drawList();
    await loadPoints(ROUTES.filter((r) => r.aan).map((r) => r.id));
    ROUTES.forEach(drawLine);
    zoomAll();
  } catch (e) { notice(e.message, "fout"); }
}
function zoomAll() {
  const b = L.latLngBounds([]);
  for (const r of ROUTES) if (r.aan && LINE[r.id]) b.extend(LINE[r.id].getBounds());
  if (b.isValid()) mapView.fitBounds(b, { padding: [24, 24] });
}

function drawList() {
  const q = $("zoek").value.trim().toLowerCase();
  const viewEl = ROUTES.filter((r) => !q || r.naam.toLowerCase().includes(q) || (r.datum || "").includes(q))
    .sort((a, b) => (b.datum || "").localeCompare(a.datum || "") || b.toegevoegd - a.toegevoegd);
  const on = ROUTES.filter((r) => r.aan);
  $("telling").textContent = `${ROUTES.length} routes · ${on.length} zichtbaar · ${Math.round(on.reduce((s, r) => s + r.km, 0))} km`;
  if (!ROUTES.length) { $("lijst").innerHTML = `<div class="leeg">Nog geen routes. Importeer een GPX-bestand of teken een route op de kaart.</div>`; return; }
  if (!viewEl.length) { $("lijst").innerHTML = `<div class="leeg">Niets gevonden.</div>`; return; }
  $("lijst").innerHTML = viewEl.map((r) => `
    <div class="r${r.aan ? "" : " uit"}" data-id="${r.id}">
      <input type="checkbox" class="aan" ${r.aan ? "checked" : ""} title="Tonen op de kaart">
      <input type="color" class="kleur" value="${r.kleur}" title="Kleur">
      ${r.lijn ? `<span class="badge" style="background:${r.lijn.bg};color:${r.lijn.fg}">${esc(r.lijn.nr)}</span>` : ""}
      <div class="n"><b class="naam" title="Klik om de naam te wijzigen">${esc(r.naam)}</b><small>${r.km} km${r.datum ? " · " + esc(r.datum) : ""}${r.bron === "kaart" ? " · getekend" : r.bron === "lijn" ? " · lijn" : ""}</small></div>
      <div class="acties"><button class="zoom" title="Inzoomen">🔍</button><button class="weg" title="Verwijderen">🗑</button></div>
    </div>`).join("");
}
const rFrom = (el) => ROUTES.find((r) => r.id === el.closest(".r").dataset.id);

const _wait = new Map(); let _waitT = 0;
function saveLater(id, field) {
  const w = _wait.get(id) || { id }; Object.assign(w, field); _wait.set(id, w);
  clearTimeout(_waitT); _waitT = setTimeout(sendChanges, 1200);
}
async function sendChanges() {
  if (!_wait.size) return;
  const changes = [..._wait.values()]; _wait.clear();
  try { await api({ actie: "wijzig", wijzigingen: changes }); } catch (e) { notice("Niet bewaard: " + e.message, "fout"); }
}
window.addEventListener("pagehide", () => {
  if (_wait.size) navigator.sendBeacon("/api/gereden", new Blob([JSON.stringify({ actie: "wijzig", wijzigingen: [..._wait.values()] })], { type: "application/json" }));
});

$("lijst").addEventListener("change", async (e) => {
  const r = rFrom(e.target); if (!r) return;
  if (e.target.classList.contains("aan")) {
    r.aan = e.target.checked; e.target.closest(".r").classList.toggle("uit", !r.aan);
    if (r.aan && !POINTS[r.id]) { try { await loadPoints([r.id]); } catch (er) { notice(er.message, "fout"); } }
    drawLine(r); saveLater(r.id, { aan: r.aan }); drawCount();
  }
});
$("lijst").addEventListener("input", (e) => {
  if (!e.target.classList.contains("kleur")) return;
  const r = rFrom(e.target); r.kleur = e.target.value; drawLine(r); saveLater(r.id, { kleur: r.kleur });
});
$("lijst").addEventListener("click", async (e) => {
  const t = e.target; const row = t.closest(".r"); if (!row) return; const r = rFrom(t);
  if (t.classList.contains("zoom")) {
    if (!r.aan) { r.aan = true; row.querySelector(".aan").checked = true; row.classList.remove("uit"); saveLater(r.id, { aan: true }); }
    if (!POINTS[r.id]) await loadPoints([r.id]);
    drawLine(r); mapView.fitBounds(LINE[r.id].getBounds(), { padding: [30, 30] }); LINE[r.id].openPopup(); drawCount();
  } else if (t.classList.contains("weg")) {
    if (!t.classList.contains("zeker")) { t.classList.add("zeker"); t.textContent = "Zeker?"; setTimeout(() => { t.classList.remove("zeker"); t.textContent = "🗑"; }, 3000); return; }
    try {
      await api({ actie: "verwijder", id: r.id });
      if (LINE[r.id]) LINE[r.id].remove(); delete LINE[r.id]; delete POINTS[r.id];
      ROUTES = ROUTES.filter((x) => x.id !== r.id); drawList(); notice(`"${r.naam}" verwijderd.`, "ok");
    } catch (er) { notice(er.message, "fout"); }
  } else if (t.classList.contains("naam")) {
    const input = document.createElement("input"); input.type = "text"; input.value = r.naam; t.replaceWith(input); input.focus(); input.select();
    const ready = async (persist) => {
      const v = input.value.trim();
      if (persist && v && v !== r.naam) { r.naam = v; try { await api({ actie: "wijzig", wijzigingen: [{ id: r.id, naam: v }] }); } catch (er) { notice(er.message, "fout"); } }
      drawList();
    };
    input.addEventListener("keydown", (ev) => { if (ev.key === "Enter") ready(true); if (ev.key === "Escape") ready(false); });
    input.addEventListener("blur", () => ready(true));
  }
});
function drawCount() { const on = ROUTES.filter((r) => r.aan); $("telling").textContent = `${ROUTES.length} routes · ${on.length} zichtbaar · ${Math.round(on.reduce((s, r) => s + r.km, 0))} km`; }
$("zoek").addEventListener("input", drawList);
async function all(on) {
  const viewEl = new Set([...$("lijst").querySelectorAll(".r")].map((x) => x.dataset.id));
  const target = ROUTES.filter((r) => viewEl.has(r.id) && r.aan !== on);
  if (!target.length) return;
  target.forEach((r) => { r.aan = on; });
  if (on) { notice("Routes laden…"); try { await loadPoints(target.map((r) => r.id)); notice(""); } catch (e) { notice(e.message, "fout"); } }
  target.forEach(drawLine); drawList();
  try { await api({ actie: "wijzig", wijzigingen: target.map((r) => ({ id: r.id, aan: on })) }); } catch (e) { notice("Niet bewaard: " + e.message, "fout"); }
  if (on) zoomAll();
}
$("allesAan").onclick = () => all(true);
$("allesUit").onclick = () => all(false);
$("dikte").oninput = () => { thickness = +$("dikte").value; lsSet("ger-dikte", thickness); ROUTES.forEach((r) => LINE[r.id] && LINE[r.id].setStyle({ weight: thickness })); };

const nextColor = () => PALETTE[ROUTES.length % PALETTE.length];
function thinOut(pts, tol = 4) {
  if (pts.length < 3) return pts;
  const r = Math.PI / 180, lat0 = pts[0][0] * r, kx = 6371000 * Math.cos(lat0) * r, ky = 6371000 * r;
  const xy = pts.map((p) => [p[1] * kx, p[0] * ky]), keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let maxD = 0, idx = -1;
    const [ax, ay] = xy[a], [bx, by] = xy[b], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = xy[i]; let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy)); if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
function readGpx(labelText, fileName) {
  const doc = new DOMParser().parseFromString(labelText, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error(`${fileName}: geen geldig GPX-bestand.`);
  const out = [], baseNum = fileName.replace(/\.gpx$/i, "");
  const nameFrom = (el, n) => { const x = [...el.children].find((c) => c.localName === "name"); return (x && x.textContent.trim()) || (n > 1 ? `${baseNum} (${out.length + 1})` : baseNum); };
  const dateFrom = (el) => { const t = el.getElementsByTagName("time")[0] || doc.getElementsByTagName("time")[0]; return t ? t.textContent.slice(0, 10) : ""; };
  const pt = (p) => [+p.getAttribute("lat"), +p.getAttribute("lon")];
  const trks = [...doc.getElementsByTagName("trk")], rtes = [...doc.getElementsByTagName("rte")];
  for (const t of trks) {
    const pts = [...t.getElementsByTagName("trkpt")].map(pt).filter((p) => isFinite(p[0]) && isFinite(p[1]));
    if (pts.length > 1) out.push({ naam: nameFrom(t, trks.length), datum: dateFrom(t), pts });
  }
  if (!out.length) for (const t of rtes) {
    const pts = [...t.getElementsByTagName("rtept")].map(pt).filter((p) => isFinite(p[0]) && isFinite(p[1]));
    if (pts.length > 1) out.push({ naam: nameFrom(t, rtes.length), datum: dateFrom(t), pts });
  }
  if (!out.length) throw new Error(`${fileName}: geen route of spoor gevonden.`);
  return out;
}
async function addTo(r, source) {
  const pts = thinOut(r.pts);
  const d = await api({ actie: "bewaar", naam: r.naam, datum: r.datum, kleur: r.kleur || nextColor(), pts, bron: source, lijn: r.lijn });
  ROUTES.push(d.route); POINTS[d.route.id] = pts; drawLine(d.route);
  return d.route;
}
async function importData(files) {
  const list = [...files].filter((f) => /\.gpx$/i.test(f.name) || f.type.includes("gpx"));
  if (!list.length) { notice("Kies een .gpx-bestand.", "fout"); return; }
  let n = 0; const errors = [], fresh = [];
  for (const f of list) {
    try {
      for (const r of readGpx(await f.text(), f.name)) { notice(`Importeren… ${++n}`); fresh.push(await addTo(r, "gpx")); }
    } catch (e) { errors.push(e.message); }
  }
  drawList();
  if (fresh.length) {
    const b = L.latLngBounds([]); fresh.forEach((r) => LINE[r.id] && b.extend(LINE[r.id].getBounds()));
    if (b.isValid()) mapView.fitBounds(b, { padding: [24, 24] });
  }
  notice((fresh.length ? `${fresh.length} route${fresh.length > 1 ? "s" : ""} toegevoegd.` : "") + (errors.length ? " " + errors.join(" ") : ""), errors.length ? "fout" : "ok");
}
$("gpxIn").onchange = (e) => { importData(e.target.files); e.target.value = ""; };
const mapEl = $("kaart");
mapEl.addEventListener("dragover", (e) => { e.preventDefault(); });
mapEl.addEventListener("drop", (e) => { e.preventDefault(); if (e.dataTransfer.files.length) importData(e.dataTransfer.files); });

const LK_DEFAULT = "https://lijnkijker.lijnkijkernet.workers.dev";
const LK_MAP = { delijn: "gtfs", tec: "tec", mivb: "mivb" };
$("lijnBron").value = lsGet("ger-lkbron", LK_DEFAULT);
$("lijnBron").onchange = () => { lsSet("ger-lkbron", $("lijnBron").value.trim().replace(/\/+$/, "")); _lkIndex = {}; searchLine(); };
const lkBase = () => ($("lijnBron").value.trim() || LK_DEFAULT).replace(/\/+$/, "");
let _lkIndex = {}, lkChosen = null;
async function lkJson(path) {
  const url = lkBase() + path;
  const r = await fetch(url, { cache: "no-cache" });
  if (!r.ok) throw new Error("Lijnkijker gaf HTTP " + r.status);
  const t = await r.text(); const m = JSON.parse(t);
  if (m && typeof m.split === "number" && !m.id) {
    const b = url.slice(0, -5);
    const st = await Promise.all(Array.from({ length: m.split }, (_, i) => fetch(`${b}.s${i}.json`).then((x) => x.text())));
    return JSON.parse(st.join(""));
  }
  return m;
}
async function lkIndex(net) {
  if (!_lkIndex[net]) _lkIndex[net] = lkJson(`/${LK_MAP[net]}/index.json`).catch((e) => { delete _lkIndex[net]; throw e; });
  return _lkIndex[net];
}
const hexOk = (c) => /^[0-9a-f]{6}$/i.test(String(c || ""));
function lineColors(l) {
  const bg = hexOk(l.color) ? "#" + l.color.toLowerCase() : "#555555";
  const fg = hexOk(l.textColor || l.tekst) ? "#" + (l.textColor || l.tekst).toLowerCase() : (() => {
    const v = parseInt(bg.slice(1), 16), y = ((v >> 16) * 299 + ((v >> 8) & 255) * 587 + (v & 255) * 114) / 1000; return y > 150 ? "#000000" : "#ffffff"; })();
  const lineColor = /^#f[0-9a-f]f[0-9a-f]f[0-9a-f]$/i.test(bg) ? fg : bg;
  return { bg, fg, lijnKleur: lineColor };
}
async function lkColorsNet(net) {
  try { return await lkJson(`/${LK_MAP[net]}/lijnen.json`); } catch { return {}; }
}
let _lkLines = {};
async function searchLine() {
  const net = $("lijnNet").value, q = $("lijnZoek").value.trim().toLowerCase();
  lkChosen = null; $("lijnKlaar").disabled = true;
  if (!q) { $("lijnRes").innerHTML = `<div class="muted">Typ een lijnnummer.</div>`; return; }
  $("lijnRes").innerHTML = `<div class="muted">Zoeken…</div>`;
  try {
    const [idx, kl] = await Promise.all([lkIndex(net), _lkLines[net] || (_lkLines[net] = lkColorsNet(net))]);
    if ($("lijnZoek").value.trim().toLowerCase() !== q || $("lijnNet").value !== net) return;
    const opShort = {}; for (const k in kl) { const v = kl[k]; if (Array.isArray(v) && v[0] != null && !opShort[String(v[0]).toLowerCase()]) opShort[String(v[0]).toLowerCase()] = v; }
    const hits = (idx.lijnen || []).filter((l) => String(l.short).toLowerCase() === q || String(l.short).toLowerCase().startsWith(q)).slice(0, 40)
      .sort((a, b) => (String(a.short).toLowerCase() === q ? 0 : 1) - (String(b.short).toLowerCase() === q ? 0 : 1));
    if (!hits.length) { $("lijnRes").innerHTML = `<div class="muted">Geen lijn gevonden.</div>`; return; }
    $("lijnRes").innerHTML = hits.map((l) => { const v = opShort[String(l.short).toLowerCase()];
      const bg = v && hexOk(v[1]) ? "#" + v[1] : "#555", fg = v && hexOk(v[2]) ? "#" + v[2] : "#fff";
      return `<div class="opt" data-n="${l.n}"><span class="badge" style="background:${bg};color:${fg}">${esc(l.short)}</span><span>${esc(l.long)}</span></div>`; }).join("");
  } catch (e) {
    $("lijnRes").innerHTML = `<div class="fout" style="color:var(--bad)">Lijnkijker niet bereikbaar (${esc(e.message)}). Controleer het adres onder "Bron".</div>`;
  }
}
async function pickLine(n) {
  const net = $("lijnNet").value;
  $("lijnRes").innerHTML = `<div class="muted">Lijn laden…</div>`;
  try {
    const l = await lkJson(`/${LK_MAP[net]}/l/${n}.json`);
    const kl = (await (_lkLines[net] || lkColorsNet(net)))[l.id] || null;
    const k = lineColors({ color: (kl && kl[1]) || l.color, tekst: kl && kl[2] });
    const vars = [];
    const seen = new Set();
    (l.directions || []).forEach((d, di) => (d.variants || []).forEach((v, vi) => {
      const p = v.pts || []; if (p.length < 2) return;
      const sig = `${di}|${v.head}|${v.stops.length}|${p.length}|${p[0]}|${p[p.length - 1]}`;
      if (!seen.has(sig)) { seen.add(sig); vars.push({ di, vi, v }); }
    }));
    const best = {}; for (const x of vars) if (!best[x.di] || x.v.stops.length > best[x.di].v.stops.length) best[x.di] = x;
    lkChosen = { l, k, vars, net };
    $("lijnRes").innerHTML = `<div class="opt" style="cursor:default"><span class="badge" style="background:${k.bg};color:${k.fg}">${esc(l.short)}</span><b>${esc(l.long)}</b></div>` +
      vars.map((x, i) => `<label class="opt"><input type="checkbox" data-i="${i}" ${best[x.di] === x ? "checked" : ""}> ${(l.directions.length > 1 ? `R${x.di + 1} · ` : "")}naar ${esc(x.v.head)} <span class="muted">(${x.v.stops.length} haltes)</span></label>`).join("") +
      `<div class="muted" style="margin-top:6px"><a href="#" id="lijnTerug">← andere lijn</a></div>`;
    $("lijnTerug").onclick = (e) => { e.preventDefault(); searchLine(); };
    $("lijnKlaar").disabled = !vars.length;
  } catch (e) { $("lijnRes").innerHTML = `<div style="color:var(--bad)">Kon de lijn niet laden (${esc(e.message)}).</div>`; }
}
$("lijnRes").onclick = (e) => { const o = e.target.closest(".opt[data-n]"); if (o) pickLine(o.dataset.n); };
let _lzT = 0;
$("lijnZoek").oninput = () => { clearTimeout(_lzT); _lzT = setTimeout(searchLine, 250); };
$("lijnNet").onchange = searchLine;
$("lijnStart").onclick = () => { $("lijnImp").classList.add("aan"); $("lijnZoek").focus(); };
$("lijnStop").onclick = () => { $("lijnImp").classList.remove("aan"); };
$("lijnKlaar").onclick = async () => {
  if (!lkChosen) return;
  const { l, k, vars, net } = lkChosen;
  const choice = [...$("lijnRes").querySelectorAll("input[data-i]:checked")].map((c) => vars[+c.dataset.i]);
  if (!choice.length) { notice("Vink minstens één richting aan.", "fout"); return; }
  $("lijnKlaar").disabled = true;
  const fresh = [];
  try {
    for (const x of choice) {
      notice(`Importeren… ${fresh.length + 1}/${choice.length}`);
      fresh.push(await addTo({ naam: `${l.short} naar ${x.v.head}`, datum: "", kleur: k.lijnKleur, pts: x.v.pts,
        lijn: { nr: String(l.short), bg: k.bg, fg: k.fg, net } }, "lijn"));
    }
    drawList();
    const b = L.latLngBounds([]); fresh.forEach((r) => LINE[r.id] && b.extend(LINE[r.id].getBounds()));
    if (b.isValid()) mapView.fitBounds(b, { padding: [24, 24] });
    notice(`Lijn ${l.short} toegevoegd (${fresh.length} richting${fresh.length > 1 ? "en" : ""}).`, "ok");
  } catch (e) { notice(e.message, "fout"); }
  $("lijnKlaar").disabled = false;
};

let draw = null;
const BROUTER = "https://brouter.de/brouter";
async function pieceBetween(a, b) {
  if (!$("langsWeg").checked) return [[a.lat, a.lng], [b.lat, b.lng]];
  try {
    const ll = `${a.lng.toFixed(6)},${a.lat.toFixed(6)}|${b.lng.toFixed(6)},${b.lat.toFixed(6)}`;
    const r = await fetch(`${BROUTER}?lonlats=${encodeURIComponent(ll)}&profile=car-fast&alternativeidx=0&format=geojson`);
    if (!r.ok) throw new Error();
    const gj = await r.json();
    return gj.features[0].geometry.coordinates.map((c) => [c[1], c[0]]);
  } catch { notice("De weg volgen lukte niet; dit stuk is een rechte lijn.", "fout"); return [[a.lat, a.lng], [b.lat, b.lng]]; }
}
const drawPts = () => draw.stukken.length ? draw.stukken.flatMap((s, i) => i ? s.slice(1) : s) : draw.klikken.map((p) => [p.lat, p.lng]);
function kmFrom(pts) { let m = 0; for (let i = 1; i < pts.length; i++) m += L.latLng(pts[i - 1]).distanceTo(pts[i]); return Math.round(m / 100) / 10; }
function drawAt() {
  const pts = drawPts(); draw.lijn.setLatLngs(pts);
  $("tekenInfo").textContent = `${draw.klikken.length} punten · ${kmFrom(pts)} km`;
}
$("tekenStart").onclick = () => {
  if (draw) return;
  draw = { klikken: [], stukken: [], lijn: L.polyline([], { color: "#f59e0b", weight: 5, dashArray: "8 6" }).addTo(mapView), markers: L.layerGroup().addTo(mapView), bezig: false };
  $("teken").classList.add("aan"); $("tekenNaam").value = ""; mapView.getContainer().style.cursor = "crosshair"; drawAt();
};
function drawRoad() {
  if (!draw) return; draw.lijn.remove(); draw.markers.remove(); draw = null;
  $("teken").classList.remove("aan"); mapView.getContainer().style.cursor = "";
}
$("tekenStop").onclick = drawRoad;
mapView.on("click", async (e) => {
  if (!draw || draw.bezig) return;
  const p = e.latlng, prev = draw.klikken[draw.klikken.length - 1];
  draw.klikken.push(p);
  L.circleMarker(p, { radius: 5, color: "#b45309", fillColor: "#fff", fillOpacity: 1, weight: 2 }).addTo(draw.markers);
  if (prev) { draw.bezig = true; draw.stukken.push(await pieceBetween(prev, p)); draw.bezig = false; }
  drawAt();
});
$("tekenTerug").onclick = () => {
  if (!draw || !draw.klikken.length || draw.bezig) return;
  draw.klikken.pop(); if (draw.stukken.length >= draw.klikken.length && draw.stukken.length) draw.stukken.pop();
  const m = draw.markers.getLayers(); if (m.length) draw.markers.removeLayer(m[m.length - 1]);
  drawAt();
};
$("tekenKlaar").onclick = async () => {
  if (!draw) return;
  const pts = drawPts();
  if (pts.length < 2) { notice("Zet minstens twee punten op de kaart.", "fout"); return; }
  const nameStr = $("tekenNaam").value.trim() || `Getekende route ${new Date().toLocaleDateString("nl-BE")}`;
  try {
    $("tekenKlaar").disabled = true;
    const r = await addTo({ naam: nameStr, datum: new Date().toISOString().slice(0, 10), pts }, "kaart");
    drawRoad(); drawList(); notice(`"${r.naam}" bewaard.`, "ok");
  } catch (e) { notice(e.message, "fout"); } finally { $("tekenKlaar").disabled = false; }
};

const JSPDF_URL = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
let _jspdf = null;
function loadJsPdf() {
  if (window.jspdf) return Promise.resolve(window.jspdf);
  if (!_jspdf) _jspdf = new Promise((ok, nok) => {
    const s = document.createElement("script"); s.src = JSPDF_URL; s.async = true;
    s.onload = () => (window.jspdf ? ok(window.jspdf) : nok(new Error("PDF-bibliotheek niet geladen.")));
    s.onerror = () => { _jspdf = null; nok(new Error("PDF-bibliotheek niet bereikbaar.")); };
    document.head.appendChild(s);
  });
  return _jspdf;
}
function loadTile(url) {
  return new Promise((ok) => {
    const img = new Image(); img.crossOrigin = "anonymous";
    img.onload = () => ok(img); img.onerror = () => ok(null); img.src = url;
  });
}
async function drawTiles(ctx, layer, S) {
  const z = Math.round(mapView.getZoom()), T = 256, pb = mapView.getPixelBounds(), n = 2 ** z;
  const job = [];
  for (let tx = Math.floor(pb.min.x / T); tx <= Math.floor((pb.max.x - 1) / T); tx++)
    for (let ty = Math.floor(pb.min.y / T); ty <= Math.floor((pb.max.y - 1) / T); ty++) {
      if (ty < 0 || ty >= n) continue;
      const c = L.point(((tx % n) + n) % n, ty); c.z = z;
      job.push(loadTile(layer.getTileUrl(c)).then((img) => {
        if (img) ctx.drawImage(img, (tx * T - pb.min.x) * S, (ty * T - pb.min.y) * S, T * S, T * S);
        return img ? 0 : 1;
      }));
    }
  const miss = (await Promise.all(job)).reduce((a, b) => a + b, 0);
  return { mis: miss, totaal: job.length };
}
const withoutTags = (h) => { const d = document.createElement("div"); d.innerHTML = h || ""; return d.textContent.replace(/\s+/g, " ").trim(); };
async function mapAsView(routes) {
  const S = 2, size = mapView.getSize();
  const cv = document.createElement("canvas"); cv.width = size.x * S; cv.height = size.y * S;
  const ctx = cv.getContext("2d");
  ctx.fillStyle = "#f2efe9"; ctx.fillRect(0, 0, cv.width, cv.height);
  let layer = layers[layerName] || layers.Standaard, note = "";
  let r = await drawTiles(ctx, layer, S);
  if (r.mis && layer !== layers.Standaard) {
    ctx.fillRect(0, 0, cv.width, cv.height);
    layer = layers.Standaard; note = `Kaartstijl "${layerName}" kon niet mee in de PDF; standaardkaart gebruikt.`;
    r = await drawTiles(ctx, layer, S);
  }
  if (r.mis) note = `${r.mis} van de ${r.totaal} kaarttegels konden niet geladen worden.`;
  ctx.lineJoin = "round"; ctx.lineCap = "round"; ctx.globalAlpha = .85; ctx.lineWidth = thickness * S;
  for (const x of routes) {
    const pts = POINTS[x.id]; if (!pts || pts.length < 2) continue;
    ctx.strokeStyle = x.kleur; ctx.beginPath();
    pts.forEach((p, i) => { const q = mapView.latLngToContainerPoint(p); i ? ctx.lineTo(q.x * S, q.y * S) : ctx.moveTo(q.x * S, q.y * S); });
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  return { url: cv.toDataURL("image/jpeg", .9), w: size.x, h: size.y, bron: withoutTags(layer.options.attribution), noot: note };
}
const pdfText = (t) => String(t ?? "").replace(/[→⇒➜]/g, "->").replace(/[←⇐]/g, "<-").replace(/[–—]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, "...")
  .normalize("NFC").replace(/[^\x20-\x7e\xa0-\xff]/g, "").trim();
function shortOff(doc, t, max) {
  if (doc.getTextWidth(t) <= max) return t;
  while (t.length > 1 && doc.getTextWidth(t + "...") > max) t = t.slice(0, -1);
  return t.trimEnd() + "...";
}
async function exportPdf() {
  const routes = ROUTES.filter((r) => r.aan && POINTS[r.id])
    .sort((a, b) => (b.datum || "").localeCompare(a.datum || "") || b.toegevoegd - a.toegevoegd);
  if (!routes.length) { notice("Zet eerst minstens één route aan op de kaart.", "fout"); return; }
  const button = $("pdfKnop"); button.disabled = true; notice("PDF maken…");
  try {
    const [{ jsPDF }, view] = await Promise.all([loadJsPdf(), mapAsView(routes)]);
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    const PW = 297, PH = 210, M = 12, LAY = 72, GAP = 8;
    const today = new Date().toLocaleDateString("nl-BE", { day: "numeric", month: "long", year: "numeric" });
    const km = Math.round(routes.reduce((s, r) => s + r.km, 0));
    doc.setProperties({ title: "Gereden routes", creator: "Eigennet" });
    doc.setFont("helvetica", "bold"); doc.setFontSize(16); doc.setTextColor(26, 29, 33);
    doc.text("Gereden routes", M, M + 5);
    doc.setFont("helvetica", "normal"); doc.setFontSize(9.5); doc.setTextColor(107, 114, 128);
    doc.text(`${routes.length} route${routes.length > 1 ? "s" : ""} · ${km} km · ${today}`, M, M + 10.5);
    const top = M + 15, maxW = PW - 2 * M - LAY - GAP, maxH = PH - top - M - 5;
    const f = Math.min(maxW / view.w, maxH / view.h), mw = view.w * f, mh = view.h * f;
    doc.addImage(view.url, "JPEG", M, top, mw, mh);
    doc.setDrawColor(200, 204, 210); doc.setLineWidth(.2); doc.rect(M, top, mw, mh);
    doc.setFontSize(7); doc.setTextColor(107, 114, 128);
    doc.text(shortOff(doc, pdfText("Kaart: " + view.bron + (view.noot ? " · " + view.noot : "")), mw), M, top + mh + 4);
    const ROW = 9.5;
    let x = PW - M - LAY, y = top, colB = LAY, below = PH - M;
    doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor(26, 29, 33);
    doc.text("Legende", x, y + 3); y += 8;
    const newPage = () => {
      doc.addPage(); doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor(26, 29, 33);
      doc.text("Legende (vervolg)", M, M + 5);
      colB = (PW - 2 * M - 2 * GAP) / 3; x = M; y = M + 11;
    };
    for (const r of routes) {
      if (y + ROW > below) {
        const nextX = x + colB + GAP;
        if (doc.getNumberOfPages() > 1 && nextX + colB <= PW - M + .1) { x = nextX; y = M + 11; } else newPage();
      }
      doc.setDrawColor(r.kleur); doc.setLineWidth(Math.max(.8, thickness * .3)); doc.setLineCap("round");
      doc.line(x + .8, y + 2.2, x + 7, y + 2.2);
      let tx = x + 10;
      if (r.lijn) {
        doc.setFont("helvetica", "bold"); doc.setFontSize(8);
        const no = pdfText(r.lijn.nr), bw = Math.max(7, doc.getTextWidth(no) + 2.6);
        doc.setFillColor(r.lijn.bg || "#555555"); doc.setDrawColor(180, 180, 180); doc.setLineWidth(.15);
        doc.roundedRect(tx, y - .4, bw, 4.6, .8, .8, "FD");
        doc.setTextColor(r.lijn.fg || "#ffffff"); doc.text(no, tx + bw / 2, y + 2.9, { align: "center" });
        tx += bw + 2;
      }
      doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(26, 29, 33);
      doc.text(shortOff(doc, pdfText(r.naam) || "Zonder naam", x + colB - tx), tx, y + 3);
      doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(107, 114, 128);
      doc.text(`${r.km} km${r.datum ? " · " + pdfText(r.datum) : ""}${r.bron === "kaart" ? " · getekend" : r.bron === "lijn" ? " · lijn" : ""}`, x + 10, y + 6.6);
      y += ROW;
    }
    doc.save(`gereden-routes-${new Date().toISOString().slice(0, 10)}.pdf`);
    notice(view.noot ? "PDF gemaakt. " + view.noot : "PDF gemaakt.", view.noot ? "fout" : "ok");
  } catch (e) { notice("PDF maken lukte niet: " + e.message, "fout"); }
  finally { button.disabled = false; }
}
$("pdfKnop").onclick = exportPdf;

start();
