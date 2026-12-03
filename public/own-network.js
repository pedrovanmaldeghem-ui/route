const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const path = (n) => String(n).padStart(2, "0");
const minToHour = (m) => path(Math.floor(m / 60) % 24) + ":" + path(m % 60);
const hourToMin = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || "")); return m ? (+m[1]) * 60 + (+m[2]) : null; };
const DAY_NAMES = ["", "Ma", "Di", "Wo", "Do", "Vr", "Za", "Zo"];

let pw = "";
let netName = "";
let depots = [];
let blockStart = 1;
let tripStart = 1, tripMode = "doorlopend", tripNos = {};
let signIn = 5, signOut = 10;
let blockAssignment = {};
let hist = [];
let saveTimer = null, lastSaved = "", roadTimer = null;
const LS = "eigennet-concept";
let lines = [];
let active = 0;
let route = "heen";
let mode = "halte";
let opTheRoad = false;
const OSRM = "https://routing.openstreetmap.de/routed-foot/route/v1/driving/";
let currentId = "";

function emptyLine() { return { lijn: "", heen: [], terug: [], venster: { van: "06:00", tot: "22:00" }, vensterT: { van: "06:00", tot: "22:00" }, terugAuto: false, frequentie: 20, keertijd: 5, richtingen: "beide", dagen: [1, 2, 3, 4, 5] }; }
function L0() { return lines[active] || (lines[active] = emptyLine()); }
function activeStops() { return L0()[route]; }

async function net(body) {
  const r = await fetch("/api/net", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ beheer: pw, ...body }) });
  let d = {}; try { d = await r.json(); } catch {}
  if (!r.ok) throw new Error(d.fout || ("fout " + r.status));
  return d;
}

function snap() { try { const s = JSON.stringify(currentNet()); if (hist[hist.length - 1] === s) return; hist.push(s); if (hist.length > 80) hist.shift(); } catch {} }
function undo() {
  if (!hist.length) { $("status").textContent = "Niets om ongedaan te maken."; return; }
  const savedActive = active, savedRoute = route;
  let n; try { n = JSON.parse(hist.pop()); } catch { return; }
  fillForm(n, true);
  active = Math.min(savedActive, lines.length - 1); route = savedRoute;
  setRouteButtons(); drawLineTabs(); showLineForm(); drawMap(); drawStopTable();
  $("status").textContent = "Ongedaan gemaakt" + (hist.length ? " (" + hist.length + " stap(pen) over)" : "");
  planSave();
}
function planSave() {
  let n; try { n = currentNet(); } catch { return; }
  try { localStorage.setItem(LS, JSON.stringify(n)); } catch {}
  clearTimeout(saveTimer); saveTimer = setTimeout(autoSave, 4000);
}
async function autoSave() {
  let n; try { n = currentNet(); } catch { return; }
  if (!n.lijnen.some((l) => (l.heen || []).length >= 2)) return;
  const labelText = JSON.stringify(n);
  if (labelText === lastSaved) return;
  try { const d = await net({ actie: "bewaar", net: n }); currentId = d.net.id; lastSaved = JSON.stringify(currentNet()); $("status").textContent = "Automatisch bewaard ✓"; loadList(); }
  catch (e) { $("status").textContent = "Automatisch bewaren mislukt (lokaal bewaard)."; }
}

let mapView, outboundLayer, backLayer, outboundLine, backLine, setLayer, lengthCtrl, showOther = true;
let simLayer, simData = null, simT = 360, simPlay = false, simRAF = null, simPrevMs = 0, simSpeed = 60;
const busIcon = L.divIcon({ className: "busicon", html: "🚌", iconSize: [22, 22], iconAnchor: [11, 11] });
function initMap() {
  mapView = L.map("kaart").setView([51.05, 3.72], 12);
  const osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap-bijdragers" });
  const sat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Tiles &copy; Esri, Maxar, Earthstar Geographics" });
  const bike = L.tileLayer("https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; CyclOSM, OpenStreetMap-bijdragers" });
  const layers = { "Stratenkaart": osm, "Satelliet": sat, "Fietskaart": bike };
  let chosen = "Stratenkaart"; try { chosen = localStorage.getItem("eigennet-laag") || "Stratenkaart"; } catch {}
  (layers[chosen] || osm).addTo(mapView);
  L.control.layers(layers, null, { position: "topright" }).addTo(mapView);
  mapView.on("baselayerchange", (e) => { try { localStorage.setItem("eigennet-laag", e.name); } catch {} });
  L.control.scale({ metric: true, imperial: false, position: "bottomright" }).addTo(mapView);
  outboundLine = L.polyline([], { color: getComputedStyle(document.body).getPropertyValue("--heen") || "#1f5f8b", weight: 4, opacity: .85 }).addTo(mapView);
  backLine = L.polyline([], { color: getComputedStyle(document.body).getPropertyValue("--terug") || "#e0772e", weight: 4, opacity: .85, dashArray: "6 6" }).addTo(mapView);
  outboundLayer = L.layerGroup().addTo(mapView);
  backLayer = L.layerGroup().addTo(mapView);
  setLayer = L.layerGroup().addTo(mapView);
  simLayer = L.layerGroup().addTo(mapView);
  lengthCtrl = L.control({ position: "bottomleft" });
  lengthCtrl.onAdd = () => { const d = L.DomUtil.create("div", "lengtebadge"); d.id = "lengtebadge"; d.style.display = "none"; return d; };
  lengthCtrl.addTo(mapView);
  const volCtrl = L.control({ position: "topleft" });
  volCtrl.onAdd = () => { const b = L.DomUtil.create("button", "volknop"); b.type = "button"; b.title = "Volledig scherm aan/uit"; b.textContent = "⛶"; L.DomEvent.disableClickPropagation(b); b.onclick = toggleFull; return b; };
  volCtrl.addTo(mapView);
  mapView.on("click", (e) => { if (mode === "sleep") return; if (mode === "stelplaats") addDepotTo(e.latlng); else if (mode === "vorm") addShapePointTo(e.latlng); else clickStop(e.latlng); });
  mapView.on("mousedown", sleepStartFn);
  mapView.on("mousemove", sleepMoveFn);
  mapView.on("mouseup", sleepStopFn);
}
let sleepFrom = null;
function sleepStartFn(e) { if (mode !== "sleep") return; sleepFrom = e.latlng; mapView.dragging.disable(); snap(); }
function sleepMoveFn(e) {
  if (mode !== "sleep" || !sleepFrom) return;
  const dLat = e.latlng.lat - sleepFrom.lat, dLon = e.latlng.lng - sleepFrom.lng; sleepFrom = e.latlng;
  const hs = activeStops();
  hs.forEach((h) => { h.lat += dLat; h.lon += dLon; (h.vorm || []).forEach((v) => { v.lat += dLat; v.lon += dLon; }); });
  (route === "heen" ? outboundLine : backLine).setLatLngs(routePath(hs));
}
function sleepStopFn() {
  if (!sleepFrom) return;
  sleepFrom = null; mapView.dragging.enable();
  const hs = activeStops(); recalcStops(hs); drawMap(); drawStopTable(); planSave();
}
function nearestOtherStop(h) {
  const everything = [...(L0().heen || []), ...(L0().terug || [])].filter((x) => x !== h);
  const ph = mapView.latLngToLayerPoint([h.lat, h.lon]);
  let best = null, bd = 18;
  for (const x of everything) { const px = mapView.latLngToLayerPoint([x.lat, x.lon]); const d = ph.distanceTo(px); if (d < bd) { bd = d; best = x; } }
  return best;
}
function toggleFull() {
  const el = $("kaart"); if (!el) return;
  el.classList.toggle("vol");
  setTimeout(() => mapView.invalidateSize(), 60);
}
function linkStopPopup(m, h, hs) {
  m.bindPopup(() => `<div class="haltepop"><input class="pn" value="${esc(h.naam)}" placeholder="Haltenaam"><div style="margin-top:6px"><button class="pok">Opslaan</button> <button class="pweg">Verwijderen</button></div></div>`);
  m.on("popupopen", (e) => {
    const node = e.popup.getElement(); if (!node) return;
    const input = node.querySelector(".pn"); if (input) input.focus();
    const ok = node.querySelector(".pok"), road = node.querySelector(".pweg");
    if (ok) ok.onclick = () => { snap(); h.naam = input.value; m.closePopup(); drawMap(); drawStopTable(); planSave(); };
    if (input) input.onkeydown = (ev) => { if (ev.key === "Enter") { ev.preventDefault(); ok.click(); } };
    if (road) road.onclick = () => {
      snap(); const idx = hs.indexOf(h);
      if (idx > 0 && idx < hs.length - 1) hs[idx - 1].vorm = [...(hs[idx - 1].vorm || []), { lat: h.lat, lon: h.lon }, ...(h.vorm || [])];
      if (idx >= 0) hs.splice(idx, 1);
      m.closePopup(); recalcStops(hs); drawMap(); drawStopTable(); planSave();
    };
  });
}
function turnRouteTo(hs) {
  const n = hs.length; if (n < 2) return hs;
  const newShape = []; for (let k = 0; k < n; k++) newShape[k] = (k < n - 1) ? (hs[n - 2 - k].vorm || []).slice().reverse() : [];
  const r = hs.slice().reverse();
  r.forEach((h, k) => { h.vorm = newShape[k]; });
  return r;
}
function backFromOutbound(outbound) { return turnRouteTo((outbound || []).map((h) => ({ ...h, vorm: (h.vorm || []).map((v) => ({ lat: v.lat, lon: v.lon })) }))); }

function pathCum(path) { const c = [0]; for (let i = 1; i < path.length; i++) c[i] = c[i - 1] + distanceMeter({ lat: path[i - 1][0], lon: path[i - 1][1] }, { lat: path[i][0], lon: path[i][1] }); return c; }
function posOpPath(path, cum, frac) {
  if (path.length <= 1) return path[0];
  const until = cum[cum.length - 1] || 0; if (until === 0) return path[0];
  const d = Math.max(0, Math.min(1, frac)) * until;
  let i = 1; while (i < cum.length && cum[i] < d) i++;
  const a = path[i - 1], b = path[i] || path[i - 1], seg = (cum[i] || until) - cum[i - 1] || 1, f = (d - cum[i - 1]) / seg;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}
function buildSimulation(res) {
  const sims = []; let gMin = Infinity, gMax = -Infinity;
  for (const o of res.omlopen) {
    const legs = [], firstTrip = o.ritten[0], lastTrip = o.ritten[o.ritten.length - 1];
    const h0 = directionStops(lines[firstTrip.lijnIdx], firstTrip.richting)[0];
    const endHs = directionStops(lines[lastTrip.lijnIdx], lastTrip.richting), hN = endHs[endHs.length - 1];
    const result = nearestDepot({ lat: h0.lat, lon: h0.lon }), inr = nearestDepot({ lat: hN.lat, lon: hN.lon });
    if (result) { const path = [[result.stel.lat, result.stel.lon], [h0.lat, h0.lon]]; legs.push({ pad: path, cum: pathCum(path), start: firstTrip.vertrek - deadTime(result.m), eind: firstTrip.vertrek, dood: true }); }
    o.ritten.forEach((r) => { const path = routePath(directionStops(lines[r.lijnIdx], r.richting)); legs.push({ pad: path, cum: pathCum(path), start: r.vertrek, eind: r.aankomst, dood: false }); });
    if (inr) { const path = [[hN.lat, hN.lon], [inr.stel.lat, inr.stel.lon]]; legs.push({ pad: path, cum: pathCum(path), start: lastTrip.aankomst, eind: lastTrip.aankomst + deadTime(inr.m), dood: true }); }
    if (!legs.length) continue;
    const from = legs[0].start, until = legs[legs.length - 1].eind;
    gMin = Math.min(gMin, from); gMax = Math.max(gMax, until);
    sims.push({ omloop: o.omloop, legs, van: from, tot: until });
  }
  return { sims, min: isFinite(gMin) ? Math.floor(gMin) : 360, max: isFinite(gMax) ? Math.ceil(gMax) : 1200 };
}
function simPosition(sim, t) {
  if (t < sim.van || t > sim.tot) return null;
  for (let i = 0; i < sim.legs.length; i++) {
    const lg = sim.legs[i];
    if (t >= lg.start && t <= lg.eind) { const dur = lg.eind - lg.start; return { pos: posOpPath(lg.pad, lg.cum, dur > 0 ? (t - lg.start) / dur : 0), dood: lg.dood, rijdt: true }; }
    if (i < sim.legs.length - 1 && t > lg.eind && t < sim.legs[i + 1].start) { const last = lg.pad[lg.pad.length - 1]; return { pos: last, dood: false, rijdt: false }; }
  }
  return null;
}
function drawSim() {
  if (!simLayer) return;
  simLayer.clearLayers();
  if ($("simKlok")) $("simKlok").textContent = minToHour(Math.round(simT));
  if ($("simTijd")) $("simTijd").value = Math.round(simT);
  let n = 0;
  if (simData) for (const sim of simData.sims) {
    const r = simPosition(sim, simT); if (!r) continue;
    n++;
    L.marker(r.pos, { icon: busIcon, opacity: r.rijdt ? 1 : .55, zIndexOffset: 1000 }).addTo(simLayer)
      .bindTooltip(sim.omloop + (r.rijdt ? "" : " ⏸"), { permanent: true, direction: "top", className: "simtip" });
  }
  if ($("simTel")) $("simTel").textContent = n ? (n + " bus(sen) onderweg") : "geen bus onderweg";
}
function simSetReach() {
  if (!simData || !$("simTijd")) return;
  $("simTijd").min = simData.min; $("simTijd").max = simData.max;
  if (simT < simData.min || simT > simData.max) simT = simData.min;
}
function simStep(ms) {
  if (!simPlay) return;
  if (simPrevMs) simT += (ms - simPrevMs) / 1000 * simSpeed;
  simPrevMs = ms;
  const max = simData ? simData.max : 1439;
  if (simT >= max) { simT = max; drawSim(); stopSim(); return; }
  drawSim();
  simRAF = requestAnimationFrame(simStep);
}
function startSim() {
  if (!simData || !simData.sims.length) { showDutySheet(); }
  if (!simData || !simData.sims.length) { $("fout").textContent = "Genereer eerst een dienstblad (minstens één omloop)."; return; }
  simPlay = true; simPrevMs = 0; $("simPlay").textContent = "⏸ Pauze";
  simRAF = requestAnimationFrame(simStep);
}
function stopSim() { simPlay = false; if (simRAF) cancelAnimationFrame(simRAF); simRAF = null; if ($("simPlay")) $("simPlay").textContent = "▶ Afspelen"; }
function workLengthBadgeAt() {
  const b = document.getElementById("lengtebadge"); if (!b) return;
  const outbound = L0().heen, back = L0().terug;
  if (outbound.length < 2 && back.length < 2) { b.style.display = "none"; return; }
  const parts = [];
  if (outbound.length >= 2) parts.push(`<span class="h">Heen ${routeDistanceKm(outbound).toFixed(2)} km · ${tripDuration(outbound)} min</span>`);
  if (back.length >= 2) parts.push(`<span class="t">Terug ${routeDistanceKm(back).toFixed(2)} km · ${tripDuration(back)} min</span>`);
  b.innerHTML = parts.join(" &nbsp;·&nbsp; ");
  b.style.display = "block";
}
let searchTimer = null, searchHits = [], searchSel = -1;
async function fetchSearchSuggestions(q) {
  const r = await fetch("https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&addressdetails=0&countrycodes=be,nl,fr,lu&accept-language=nl&q=" + encodeURIComponent(q), { headers: { "Accept": "application/json" } });
  if (!r.ok) throw new Error("zoekfout");
  return r.json();
}
function showSearchSuggestions() {
  const el = $("zoeksug");
  if (!searchHits.length) { el.hidden = true; el.innerHTML = ""; return; }
  el.innerHTML = searchHits.map((t, i) => `<div data-i="${i}" class="${i === searchSel ? "sel" : ""}">${esc(t.display_name)}</div>`).join("");
  el.hidden = false;
  el.querySelectorAll("div[data-i]").forEach((d) => d.onclick = () => pickSearchHit(+d.dataset.i));
}
function pickSearchHit(i) {
  const t = searchHits[i]; if (!t) return;
  mapView.setView([+t.lat, +t.lon], 15);
  $("zoeksug").hidden = true; searchHits = []; searchSel = -1;
}
function planSearch() {
  const q = $("zoek").value.trim();
  clearTimeout(searchTimer);
  if (q.length < 3) { $("zoeksug").hidden = true; searchHits = []; return; }
  searchTimer = setTimeout(async () => {
    try { searchHits = await fetchSearchSuggestions(q); searchSel = -1; showSearchSuggestions(); }
    catch { $("zoeksug").hidden = true; }
  }, 350);
}
async function searchNow() {
  const q = $("zoek").value.trim(); if (q.length < 2) return;
  if (searchHits.length) { pickSearchHit(searchSel >= 0 ? searchSel : 0); return; }
  try { const d = await fetchSearchSuggestions(q); if (d.length) { searchHits = d; pickSearchHit(0); } else $("fout").textContent = `Niets gevonden voor "${q}".`; }
  catch { $("fout").textContent = "Zoeken mislukt (geen netwerk?)."; }
}
function myLocation() {
  if (!navigator.geolocation) { $("fout").textContent = "Locatie niet beschikbaar in deze browser."; return; }
  navigator.geolocation.getCurrentPosition(
    (p) => mapView.setView([p.coords.latitude, p.coords.longitude], 15),
    () => { $("fout").textContent = "Locatie geweigerd of niet beschikbaar."; });
}
function fitRoute() {
  const everything = lines.flatMap((l) => (l.heen || []).concat(l.terug || [])).map((h) => [h.lat, h.lon]).concat(depots.map((s) => [s.lat, s.lon]));
  if (everything.length) mapView.fitBounds(everything, { padding: [30, 30] }); else $("fout").textContent = "Nog geen route om te tonen.";
}
let nameBusy = false;
async function nameStopsViaAddress() {
  if (nameBusy) return;
  const hs = activeStops(); if (!hs.length) { $("fout").textContent = "Deze route heeft nog geen haltes."; return; }
  nameBusy = true; snap();
  for (let i = 0; i < hs.length; i++) {
    $("fout").textContent = `Haltes benoemen via adres… (${i + 1}/${hs.length})`;
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=nl&lat=${hs[i].lat}&lon=${hs[i].lon}`, { headers: { "Accept": "application/json" } });
      const d = await r.json(); const a = d.address || {};
      const street = a.road || a.pedestrian || a.footway || a.square || "";
      const place = a.village || a.town || a.city || a.municipality || a.suburb || a.hamlet || "";
      const nameStr = [street, place].filter(Boolean).join(", ") || d.name || "";
      if (nameStr) { hs[i].naam = nameStr; drawMap(); drawStopTable(); }
    } catch { }
    if (i < hs.length - 1) await new Promise((res) => setTimeout(res, 1100));
  }
  $("fout").textContent = ""; nameBusy = false; planSave();
}
const shapeIcon = L.divIcon({ className: "vormpt", iconSize: [12, 12], iconAnchor: [6, 6] });
const ghostIcon = L.divIcon({ className: "ghostpt", iconSize: [11, 11], iconAnchor: [5, 5] });
const setIcon = L.divIcon({ className: "stelpt", iconSize: [16, 16], iconAnchor: [8, 8] });
function distanceMeter(a, b) {
  const R = 6371000, rad = (x) => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
function routePoints(hs) {
  const pts = [];
  hs.forEach((h, hi) => { pts.push({ lat: h.lat, lon: h.lon, type: "halte", hi }); (h.vorm || []).forEach((v, vi) => pts.push({ lat: v.lat, lon: v.lon, type: "vorm", hi, vi })); });
  return pts;
}
function routePath(hs) { return routePoints(hs).map((p) => [p.lat, p.lon]); }
function segDistance(h, next) {
  const pts = [{ lat: h.lat, lon: h.lon }, ...(h.vorm || []), { lat: next.lat, lon: next.lon }];
  let d = 0; for (let i = 0; i < pts.length - 1; i++) d += distanceMeter(pts[i], pts[i + 1]); return d;
}
function kmh() { return Math.max(5, Math.min(90, Number($("snelheid").value) || 25)); }
function recalcStops(hs) { for (let i = 0; i < hs.length - 1; i++) hs[i].reistijd = Math.max(1, Math.round((segDistance(hs[i], hs[i + 1]) / 1000) / kmh() * 60)); if (hs.length) hs[hs.length - 1].reistijd = 0; }
async function addStopTo(lat, lon) {
  snap();
  const hs = activeStops();
  const previous = hs.length - 1;
  const h = { naam: (route === "heen" ? "H" : "T") + (hs.length + 1), lat, lon, reistijd: 0, vorm: [] };
  hs.push(h);
  if (opTheRoad && previous >= 0) { drawMap(); await layPieceOpRoad(hs, previous); }
  recalcStops(hs); drawMap(); drawStopTable();
  if (!opTheRoad) planAutoRoad();
}
async function layPieceOpRoad(hs, i) {
  const a = hs[i], b = hs[i + 1]; if (!a || !b) return;
  $("fout").textContent = "Stuk op de weg leggen…";
  try {
    const r = await fetch(`${OSRM}${a.lon},${a.lat};${b.lon},${b.lat}?overview=full&geometries=geojson&steps=false`);
    const d = await r.json();
    if (d && d.code === "Ok" && d.routes && d.routes[0]) hs[i].vorm = decimate(d.routes[0].geometry.coordinates.slice(1, -1), 250).map((c) => ({ lat: c[1], lon: c[0] }));
  } catch { }
  $("fout").textContent = "";
}
function addStopOpSegmentTo(hs, hi) {
  const nameStr = (route === "heen" ? "H" : "T") + (hs.length + 1);
  const next = hs[hi + 1];
  if (!next) {
    const prev = hs[hi - 1] || { lat: hs[hi].lat - 0.003, lon: hs[hi].lon - 0.003 };
    hs.splice(hi + 1, 0, { naam: nameStr, lat: hs[hi].lat + (hs[hi].lat - prev.lat) * 0.3, lon: hs[hi].lon + (hs[hi].lon - prev.lon) * 0.3, reistijd: 0, vorm: [] });
    return;
  }
  const shape = hs[hi].vorm || [];
  if (shape.length) {
    const mid = Math.floor(shape.length / 2), p = shape[mid];
    const fresh = { naam: nameStr, lat: p.lat, lon: p.lon, reistijd: 0, vorm: shape.slice(mid + 1) };
    hs[hi].vorm = shape.slice(0, mid);
    hs.splice(hi + 1, 0, fresh);
  } else {
    hs.splice(hi + 1, 0, { naam: nameStr, lat: (hs[hi].lat + next.lat) / 2, lon: (hs[hi].lon + next.lon) / 2, reistijd: 0, vorm: [] });
  }
}
function clickStop(latlng) {
  const hs = activeStops();
  if (hs.length >= 2) {
    const pts = routePoints(hs);
    let best = Infinity, bi = -1;
    for (let i = 0; i < pts.length - 1; i++) { const d = pointToSegment(latlng, pts[i], pts[i + 1]); if (d < best) { best = d; bi = i; } }
    if (bi >= 0 && best <= 50) {
      snap();
      const hi = pts[bi].hi;
      const old = hs[hi].vorm || [];
      const splitAt = pts[bi].type === "halte" ? 0 : pts[bi].vi + 1;
      hs[hi].vorm = old.slice(0, splitAt);
      hs.splice(hi + 1, 0, { naam: (route === "heen" ? "H" : "T") + (hs.length + 1), lat: latlng.lat, lon: latlng.lng, reistijd: 0, vorm: old.slice(splitAt) });
      recalcStops(hs); drawMap(); drawStopTable(); planSave(); planAutoRoad();
      return;
    }
  }
  addStopTo(latlng.lat, latlng.lng);
}
function planAutoRoad() {
  if (!$("autoweg") || !$("autoweg").checked) return;
  clearTimeout(roadTimer); roadTimer = setTimeout(() => followTheRoad(true), 1000);
}
function pointToSegment(p, a, b) {
  const mlat = 111320, mlon = 111320 * Math.cos(p.lat * Math.PI / 180);
  const ax = a.lon * mlon, ay = a.lat * mlat, bx = b.lon * mlon, by = b.lat * mlat, px = p.lng * mlon, py = p.lat * mlat;
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
  let t = ((px - ax) * dx + (py - ay) * dy) / len2; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function addShapePointTo(latlng) {
  const hs = activeStops();
  if (hs.length < 2) { alert("Teken eerst minstens twee haltes."); return; }
  snap();
  const pts = routePoints(hs);
  let best = Infinity, bi = -1;
  for (let i = 0; i < pts.length - 1; i++) { const d = pointToSegment(latlng, pts[i], pts[i + 1]); if (d < best) { best = d; bi = i; } }
  if (bi < 0) return;
  const a = pts[bi], h = hs[a.hi];
  if (!h.vorm) h.vorm = [];
  h.vorm.splice(a.type === "halte" ? 0 : a.vi + 1, 0, { lat: latlng.lat, lon: latlng.lng });
  recalcStops(hs); drawMap(); drawStopTable(); planSave();
}
function drawOneRoute(hs, lineObj, layer, act_) {
  layer.clearLayers();
  const shapeTotal = hs.reduce((s, h) => s + ((h.vorm && h.vorm.length) || 0), 0);
  const showShape = act_ && mode === "vorm" && shapeTotal <= 80;
  const showHandle = act_ && mode === "vorm";
  hs.forEach((h, i) => {
    const lab = i === 0 ? '<span class="endpt start">start</span>' : i === hs.length - 1 ? '<span class="endpt eind">eind</span>' : String(i + 1);
    if (act_) {
      const m = L.marker([h.lat, h.lon], { draggable: true }).addTo(layer).bindTooltip(lab, { permanent: true, direction: "top", className: route === "heen" ? "htip" : "ttip" });
      m.on("dragstart", () => snap());
      m.on("dragend", () => { const p = m.getLatLng(); h.lat = p.lat; h.lon = p.lng; const target = nearestOtherStop(h); if (target) { h.lat = target.lat; h.lon = target.lon; $("fout").textContent = "Vastgeklikt op een andere halte ✓"; setTimeout(() => { if ($("fout").textContent.startsWith("Vastgeklikt")) $("fout").textContent = ""; }, 2500); } recalcStops(hs); drawMap(); planSave(); planAutoRoad(); });
      linkStopPopup(m, h, hs);
      if (showShape) (h.vorm || []).forEach((v, vi) => {
        const vm = L.marker([v.lat, v.lon], { draggable: true, icon: shapeIcon }).addTo(layer).bindTooltip("Tik om te wissen", { direction: "top" });
        vm.on("dragstart", () => snap());
        vm.on("drag", () => { const p = vm.getLatLng(); v.lat = p.lat; v.lon = p.lng; lineObj.setLatLngs(routePath(hs)); });
        vm.on("dragend", () => { recalcStops(hs); drawStopTable(); planSave(); });
        vm.on("click", (e) => { L.DomEvent.stop(e); snap(); h.vorm.splice(vi, 1); recalcStops(hs); drawMap(); drawStopTable(); planSave(); });
      });
    } else {
      const endPt = i === 0 ? "#2d7d46" : i === hs.length - 1 ? "#c0392b" : (layer === outboundLayer ? "#1f5f8b" : "#e0772e");
      L.circleMarker([h.lat, h.lon], { radius: (i === 0 || i === hs.length - 1) ? 6 : 5, color: "#555", weight: 1, fillColor: endPt, fillOpacity: .85 }).addTo(layer).bindTooltip(lab, { permanent: true, direction: "top" });
    }
  });
  if (showHandle) {
    const pts = routePoints(hs);
    const step = Math.max(1, Math.ceil((pts.length - 1) / 60));
    for (let k = 0; k < pts.length - 1; k += step) {
      const a = pts[k], b = pts[k + 1];
      const mid = L.marker([(a.lat + b.lat) / 2, (a.lon + b.lon) / 2], { draggable: true, icon: ghostIcon }).addTo(layer).bindTooltip("Sleep om de lijn te buigen", { direction: "top" });
      let ref = null;
      mid.on("dragstart", () => { snap(); const hi = a.hi, at = a.type === "halte" ? 0 : a.vi + 1; if (!hs[hi].vorm) hs[hi].vorm = []; const p = mid.getLatLng(); ref = { lat: p.lat, lon: p.lng }; hs[hi].vorm.splice(at, 0, ref); });
      mid.on("drag", () => { if (ref) { const p = mid.getLatLng(); ref.lat = p.lat; ref.lon = p.lng; lineObj.setLatLngs(routePath(hs)); } });
      mid.on("dragend", () => { ref = null; recalcStops(hs); drawMap(); drawStopTable(); planSave(); });
    }
  }
  lineObj.setLatLngs(routePath(hs));
}
function styleRoute(lineObj, act) {
  lineObj.setStyle({ opacity: act ? .9 : .3, weight: act ? 4 : 3 });
  if (lineObj._path) lineObj._path.style.pointerEvents = act ? "auto" : "none";
  if (act) lineObj.bringToFront();
}
function drawMap() {
  if (!mapView) return;
  const outboundAct = route === "heen";
  if (showOther || outboundAct) drawOneRoute(L0().heen, outboundLine, outboundLayer, outboundAct); else { outboundLayer.clearLayers(); outboundLine.setLatLngs([]); }
  if (showOther || !outboundAct) drawOneRoute(L0().terug, backLine, backLayer, !outboundAct); else { backLayer.clearLayers(); backLine.setLatLngs([]); }
  styleRoute(outboundLine, outboundAct);
  styleRoute(backLine, !outboundAct);
  drawDepots();
  workLengthBadgeAt();
}
function drawDepots() {
  if (!setLayer) return;
  setLayer.clearLayers();
  depots.forEach((s, i) => {
    const m = L.marker([s.lat, s.lon], { draggable: true, icon: setIcon }).addTo(setLayer).bindTooltip("🏠 " + (s.naam || ("Stelplaats " + (i + 1))), { direction: "right" });
    m.on("dragstart", () => snap());
    m.on("dragend", () => { const p = m.getLatLng(); s.lat = p.lat; s.lon = p.lng; showDutySheet(); });
  });
}
function addDepotTo(latlng) {
  snap();
  const n = depots.length + 1;
  depots.push({ nr: String(n), naam: "Stelplaats " + n, afk: "", lat: latlng.lat, lon: latlng.lng });
  drawDepots(); drawDepotList(); showDutySheet();
}
function drawDepotList() {
  const el = $("stelplaatslijst");
  el.innerHTML = depots.length ? depots.map((s, i) =>
    `<div class="rij" style="gap:8px;margin:4px 0;align-items:flex-end"><div><label>Nummer</label><input data-si="${i}" data-k="nr" value="${esc(s.nr)}" style="width:80px"></div><div><label>Afk.</label><input data-si="${i}" data-k="afk" value="${esc(s.afk || "")}" placeholder="bv. LOK" style="width:74px"></div><div><label>Naam</label><input data-si="${i}" data-k="naam" value="${esc(s.naam)}" style="width:190px"></div><button class="no" data-weg="${i}">✕</button></div>`
  ).join("") : `<span class="muted">Nog geen stelplaatsen - klik op de kaart in de modus "Stelplaats".</span>`;
  el.querySelectorAll("input").forEach((input) => input.onchange = () => { snap(); depots[+input.dataset.si][input.dataset.k] = input.value; drawDepots(); showDutySheet(); });
  el.querySelectorAll("button[data-weg]").forEach((b) => b.onclick = () => { snap(); depots.splice(+b.dataset.weg, 1); drawDepots(); drawDepotList(); showDutySheet(); });
}
function nearestDepot(point) {
  let best = null, bd = Infinity;
  for (const s of depots) { const d = distanceMeter({ lat: s.lat, lon: s.lon }, point); if (d < bd) { bd = d; best = s; } }
  return best ? { stel: best, m: bd } : null;
}
function deadTime(m) { return Math.max(1, Math.round((m / 1000) / kmh() * 60)); }
function drawStopTable() {
  const hs = activeStops();
  const tb = $("haltetabel").querySelector("tbody");
  tb.innerHTML = hs.map((h, i) =>
    `<tr><td class="n">${i + 1}</td>` +
    `<td><input data-i="${i}" data-k="naam" value="${esc(h.naam)}" style="width:100%"></td>` +
    `<td>${i < hs.length - 1 ? `<input class="n" type="number" min="0" max="600" data-i="${i}" data-k="reistijd" value="${h.reistijd}" style="width:80px">` : "<span class=muted>eindpunt</span>"}</td>` +
    `<td>${i < hs.length - 1 ? `<button data-op="vast" data-i="${i}" title="${h.vast ? "Dit stuk is vastgezet - klik om vrij te geven (Volg de weg herberekent het weer)" : "Dit stuk vastzetten - Volg de weg laat het staan"}">${h.vast ? "🔒" : "🔓"}</button>` : ""}<button data-op="omhoog" data-i="${i}">↑</button><button data-op="omlaag" data-i="${i}">↓</button><button data-op="invoeg" data-i="${i}" title="Halte hierna invoegen">＋</button><button class="no" data-op="weg" data-i="${i}">✕</button></td></tr>`
  ).join("") || `<tr><td colspan="4" class="muted">Nog geen haltes op deze route - klik op de kaart.</td></tr>`;
  tb.querySelectorAll("input").forEach((input) => input.onchange = () => {
    snap();
    const i = +input.dataset.i, k = input.dataset.k;
    if (k === "reistijd") hs[i].reistijd = Math.max(0, Math.min(600, Math.round(+input.value || 0)));
    else hs[i][k] = input.value;
    planSave();
  });
  tb.querySelectorAll("button").forEach((btn) => btn.onclick = () => {
    snap();
    const i = +btn.dataset.i, op = btn.dataset.op;
    if (op === "vast") { hs[i].vast = !hs[i].vast; drawStopTable(); drawMap(); planSave(); return; }
    if (op === "weg") {
      if (i > 0 && i < hs.length - 1) hs[i - 1].vorm = [...(hs[i - 1].vorm || []), { lat: hs[i].lat, lon: hs[i].lon }, ...(hs[i].vorm || [])];
      hs.splice(i, 1);
    }
    else if (op === "omhoog" && i > 0) [hs[i - 1], hs[i]] = [hs[i], hs[i - 1]];
    else if (op === "omlaag" && i < hs.length - 1) [hs[i + 1], hs[i]] = [hs[i], hs[i + 1]];
    else if (op === "invoeg") addStopOpSegmentTo(hs, i);
    recalcStops(hs); drawMap(); drawStopTable();
  });
  planSave();
}

function decimate(arr, max) { if (arr.length <= max) return arr; const step = Math.ceil(arr.length / max); return arr.filter((_, i) => i % step === 0 || i === arr.length - 1); }
function importGPX(labelText) {
  const doc = new DOMParser().parseFromString(labelText, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("Kon het GPX-bestand niet lezen.");
  snap();
  const fetchData = (tag) => [...doc.getElementsByTagNameNS("*", tag)].map((p) => { const n = p.getElementsByTagNameNS("*", "name")[0]; return { lat: +p.getAttribute("lat"), lon: +p.getAttribute("lon"), naam: (n && n.textContent || "").trim() }; }).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
  const wpt = fetchData("wpt"), rtept = fetchData("rtept"), trkpt = fetchData("trkpt");
  const stops = wpt.length >= 2 ? wpt : (rtept.length >= 2 ? rtept : []);
  buildRouteOutPoints(stops, trkpt, "GPX-bestand");
}
function buildRouteOutPoints(stops, track, source) {
  let hs;
  if (stops.length >= 2) {
    hs = stops.map((p, i) => ({ naam: p.naam || ((route === "heen" ? "H" : "T") + (i + 1)), lat: p.lat, lon: p.lon, reistijd: 0, vorm: [] }));
    if (track.length >= 2) splitShapeOverStops(hs, track);
  } else if (track.length >= 2) {
    const t = track;
    hs = [{ naam: route === "heen" ? "H1" : "T1", lat: t[0].lat, lon: t[0].lon, reistijd: 0, vorm: decimate(t.slice(1, -1), 250).map((p) => ({ lat: p.lat, lon: p.lon })) },
          { naam: route === "heen" ? "H2" : "T2", lat: t[t.length - 1].lat, lon: t[t.length - 1].lon, reistijd: 0, vorm: [] }];
  } else {
    throw new Error("Geen bruikbare punten in het " + (source || "bestand") + ".");
  }
  recalcStops(hs);
  L0()[route] = hs;
  drawMap(); drawStopTable();
  const everything = hs.flatMap((h) => [[h.lat, h.lon], ...(h.vorm || []).map((v) => [v.lat, v.lon])]);
  if (everything.length) mapView.fitBounds(everything, { padding: [30, 30] });
  if (!track.length && $("autoweg") && $("autoweg").checked && hs.length >= 2) followTheRoad(true);
}
function kmlCoords(txt) {
  return String(txt || "").trim().split(/\s+/).map((s) => {
    const a = s.split(","); const lon = +a[0], lat = +a[1];
    return { lat, lon };
  }).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
}
function importKML(labelText) {
  const doc = new DOMParser().parseFromString(labelText, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("Kon het KML-bestand niet lezen.");
  snap();
  const placemarks = [...doc.getElementsByTagNameNS("*", "Placemark")];
  const stops = [], track = [];
  for (const pm of placemarks) {
    const nEl = pm.getElementsByTagNameNS("*", "name")[0];
    const nameStr = (nEl && nEl.textContent || "").trim();
    for (const pt of [...pm.getElementsByTagNameNS("*", "Point")]) {
      const cEl = pt.getElementsByTagNameNS("*", "coordinates")[0];
      const c = kmlCoords(cEl && cEl.textContent); if (c[0]) stops.push({ lat: c[0].lat, lon: c[0].lon, naam: nameStr });
    }
    for (const ln of [...pm.getElementsByTagNameNS("*", "LineString")]) {
      const cEl = ln.getElementsByTagNameNS("*", "coordinates")[0];
      track.push(...kmlCoords(cEl && cEl.textContent));
    }
  }
  if (!stops.length && !track.length) throw new Error("Geen punten of lijn in het KML-bestand.");
  buildRouteOutPoints(stops, track, "KML-bestand");
}
async function kmzToKml(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf), td = new TextDecoder();
  let off = 0;
  while (off + 30 <= u8.length) {
    if (dv.getUint32(off, true) !== 0x04034b50) break;
    const flags = dv.getUint16(off + 6, true), method = dv.getUint16(off + 8, true);
    const compSize = dv.getUint32(off + 18, true);
    const nameLen = dv.getUint16(off + 26, true), extraLen = dv.getUint16(off + 28, true);
    const nameStr = td.decode(u8.subarray(off + 30, off + 30 + nameLen));
    const dataStart = off + 30 + nameLen + extraLen;
    if (flags & 0x08) throw new Error("Deze KMZ is niet leesbaar (gestreamd). Exporteer in My Maps als KML.");
    const comp = u8.subarray(dataStart, dataStart + compSize);
    if (/\.kml$/i.test(nameStr)) {
      if (method === 0) return td.decode(comp);
      if (method === 8) return await new Response(new Blob([comp]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
      throw new Error("Compressiemethode in de KMZ wordt niet ondersteund.");
    }
    off = dataStart + compSize;
  }
  throw new Error("Geen KML gevonden in het KMZ-bestand.");
}
function splitShapeOverStops(hs, track) {
  const idx = hs.map((h) => { let bi = 0, bd = Infinity; for (let i = 0; i < track.length; i++) { const d = distanceMeter(h, track[i]); if (d < bd) { bd = d; bi = i; } } return bi; });
  for (let i = 1; i < idx.length; i++) if (idx[i] <= idx[i - 1]) idx[i] = idx[i - 1] + 1;
  for (let i = 0; i < hs.length - 1; i++) hs[i].vorm = decimate(track.slice(idx[i] + 1, idx[i + 1]), 250).map((p) => ({ lat: p.lat, lon: p.lon }));
  if (hs.length) hs[hs.length - 1].vorm = [];
}
async function followTheRoad(keepStops) {
  const hs = activeStops();
  if (hs.length < 2) { if (!keepStops) alert("Teken eerst minstens twee haltes."); return; }
  if (!keepStops) snap();
  let done = 0, fixed = 0, failed = 0, detoured = 0;
  for (let i = 0; i < hs.length - 1; i++) {
    if (hs[i].vast) { fixed++; continue; }
    $("fout").textContent = `Route op de weg leggen… (${i + 1}/${hs.length - 1})`;
    const a = hs[i], b = hs[i + 1];
    const via = decimate((hs[i].vorm || []).filter((v) => Number.isFinite(v.lat) && Number.isFinite(v.lon)), 23);
    const points = [[a.lon, a.lat], ...via.map((v) => [v.lon, v.lat]), [b.lon, b.lat]];
    const coords = points.map((p) => p[0] + "," + p[1]).join(";");
    let d;
    try {
      const r = await fetch(`${OSRM}${coords}?overview=full&geometries=geojson&steps=false&continue_straight=false`);
      d = await r.json();
    } catch (e) { failed++; continue; }
    if (!d || d.code !== "Ok" || !d.routes || !d.routes[0]) { failed++; continue; }
    const geo = d.routes[0].geometry.coordinates;
    const lenFrom = (pts) => { let s = 0; for (let k = 1; k < pts.length; k++) s += distanceMeter({ lat: pts[k - 1][1], lon: pts[k - 1][0] }, { lat: pts[k][1], lon: pts[k][0] }); return s; };
    const corridor = lenFrom(points), snapLen = lenFrom(geo);
    if (via.length && snapLen - corridor > 150 && snapLen > corridor * 1.5) { detoured++; continue; }
    hs[i].vorm = decimate(geo.slice(1, -1), 250).map((c) => ({ lat: c[1], lon: c[0] }));
    done++;
  }
  hs[hs.length - 1].vorm = [];
  recalcStops(hs); drawMap(); drawStopTable();
  if (keepStops) { $("fout").textContent = ""; return; }
  const parts = [];
  if (done) parts.push(`${done} stuk${done > 1 ? "ken" : ""} op de weg gelegd`);
  if (fixed) parts.push(`${fixed} vastgezet stuk${fixed > 1 ? "ken" : ""} behouden`);
  if (detoured) parts.push(`${detoured} stuk${detoured > 1 ? "ken maakten" : " maakte"} een rare omweg - jouw getekende lijn behouden`);
  if (failed) parts.push(`${failed} stuk${failed > 1 ? "ken" : ""} niet berekend - teken dit zelf en zet het op slot (🔒)`);
  const warn = failed || detoured;
  $("fout").textContent = warn ? ("Let op: " + parts.join("; ") + ".") : "";
  if (!warn) setTimeout(() => { $("fout").textContent = ""; }, 4000);
}

let publicStopSign = false;
function readNetForm() {
  netName = $("naam").value;
  if ($("publiekHaltebord")) publicStopSign = !!$("publiekHaltebord").checked;
  if ($("omloopStart")) blockStart = Math.max(1, Math.round(+$("omloopStart").value || 1)); else if (blockStart == null) blockStart = 1;
  tripStart = Math.max(0, Math.round(+$("ritStart").value || 1)); tripMode = $("ritModus").value;
  signIn = Math.max(0, Math.min(120, Math.round(+$("mAanmeld").value || 0))); signOut = Math.max(0, Math.min(120, Math.round(+$("mAfmeld").value || 0)));
}
function showNetForm() {
  $("naam").value = netName;
  if ($("omloopStart")) $("omloopStart").value = blockStart == null ? 1 : blockStart;
  $("ritStart").value = tripStart == null ? 1 : tripStart; $("ritModus").value = tripMode === "omloop" ? "omloop" : "doorlopend";
  $("mAanmeld").value = signIn == null ? 5 : signIn; $("mAfmeld").value = signOut == null ? 10 : signOut;
  if ($("publiekHaltebord")) $("publiekHaltebord").checked = !!publicStopSign;
}
function readLineForm() {
  const l = L0();
  l.lijn = $("lijn").value;
  l.venster = { van: $("van").value, tot: $("tot").value };
  l.vensterT = { van: $("vanT").value, tot: $("totT").value };
  l.terugAuto = !!($("terugAuto") && $("terugAuto").checked);
  l.frequentie = +$("freq").value; l.keertijd = +$("keer").value; l.richtingen = $("richting").value;
  l.dagen = [...document.querySelectorAll("#dagen input:checked")].map((i) => +i.value);
}
function setBackFields() {
  const both = $("richting").value !== "heen";
  const auto = !!($("terugAuto") && $("terugAuto").checked);
  if ($("terugAutoRij")) $("terugAutoRij").style.display = both ? "" : "none";
  const showBackHours = both && !auto;
  if ($("terugVan")) $("terugVan").style.display = showBackHours ? "" : "none";
  if ($("terugTot")) $("terugTot").style.display = showBackHours ? "" : "none";
}
function showLineForm() {
  const l = L0();
  $("lijn").value = l.lijn || "";
  $("van").value = (l.venster && l.venster.van) || "06:00"; $("tot").value = (l.venster && l.venster.tot) || "22:00";
  const vt = l.vensterT || l.venster || {};
  $("vanT").value = vt.van || "06:00"; $("totT").value = vt.tot || "22:00";
  if ($("terugAuto")) $("terugAuto").checked = !!l.terugAuto;
  $("freq").value = l.frequentie || 20; $("keer").value = l.keertijd == null ? 5 : l.keertijd; $("richting").value = l.richtingen === "heen" ? "heen" : "beide";
  document.querySelectorAll("#dagen input").forEach((i) => { i.checked = (l.dagen || []).includes(+i.value); });
  setBackFields();
}
function drawLineTabs() {
  $("lijntabs").innerHTML = lines.map((l, i) => `<button data-i="${i}" class="${i === active ? "aan" : ""}">${esc(l.lijn ? "Lijn " + l.lijn : "Lijn " + (i + 1))}</button>`).join("") + `<button id="lijnbij" class="accent">+ lijn</button>`;
  $("lijntabs").querySelectorAll("button[data-i]").forEach((b) => b.onclick = () => { readLineForm(); active = +b.dataset.i; route = "heen"; setRouteButtons(); drawLineTabs(); showLineForm(); drawMap(); drawStopTable(); });
  $("lijnbij").onclick = () => { snap(); readLineForm(); lines.push(emptyLine()); active = lines.length - 1; route = "heen"; setRouteButtons(); drawLineTabs(); showLineForm(); drawMap(); drawStopTable(); planSave(); };
}
function setRouteButtons() { $("rtHeen").classList.toggle("aan", route === "heen"); $("rtTerug").classList.toggle("aan", route === "terug"); }
function setModeButtons() { $("modHalte").classList.toggle("aan", mode === "halte"); $("modVorm").classList.toggle("aan", mode === "vorm"); $("modStel").classList.toggle("aan", mode === "stelplaats"); if ($("modSleep")) $("modSleep").classList.toggle("aan", mode === "sleep"); }

function tripDuration(hs) { return hs.slice(0, -1).reduce((s, h) => s + (h.reistijd || 0), 0); }
function blockLabel(prefix, no) { return (prefix ? prefix + "-" : "") + no; }
function daysText(ds) {
  const s = [...new Set(ds)].sort((a, b) => a - b); const runs = []; let i = 0;
  while (i < s.length) { let j = i; while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++; runs.push(j > i ? DAY_NAMES[s[i]] + "–" + DAY_NAMES[s[j]] : DAY_NAMES[s[i]]); i = j + 1; }
  return runs.join(", ");
}
function lineTrips(l, li) {
  const hFrom = hourToMin(l.venster.van), hUntil = hourToMin(l.venster.tot);
  const vt = l.vensterT || l.venster;
  const tFrom = hourToMin(vt.van), tUntil = hourToMin(vt.tot);
  const freq = Math.max(1, Math.min(120, Math.round(l.frequentie || 20)));
  const turn = Math.max(0, Math.min(120, Math.round(l.keertijd || 0)));
  const both = l.richtingen !== "heen";
  const outbound = l.heen, back = (l.terug && l.terug.length >= 2) ? l.terug : backFromOutbound(l.heen);
  if (outbound.length < 2) throw new Error(`Lijn ${l.lijn || "?"}: teken een heenroute van minstens twee haltes.`);
  if (hFrom == null || hUntil == null || hUntil < hFrom) throw new Error(`Lijn ${l.lijn || "?"}: controleer het heen-tijdsvenster.`);
  if (both && (tFrom == null || tUntil == null || tUntil < tFrom)) throw new Error(`Lijn ${l.lijn || "?"}: controleer het terug-tijdsvenster.`);
  const rdH = tripDuration(outbound), rdT = tripDuration(back);
  if (rdH <= 0) throw new Error(`Lijn ${l.lijn || "?"}: de reistijd is 0 - vul reistijden in.`);
  const hFromH = outbound[0], hToH = outbound[outbound.length - 1], tFromH = back[0], tToH = back[back.length - 1];
  const hFirst = hFromH.naam, hLast = hToH.naam, tFirst = tFromH.naam, tLast = tToH.naam;
  const trips = [];
  const backTrip = (t) => ({ lijn: l.lijn, lijnIdx: li, richting: "terug", vertrek: t, aankomst: t + rdT, van: tFirst, naar: tLast, vanLat: tFromH.lat, vanLon: tFromH.lon, naarLat: tToH.lat, naarLon: tToH.lon, keer: turn });
  for (let t = hFrom; t <= hUntil; t += freq) {
    trips.push({ lijn: l.lijn, lijnIdx: li, richting: "heen", vertrek: t, aankomst: t + rdH, van: hFirst, naar: hLast, vanLat: hFromH.lat, vanLon: hFromH.lon, naarLat: hToH.lat, naarLon: hToH.lon, keer: turn });
    if (both && l.terugAuto) trips.push(backTrip(t + rdH + turn));
  }
  if (both && !l.terugAuto) for (let t = tFrom; t <= tUntil; t += freq) trips.push(backTrip(t));
  return { lijn: l.lijn, rdH, rdT, aantal: trips.length, ritten: trips };
}
const CONNECT_M = 300;
function tripCloseOn(last, r) {
  if (last.naar && r.van && last.naar === r.van) return true;
  if (last.naarLat == null || r.vanLat == null) return false;
  return distanceMeter({ lat: last.naarLat, lon: last.naarLon }, { lat: r.vanLat, lon: r.vanLon }) <= CONNECT_M;
}
function link(trips) {
  const sorted = trips.slice().sort((a, z) => a.vertrek - z.vertrek || a.lijnIdx - z.lijnIdx || (a.richting > z.richting ? 1 : -1));
  const blockList = [];
  for (const r of sorted) {
    let topPick = -1, bestArr = -1;
    for (let i = 0; i < blockList.length; i++) {
      const last = blockList[i].ritten[blockList[i].ritten.length - 1];
      if (tripCloseOn(last, r) && last.aankomst + last.keer <= r.vertrek && last.aankomst > bestArr) { topPick = i; bestArr = last.aankomst; }
    }
    if (topPick >= 0) blockList[topPick].ritten.push(r); else blockList.push({ ritten: [r] });
  }
  return blockList;
}
function generateNet() {
  if (!lines.length) throw new Error("Voeg minstens één lijn toe.");
  const perLine = lines.map((l, li) => lineTrips(l, li));
  const groups = {};
  for (let d = 1; d <= 7; d++) {
    const act = lines.map((l, li) => li).filter((li) => (lines[li].dagen || []).includes(d));
    if (!act.length) continue;
    const sig = act.join(",");
    (groups[sig] = groups[sig] || { dagen: [], lijnIdxs: act }).dagen.push(d);
  }
  const groupList = Object.values(groups).sort((a, z) => a.dagen[0] - z.dagen[0]);
  if (!groupList.length) throw new Error("Geen enkele lijn heeft rijdagen - vink minstens één dag aan.");
  const day = [];
  let blockNo = blockStart == null ? 1 : blockStart;
  for (const g of groupList) {
    const sig = g.lijnIdxs.join(",");
    const pool = g.lijnIdxs.flatMap((li) => perLine[li].ritten.map((r) => ({ ...r })));
    pool.forEach((r) => { r.dagKey = sig + "#" + r.lijnIdx + "|" + r.richting + "|" + r.vertrek; });
    for (const o of link(pool)) { const no = blockNo++; o.ritten.forEach((r) => { r.autoNr = no; }); }
    pool.forEach((r) => { const ov = blockAssignment[r.dagKey]; r.omloopNr = (ov != null && ov !== "" && Number.isFinite(+ov)) ? +ov : r.autoNr; });
    pool.sort((a, z) => a.vertrek - z.vertrek || a.lijnIdx - z.lijnIdx);
    day.push({ dagen: g.dagen.slice(), sig, ritten: pool });
  }
  const blockList = [];
  for (const grp of day) {
    const byNo = {};
    grp.ritten.forEach((r) => { (byNo[r.omloopNr] = byNo[r.omloopNr] || []).push(r); });
    Object.keys(byNo).sort((a, z) => (+a) - (+z)).forEach((no) => {
      const trips = byNo[no].slice().sort((a, z) => a.vertrek - z.vertrek);
      const first = trips[0], h0 = directionStops(lines[first.lijnIdx], first.richting)[0];
      const home = nearestDepot({ lat: h0.lat, lon: h0.lon });
      let overlap = false; for (let i = 1; i < trips.length; i++) if (trips[i].vertrek < trips[i - 1].aankomst) overlap = true;
      blockList.push({ omloop: blockLabel(home ? home.stel.nr : "", no), nr: +no, dagen: grp.dagen.slice(), ritten: trips, overlap });
    });
  }
  const baseNum = tripStart == null ? 1 : tripStart;
  const evenBase = baseNum % 2 === 0 ? baseNum : baseNum + 1;
  let outboundT = evenBase, backT = evenBase + 1;
  for (const o of blockList) {
    if (tripMode === "omloop") { outboundT = evenBase; backT = evenBase + 1; }
    o.ritten.forEach((r, i) => {
      r.ritKey = o.omloop + "#" + i;
      const ov = tripNos[r.ritKey];
      if (ov != null && ov !== "") { r.ritNr = String(ov); return; }
      if (r.richting === "terug") { r.ritNr = String(backT); backT += 2; }
      else { r.ritNr = String(outboundT); outboundT += 2; }
    });
  }
  return { omlopen: blockList, perLijn: perLine, dag: day };
}
function directionStops(l, direction) {
  const back = (l.terug && l.terug.length >= 2) ? l.terug : backFromOutbound(l.heen);
  return direction === "terug" ? back : l.heen;
}
function routeDistanceKm(hs) { let m = 0; for (let i = 0; i < hs.length - 1; i++) m += segDistance(hs[i], hs[i + 1]); return m / 1000; }
function tripPass(r) {
  const hs = directionStops(lines[r.lijnIdx], r.richting);
  let t = r.vertrek; const out = [];
  for (let i = 0; i < hs.length; i++) { out.push({ naam: hs[i].naam, tijd: t, rand: i === 0 || i === hs.length - 1 }); t += (hs[i].reistijd || 0); }
  return out;
}
const durationText = (m) => Math.floor(m / 60) + ":" + path(m % 60);
function peakVehicles(windows) {
  const ev = [];
  windows.forEach((v) => { ev.push([v.van, 1]); ev.push([v.tot, -1]); });
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let c = 0, m = 0; for (const [, d] of ev) { c += d; if (c > m) m = c; } return m;
}
function buildStat(stats) {
  if (!stats.length) return "";
  const groups = {};
  stats.forEach((s) => { (groups[s.groep] = groups[s.groep] || []).push(s); });
  let out = `<h2 style="margin-top:14px">Samenvatting &amp; materiaalbehoefte</h2>`;
  Object.keys(groups).forEach((g) => {
    const row = groups[g];
    const pk = peakVehicles(row.map((s) => ({ van: s.van, tot: s.tot })));
    let sKm = 0, sService = 0, sRow = 0, sTrips = 0;
    const trs = row.map((s) => {
      const km = s.kmRij + s.kmDood; sKm += km; sService += s.dienstMin; sRow += s.rijMin; sTrips += s.ritten;
      const prod = s.dienstMin > 0 ? Math.round(s.rijMin / s.dienstMin * 100) : 0;
      return `<tr><td>${esc(s.omloop)}</td><td class="n">${s.ritten}</td><td class="n">${durationText(s.rijMin)}</td><td class="n">${durationText(s.pauzeMin)}</td><td class="n">${durationText(s.dienstMin)}</td><td class="n">${km.toFixed(1)}</td><td class="n">${prod}%</td><td>${s.overlap ? '<span class="waarschuw">⚠</span>' : ""}</td></tr>`;
    }).join("");
    out += `<div class="omloopblok"><div class="omloopkop">${esc(g)} - ${row.length} omloop(en) · <b>${pk} bus(sen) nodig</b> <span class="muted">(piek gelijktijdig)</span></div>
      <table><thead><tr><th>Omloop</th><th>Ritten</th><th>Rijtijd</th><th>Pauze</th><th>Diensttijd</th><th>km</th><th>Productiviteit</th><th></th></tr></thead>
      <tbody>${trs}</tbody>
      <tfoot><tr style="font-weight:700"><td>Totaal</td><td class="n">${sTrips}</td><td class="n">${durationText(sRow)}</td><td></td><td class="n">${durationText(sService)}</td><td class="n">${sKm.toFixed(1)}</td><td class="n">${sService > 0 ? Math.round(sRow / sService * 100) : 0}%</td><td></td></tr></tfoot></table></div>`;
  });
  return out;
}
function toCSV(rowList) {
  return "﻿" + rowList.map((r) => r.map((c) => { const s = String(c == null ? "" : c); return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(";")).join("\r\n");
}
function downloadCSV(nameStr, labelText) {
  const b = new Blob([labelText], { type: "text/csv;charset=utf-8" });
  const u = URL.createObjectURL(b); const a = document.createElement("a");
  a.href = u; a.download = nameStr; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 2000);
}
function safeName() { return (netName || "net").replace(/[^\w.-]+/g, "_"); }
function exportDayPlanCSV() {
  const res = showDutySheet(); if (!res) return;
  const rows = [["Rijdagen", "Vertrek", "Aankomst", "Lijn", "Richting", "Van", "Naar", "Omloop"]];
  res.dag.forEach((grp) => { const g = daysText(grp.dagen); grp.ritten.forEach((r) => rows.push([g, minToHour(r.vertrek), minToHour(r.aankomst), r.lijn || "", r.richting, r.van, r.naar, r.omloopNr])); });
  downloadCSV(safeName() + "-dagplanning.csv", toCSV(rows));
}
function exportBlocksCSV() {
  const res = showDutySheet(); if (!res) return;
  const rows = [["Omloop", "Rijdagen", "RitNr", "Lijn", "Richting", "Vertrek", "Aankomst", "Van", "Naar"]];
  res.omlopen.forEach((o) => { const g = daysText(o.dagen); o.ritten.forEach((r) => rows.push([o.omloop, g, r.ritNr, r.lijn || "", r.richting, minToHour(r.vertrek), minToHour(r.aankomst), r.van, r.naar])); });
  downloadCSV(safeName() + "-omlopen.csv", toCSV(rows));
}
function showDayPlan(day) {
  const el = $("dagplanning"); if (!el) return;
  const block = day.map((grp) => {
    const rowList = grp.ritten.map((r) =>
      `<tr><td class="n">${esc(r.ritNr != null ? r.ritNr : "")}</td><td class="n">${minToHour(r.vertrek)}</td><td class="n">${minToHour(r.aankomst)}</td><td>${esc(r.lijn || "?")}</td><td>${r.richting}</td><td>${esc(r.van)} → ${esc(r.naar)}</td><td><input class="omlnr n" data-dag="${esc(r.dagKey)}" value="${esc(r.omloopNr)}" style="width:70px"></td></tr>`
    ).join("");
    return `<div class="omloopblok"><div class="omloopkop">${esc(daysText(grp.dagen))} - ${grp.ritten.length} ritten</div>
      <table><thead><tr><th>Ritnr</th><th>Vertrek</th><th>Aankomst</th><th>Lijn</th><th>Richting</th><th>Traject</th><th>Omloop</th></tr></thead><tbody>${rowList}</tbody></table></div>`;
  }).join("");
  el.innerHTML = block;
  el.querySelectorAll("input.omlnr").forEach((input) => input.onchange = () => {
    if (!blockAssignment || typeof blockAssignment !== "object") blockAssignment = {};
    const v = input.value.trim();
    snap();
    if (v === "" || !Number.isFinite(+v)) delete blockAssignment[input.dataset.dag]; else blockAssignment[input.dataset.dag] = Math.round(+v);
    showDutySheet();
  });
}
function showDutySheet() {
  readNetForm(); readLineForm();
  $("fout").textContent = ""; $("status").textContent = "";
  let res;
  try { res = generateNet(); } catch (e) { $("fout").textContent = e.message; $("dienstblad").innerHTML = ""; return null; }
  const { omlopen: blockList, perLijn: perLine, dag: day } = res;
  showDayPlan(day);
  const overview = perLine.map((p) => `Lijn ${esc(p.lijn || "?")}: heen ${p.rdH} min${p.rdT !== p.rdH ? " / terug " + p.rdT + " min" : ""}, ${p.aantal} ritten/dag`).join(" · ");
  const untilTrips = blockList.reduce((s, o) => s + o.ritten.length, 0);
  const withOverlap = blockList.filter((o) => o.overlap).length;
  const setAbbr = (st) => st ? ((st.afk && st.afk.trim()) ? st.afk.trim() : st.nr) : "";
  const stopTr = (nameStr, time, rand) => `<div class="db-rij${rand ? " rand" : ""}"><span class="db-naam">${esc(nameStr)}</span><span class="db-leader"></span><span class="db-tijd">${minToHour(time)}</span></div>`;
  const deadBlock = (first, label, fromName, toName, m, departure, arrival) =>
    `<div class="db-blok db-dood${first ? " eerste" : ""}"><div class="db-code">— / ${label} / ${(m / 1000).toFixed(3)} km</div>` +
    stopTr(fromName, departure, true) + stopTr(toName, arrival, true) + `</div>`;
  const nowT = new Date();
  const dateStr = String(nowT.getDate()).padStart(2, "0") + "/" + String(nowT.getMonth() + 1).padStart(2, "0") + "/" + nowT.getFullYear();
  const statRows = [];
  const sheets = blockList.map((o) => {
    const firstTrip = o.ritten[0], lastTrip = o.ritten[o.ritten.length - 1];
    const startTime = firstTrip.vertrek, endTime = lastTrip.aankomst;
    const h0 = directionStops(lines[firstTrip.lijnIdx], firstTrip.richting)[0];
    const endHs = directionStops(lines[lastTrip.lijnIdx], lastTrip.richting); const hN = endHs[endHs.length - 1];
    const result = nearestDepot({ lat: h0.lat, lon: h0.lon });
    const inr = nearestDepot({ lat: hN.lat, lon: hN.lon });
    const outTime = result ? deadTime(result.m) : 0, inTime = inr ? deadTime(inr.m) : 0;
    const outDeparture = startTime - outTime;
    const inArrival = endTime + inTime;
    const stampOn = (result ? outDeparture : startTime) - (signIn || 0);
    const stampOff = (inr ? inArrival : endTime) + (signOut || 0);
    const startPlace = result ? setAbbr(result.stel) : h0.naam;
    const endPlace = inr ? setAbbr(inr.stel) : hN.naam;
    const kmRow = o.ritten.reduce((s, r) => s + routeDistanceKm(directionStops(lines[r.lijnIdx], r.richting)), 0);
    const rowMin = o.ritten.reduce((s, r) => s + (r.aankomst - r.vertrek), 0);
    let pauseMin = 0; for (let i = 1; i < o.ritten.length; i++) { const g = o.ritten[i].vertrek - o.ritten[i - 1].aankomst; if (g > 0) pauseMin += g; }
    statRows.push({ omloop: o.omloop, groep: daysText(o.dagen), kmRij: kmRow, kmDood: ((result ? result.m : 0) + (inr ? inr.m : 0)) / 1000, rijMin: rowMin, pauzeMin: pauseMin, dienstMin: stampOff - stampOn, van: stampOn, tot: stampOff, ritten: o.ritten.length, overlap: o.overlap });
    const blocks = [];
    if (result) blocks.push(deadBlock(true, "OUT", result.stel.naam, h0.naam, result.m, outDeparture, startTime));
    o.ritten.forEach((r, i) => {
      const hs = directionStops(lines[r.lijnIdx], r.richting);
      const km = routeDistanceKm(hs).toFixed(3);
      const first = (i === 0 && !result) ? " eerste" : "";
      let block = `<div class="db-blok${first}"><div class="db-code">Lijn ${esc(r.lijn || "?")} / rit <input class="ritnr" data-key="${esc(r.ritKey)}" value="${esc(r.ritNr)}"> / ${km} km</div>`;
      block += tripPass(r).map((h) => stopTr(h.naam, h.tijd, h.rand)).join("");
      const follow = o.ritten[i + 1];
      if (follow) { const gap = follow.vertrek - r.aankomst; if (gap > 0) block += `<div class="db-pauze"><span class="db-naam">Pauze</span><span class="db-leader"></span><span class="db-tijd">${durationText(gap)}</span></div>`; }
      block += `</div>`;
      blocks.push(block);
    });
    if (inr) blocks.push(deadBlock(false, "Empty", hN.naam, inr.stel.naam, inr.m, endTime, inArrival));
    return `<div class="db-vel">
      <div class="db-kop"><div class="db-kop-naam">${esc(netName || "Eigen net")}</div><div class="db-kop-datum">Ingaande: ${dateStr}</div></div>
      <div class="db-kop2">
        <div class="db-loop"><div class="db-loop-groep">Lijn ${esc(firstTrip.lijn || "?")}</div><div class="db-loop-nr">${esc(o.omloop)}</div></div>
        <table class="db-stempel"><thead><tr><th>Dienst<br>Type</th><th>Dienstnr</th><th>Stempel<br>uur</th><th>Begin<br>plaats</th><th>Begin<br>tijd</th><th>Einde<br>tijd</th><th>Einde<br>plaats</th><th>Stempel<br>uur</th></tr></thead>
        <tbody><tr><td>st</td><td>${esc(o.omloop)}</td><td>${minToHour(stampOn)}</td><td>${esc(startPlace)}</td><td>${minToHour(result ? outDeparture : startTime)}</td><td>${minToHour(inr ? inArrival : endTime)}</td><td>${esc(endPlace)}</td><td>${minToHour(stampOff)}</td></tr></tbody></table>
      </div>
      <div class="db-dagen" style="margin-bottom:8px">Rijdagen: ${esc(daysText(o.dagen))} · ${o.ritten.length} ritten${o.overlap ? ` · <span class="waarschuw">⚠ overlappende ritten</span>` : ""}</div>
      <div class="db-kolommen">${blocks.join("")}</div></div>`;
  }).join("");
  $("netstat").innerHTML = buildStat(statRows);
  simData = buildSimulation(res); simSetReach(); if (!simPlay) drawSim();
  $("dienstblad").innerHTML = `<div class="saldo" style="margin:6px 0">${overview}</div><div class="saldo">${blockList.length} omloop(en), ${untilTrips} ritten in totaal.${withOverlap ? ` <span class="waarschuw">${withOverlap} omloop(en) met overlappende ritten.</span>` : ""}</div>` + sheets;
  $("dienstblad").querySelectorAll("input.ritnr").forEach((input) => input.onchange = () => {
    if (!tripNos || typeof tripNos !== "object") tripNos = {};
    const v = input.value.trim();
    snap();
    if (v === "") delete tripNos[input.dataset.key]; else tripNos[input.dataset.key] = v;
    showDutySheet();
  });
  planSave();
  return res;
}

function buildProjection() {
  let res; try { res = generateNet(); } catch { return null; }
  const blockList = {}, routes = {};
  for (const o of res.omlopen) {
    const arr = blockList[o.omloop] || (blockList[o.omloop] = []);
    for (const r of o.ritten) {
      const hs = directionStops(lines[r.lijnIdx], r.richting);
      const rk = r.lijnIdx + ":" + r.richting;
      if (!routes[rk]) {
        const stopList = hs.map((h) => [h.naam, +h.lat, +h.lon, Math.max(0, Math.round(h.reistijd || 0))]);
        const pts = [];
        hs.forEach((h) => { pts.push([+h.lat, +h.lon]); (h.vorm || []).forEach((v) => pts.push([+v.lat, +v.lon])); });
        routes[rk] = { haltes: stopList, pts };
      }
      arr.push([String(r.ritNr || ""), String(r.lijn || ""), hs[0].naam, hs[hs.length - 1].naam, minToHour(r.vertrek), minToHour(r.aankomst), o.dagen.slice(), +routeDistanceKm(hs).toFixed(3), rk]);
    }
  }
  return { omlopen: blockList, routes };
}
function currentNet() {
  readNetForm(); readLineForm();
  return { id: currentId || undefined, naam: netName, publiekHaltebord: !!publicStopSign, stelplaatsen: depots.map((s) => ({ nr: s.nr, naam: s.naam, afk: s.afk || "", lat: s.lat, lon: s.lon })), omloopStart: blockStart, ritStart: tripStart, ritModus: tripMode, ritNrs: tripNos || {}, omloopToewijzing: blockAssignment || {}, aanmeld: signIn, afmeld: signOut, projectie: buildProjection(), lijnen: lines.map((l) => ({
    lijn: l.lijn, heen: l.heen, terug: l.terug,
    venster: l.venster, vensterT: l.vensterT || l.venster, terugAuto: !!l.terugAuto, frequentie: l.frequentie, keertijd: l.keertijd, richtingen: l.richtingen, dagen: l.dagen,
  })) };
}
async function save() {
  $("fout").textContent = ""; $("status").textContent = "";
  if (!showDutySheet()) return;
  try { const d = await net({ actie: "bewaar", net: currentNet() }); currentId = d.net.id; $("status").textContent = "Bewaard ✓"; loadList(); }
  catch (e) { $("fout").textContent = e.message; }
}
function fillForm(n, keepView) {
  currentId = n.id || "";
  netName = n.naam || "";
  publicStopSign = !!n.publiekHaltebord;
  depots = Array.isArray(n.stelplaatsen) ? n.stelplaatsen.map((s) => ({ nr: String(s.nr || ""), naam: String(s.naam || ""), afk: String(s.afk || ""), lat: +s.lat, lon: +s.lon })).filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon)) : [];
  blockStart = n.omloopStart == null ? 1 : n.omloopStart;
  tripStart = n.ritStart == null ? 1 : n.ritStart; tripMode = n.ritModus === "omloop" ? "omloop" : "doorlopend";
  tripNos = (n.ritNrs && typeof n.ritNrs === "object") ? { ...n.ritNrs } : {};
  blockAssignment = (n.omloopToewijzing && typeof n.omloopToewijzing === "object") ? { ...n.omloopToewijzing } : {};
  signIn = n.aanmeld == null ? 5 : n.aanmeld; signOut = n.afmeld == null ? 10 : n.afmeld;
  lines = (n.lijnen && n.lijnen.length ? n.lijnen : [emptyLine()]).map((l) => ({
    lijn: l.lijn || "",
    heen: (l.heen || []).map((h) => ({ ...h, vorm: (h.vorm || []).map((v) => ({ lat: v.lat, lon: v.lon })) })), terug: (l.terug || []).map((h) => ({ ...h, vorm: (h.vorm || []).map((v) => ({ lat: v.lat, lon: v.lon })) })),
    venster: { van: (l.venster && l.venster.van) || "06:00", tot: (l.venster && l.venster.tot) || "22:00" },
    vensterT: { van: (l.vensterT && l.vensterT.van) || (l.venster && l.venster.van) || "06:00", tot: (l.vensterT && l.vensterT.tot) || (l.venster && l.venster.tot) || "22:00" },
    terugAuto: !!l.terugAuto,
    frequentie: l.frequentie || 20, keertijd: l.keertijd == null ? 5 : l.keertijd, richtingen: l.richtingen === "heen" ? "heen" : "beide",
    dagen: l.dagen || [1, 2, 3, 4, 5],
  }));
  active = 0; route = "heen";
  showNetForm();
  setRouteButtons(); drawLineTabs(); showLineForm(); drawMap(); drawStopTable(); drawDepotList();
  if (!keepView) {
    const everything = lines.flatMap((l) => l.heen.concat(l.terug)).map((h) => [h.lat, h.lon]).concat(depots.map((s) => [s.lat, s.lon]));
    if (everything.length) mapView.fitBounds(everything, { padding: [30, 30] });
  }
  showDutySheet();
}
async function loadList() {
  try {
    const d = await net({ actie: "lijst" });
    const nets = (d.nets || []).slice().sort((a, z) => (a.id === currentId ? -1 : z.id === currentId ? 1 : (z.gewijzigd || 0) - (a.gewijzigd || 0)));
    $("netlijst").innerHTML = nets.length ? nets.map((n) =>
      `<div style="margin:4px 0${n.id === currentId ? ";font-weight:700" : ""}">${n.id === currentId ? "▸ " : ""}<button data-laad="${esc(n.id)}">${esc(n.naam)}</button> <span class="muted" style="font-weight:400">${n.stelplaatsen ? n.stelplaatsen + " stelplaats(en) · " : ""}${n.lijnen} lijn(en)${(n.lijnnrs || []).length ? " (" + n.lijnnrs.map(esc).join(", ") + ")" : ""}${n.id === currentId ? " · huidig" : ""}</span> <button class="no" data-weg="${esc(n.id)}">verwijderen</button></div>`
    ).join("") : `<span class="muted">Nog geen netten opgeslagen.</span>`;
    $("netlijst").querySelectorAll("button[data-laad]").forEach((b) => b.onclick = async () => { const d2 = await net({ actie: "laad", id: b.dataset.laad }); fillForm(d2.net); window.scrollTo({ top: 0, behavior: "smooth" }); });
    $("netlijst").querySelectorAll("button[data-weg]").forEach((b) => b.onclick = async () => { if (confirm("Dit net verwijderen?")) { await net({ actie: "verwijder", id: b.dataset.weg }); if (currentId === b.dataset.weg) newNet(); loadList(); } });
  } catch (e) { $("netlijst").textContent = e.message; }
}
function newNet() { fillForm({ naam: "", stelplaatsen: [], lijnen: [emptyLine()] }); currentId = ""; $("dienstblad").innerHTML = ""; $("status").textContent = ""; }

$("dagen").innerHTML = [1, 2, 3, 4, 5, 6, 7].map((d) => `<label><input type="checkbox" value="${d}"${d <= 5 ? " checked" : ""}>${DAY_NAMES[d]}</label>`).join("");
let started = false;
function startupPanel() {
  if (started) return; started = true;
  $("aanmeld").hidden = true; $("paneel").hidden = false;
  initMap(); setTimeout(() => mapView.invalidateSize(), 50);
  newNet(); loadList(); wireAutosave();
  try { const c = localStorage.getItem(LS); if (c) { const n = JSON.parse(c); if (n && n.lijnen && n.lijnen.some((l) => (l.heen || []).length >= 2)) { fillForm(n); $("status").textContent = "Vorige (automatisch bewaarde) versie hersteld."; } } } catch {}
  hist = [];
}
$("open").onclick = async () => { pw = $("pw").value; $("aanmeldfout").textContent = ""; try { await net({ actie: "lijst" }); } catch (e) { $("aanmeldfout").textContent = e.message; return; } startupPanel(); };
$("pw").addEventListener("keydown", (e) => { if (e.key === "Enter") $("open").click(); });
$("rtHeen").onclick = () => { route = "heen"; setRouteButtons(); drawMap(); drawStopTable(); };
$("rtTerug").onclick = () => { route = "terug"; setRouteButtons(); drawMap(); drawStopTable(); };
$("toggleAnder").onclick = () => { showOther = !showOther; $("toggleAnder").textContent = showOther ? "Andere route verbergen" : "Andere route tonen"; $("toggleAnder").classList.toggle("aan", !showOther); drawMap(); };
$("opdeweg").onchange = () => { opTheRoad = $("opdeweg").checked; };
$("modHalte").onclick = () => { mode = "halte"; setModeButtons(); drawMap(); };
$("modVorm").onclick = () => { mode = "vorm"; setModeButtons(); drawMap(); };
$("modStel").onclick = () => { mode = "stelplaats"; setModeButtons(); drawMap(); };
$("modSleep").onclick = () => { mode = "sleep"; setModeButtons(); $("fout").textContent = "Sleep op de kaart om de hele route te verplaatsen."; setTimeout(() => { if ($("fout").textContent.startsWith("Sleep op de kaart")) $("fout").textContent = ""; }, 3500); };
$("spiegel").onclick = () => { const l = L0(); if (l.heen.length < 2) { alert("Teken eerst de heenroute."); return; } snap(); l.terug = backFromOutbound(l.heen); recalcStops(l.terug); route = "terug"; setRouteButtons(); drawMap(); drawStopTable(); planSave(); };
$("gpx").onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  $("fout").textContent = "";
  const nameStr = (f.name || "").toLowerCase();
  try {
    if (nameStr.endsWith(".kmz")) {
      const kml = await kmzToKml(await f.arrayBuffer());
      importKML(kml);
    } else {
      const labelText = await f.text();
      if (nameStr.endsWith(".kml") || /<kml[\s>]/i.test(labelText) || (/<Placemark[\s>]/i.test(labelText) && !/<gpx[\s>]/i.test(labelText))) importKML(labelText);
      else importGPX(labelText);
    }
  } catch (err) { $("fout").textContent = err.message || "Kon het bestand niet importeren."; }
  $("gpx").value = "";
};
$("herbereken").onclick = () => { snap(); recalcStops(activeStops()); drawStopTable(); };
$("volgweg").onclick = () => followTheRoad();
$("rechte").onclick = () => { snap(); const hs = activeStops(); hs.forEach((h) => { h.vorm = []; h.vast = false; }); recalcStops(hs); drawMap(); drawStopTable(); planSave(); };
$("omkeer").onclick = () => { const hs = activeStops(); if (hs.length < 2) { alert("Teken eerst een route van minstens twee haltes."); return; } snap(); L0()[route] = turnRouteTo(hs); recalcStops(L0()[route]); drawMap(); drawStopTable(); planSave(); };
$("benoem").onclick = nameStopsViaAddress;
$("simPlay").onclick = () => { if (simPlay) stopSim(); else startSim(); };
$("simTijd").addEventListener("input", () => { simT = +$("simTijd").value; if (simPlay) stopSim(); drawSim(); });
$("simSnel").addEventListener("change", () => { simSpeed = +$("simSnel").value; });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && mapView) { const el = $("kaart"); if (el && el.classList.contains("vol")) { el.classList.remove("vol"); setTimeout(() => mapView.invalidateSize(), 60); } } });
$("wisroute").onclick = () => { if (confirm("Deze route wissen?")) { snap(); L0()[route] = []; drawMap(); drawStopTable(); planSave(); } };
$("lijnweg").onclick = () => { if (lines.length <= 1) { alert("Een net heeft minstens één lijn."); return; } if (confirm("Deze lijn verwijderen?")) { snap(); lines.splice(active, 1); active = 0; route = "heen"; setRouteButtons(); drawLineTabs(); showLineForm(); drawMap(); drawStopTable(); planSave(); } };
$("ongedaan").onclick = () => undo();
$("genereer").onclick = showDutySheet;
$("herverdeel").onclick = () => { snap(); blockAssignment = {}; showDutySheet(); };
$("afdruk").onclick = () => { if (showDutySheet()) window.print(); };
$("zoekknop").onclick = searchNow;
$("mijnloc").onclick = myLocation;
$("fitkaart").onclick = fitRoute;
$("zoek").addEventListener("input", planSearch);
$("zoek").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); searchNow(); }
  else if (e.key === "ArrowDown" && searchHits.length) { e.preventDefault(); searchSel = Math.min(searchSel + 1, searchHits.length - 1); showSearchSuggestions(); }
  else if (e.key === "ArrowUp" && searchHits.length) { e.preventDefault(); searchSel = Math.max(searchSel - 1, 0); showSearchSuggestions(); }
  else if (e.key === "Escape") { $("zoeksug").hidden = true; }
});
document.addEventListener("click", (e) => { if (!e.target.closest(".zoekwrap")) $("zoeksug").hidden = true; });
$("csvdag").onclick = exportDayPlanCSV;
$("csvoml").onclick = exportBlocksCSV;
$("bewaar").onclick = save;
if ($("halteborden")) $("halteborden").onclick = () => {
  if (!currentId) { $("fout").textContent = "Bewaar het net eerst, dan kan je de halteborden openen."; return; }
  window.open("/haltebord.html?net=" + encodeURIComponent(currentId), "_blank", "noopener");
};
$("nieuw").onclick = () => { if (confirm("Een nieuw, leeg net beginnen? Niet-bewaarde wijzigingen gaan verloren.")) newNet(); };
document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z")) { const t = e.target; if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return; e.preventDefault(); undo(); } });
function wireAutosave() {
  ["naam", "publiekHaltebord", "ritStart", "ritModus", "mAanmeld", "mAfmeld", "lijn", "van", "tot", "vanT", "totT", "terugAuto", "freq", "keer", "richting", "snelheid"].forEach((id) => {
    const el = $(id); if (!el) return;
    el.addEventListener("focus", () => snap(), { passive: true });
    el.addEventListener("change", () => { readNetForm(); readLineForm(); if (id === "richting" || id === "terugAuto") setBackFields(); planSave(); });
  });
  document.querySelectorAll("#dagen input").forEach((i) => i.addEventListener("change", () => { snap(); planSave(); }));
}
async function startView(id) {
  document.body.setAttribute("data-bekijk", "1");
  readNetForm = function () {}; readLineForm = function () {};
  drawMap = function () {}; drawDepots = function () {}; drawDepotList = function () {};
  drawStopTable = function () {}; drawLineTabs = function () {}; showLineForm = function () {};
  showNetForm = function () {}; setRouteButtons = function () {};
  showDayPlan = function () {}; buildSimulation = function () { return {}; }; simSetReach = function () {}; drawSim = function () {}; planSave = function () {};
  $("aanmeld").hidden = true; $("paneel").hidden = false;
  document.querySelectorAll("#paneel > .panel").forEach((p) => { if (p.id !== "dienstblad-paneel") p.hidden = true; });
  const dbp = $("dienstblad-paneel");
  dbp.querySelectorAll("button, .rij, h2, p.muted").forEach((e) => { e.style.display = "none"; });
  let net0;
  try { const d = await net({ actie: "publiek-laad", id }); net0 = d.net; }
  catch (e) { $("dienstblad").innerHTML = `<p class="fout">${esc(e.message)}</p>`; return; }
  const head = document.createElement("div");
  head.innerHTML = `<h2 style="margin:0 0 6px">${esc(net0.naam || "Eigen net")} - geplande omlopen</h2>` +
    `<div class="rij" style="margin:0 0 10px"><div><label for="loopzoek">Zoek loopnummer</label><input id="loopzoek" placeholder="bv. 3" style="width:150px"></div></div>`;
  dbp.insertBefore(head, $("netstat"));
  fillForm(net0, true);
  showDutySheet();
  $("dienstblad").querySelectorAll("input").forEach((i) => { i.readOnly = true; i.tabIndex = -1; });
  $("loopzoek").oninput = () => {
    const q = ($("loopzoek").value || "").trim().toLowerCase();
    $("dienstblad").querySelectorAll(".db-vel").forEach((v) => {
      const el = v.querySelector(".db-loop-nr"); const no = (el ? el.textContent : "").toLowerCase();
      v.style.display = (!q || no.includes(q)) ? "" : "none";
    });
  };
}
(async () => {
  const viewId = new URLSearchParams(location.search).get("bekijk");
  if (viewId) { await startView(viewId); return; }
  try { await net({ actie: "lijst" }); startupPanel(); } catch { }
})();
