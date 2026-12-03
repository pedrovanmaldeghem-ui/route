const OWN_MODE = window.BOORD_MODUS === "eigen";
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let INDEX = null, SERVICES = null, LINES = null, LINE_FILES = null, BLOCK_INDEX = null;
const DEPOT_CACHE = {}, LINE_FILE = {};
async function fetchData(p) { const r = await fetch(p, { cache: "default" }); if (!r.ok) throw new Error(p + " " + r.status); return r.json(); }
async function loadBase() {
  if (INDEX) return;
  [INDEX, SERVICES, LINES, LINE_FILES] = await Promise.all([
    fetchData("/gtfs/gepland/index.json"), fetchData("/gtfs/gepland/diensten.json"),
    fetchData("/gtfs/lijnen.json"), fetchData("/gtfs/lijn-bestanden.json"),
  ]);
}
async function depotData(abbr) {
  if (!DEPOT_CACHE[abbr]) DEPOT_CACHE[abbr] = (async () => {
    const m = await fetchData(`/gtfs/gepland/${abbr}.json`);
    if (!m || m.omlopen || !m.parts) return m;
    const blocks = {};
    const parts = await Promise.all(Array.from({ length: m.parts }, (_, k) =>
      fetchData(`/gtfs/gepland/${abbr}.p${k}.json`).catch(() => null)));
    for (const d of parts) if (d && d.omlopen) Object.assign(blocks, d.omlopen);
    return { afk: m.afk, naam: m.naam, omlopen: blocks };
  })();
  return DEPOT_CACHE[abbr];
}
async function lineFile(idx) {
  if (LINE_FILE[idx] === undefined) { try { LINE_FILE[idx] = await fetchData(`/gtfs/l/${idx}.json`); } catch { LINE_FILE[idx] = null; } }
  return LINE_FILE[idx];
}
const lineNo = d0 => (LINES && LINES[d0] && LINES[d0][0]) || d0;
const lineColor = d0 => (LINES && LINES[d0] && LINES[d0][1]) ? "#" + LINES[d0][1] : "#444";
const lineText = d0 => (LINES && LINES[d0] && LINES[d0][2]) ? "#" + LINES[d0][2] : "#fff";
const ROUTE_COLOR = "#7e22ce";
const routeColor = () => (typeof dark !== "undefined" && dark) ? "#facc15" : ROUTE_COLOR;
let _stopMk = [];
function colorRoute() {
  const k = routeColor();
  if (layer) layer.setStyle({ color: k });
  _stopMk.forEach((m) => m.setStyle({ color: k }));
}

const _toMin = t => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || "")); return m ? (+m[1]) * 60 + (+m[2]) : null; };
const _fmtMin = m => { m = ((Math.round(m) % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); };
const _norm = s => String(s || "").replace(/\s*perron.*$/i, "").trim().toLowerCase();
function meter(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const p1 = a[0] * rad, p2 = b[0] * rad, dp = (b[0] - a[0]) * rad, dl = (b[1] - a[1]) * rad;
  const x = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
function projSeg(p, a, b) {
  const latm = 111320, lonm = 111320 * Math.cos(p[0] * Math.PI / 180);
  const ax = a[1] * lonm, ay = a[0] * latm, bx = b[1] * lonm, by = b[0] * latm, px = p[1] * lonm, py = p[0] * latm;
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0; t = Math.max(0, Math.min(1, t));
  const cx = ax + dx * t, cy = ay + dy * t;
  return { t, d: Math.hypot(px - cx, py - cy) };
}

function searchVariant(files, from, to, depTime) {
  let best = null, bestScore = 0;
  for (const lf of files) {
    if (!lf || !lf.directions) continue;
    for (const d of lf.directions) for (const v of (d.variants || [])) {
      const stops = v.stops || []; if (!stops.length) continue;
      const hasDep = (v.deps || []).some(x => x[0] === depTime);
      const s0 = _norm(stops[0][0]), sN = _norm(stops[stops.length - 1][0]);
      const hasFrom = stops.some(s => _norm(s[0]) === _norm(from));
      const hasTo = stops.some(s => _norm(s[0]) === _norm(to)) || _norm(v.head) === _norm(to);
      let sc = 0;
      if (hasDep) sc += 4;
      if (s0 === _norm(from)) sc += 2; else if (hasFrom) sc += 1;
      if (sN === _norm(to) || _norm(v.head) === _norm(to)) sc += 2; else if (hasTo) sc += 1;
      if (sc > bestScore) { bestScore = sc; best = { lf, v }; }
    }
  }
  return bestScore >= 3 ? best : null;
}
function linkVariant(files, from, to, depTime, day) {
  const idx = SERVICES && SERVICES.dagen && SERVICES.dagen[day];
  if (!idx || !SERVICES.svc) return null;
  const activeIds = new Set(idx.map(i => SERVICES.svc[i]));
  let best = null;
  for (const lf of files) {
    if (!lf || !lf.directions) continue;
    for (const d of lf.directions) for (const v of (d.variants || [])) {
      const stops = v.stops || []; if (!stops.length) continue;
      if (_norm(stops[0][0]) !== _norm(from)) continue;
      for (const dp of (v.deps || [])) {
        if (dp[0] !== depTime) continue;
        if (!activeIds.has((v.svcs || [])[dp[1]])) continue;
        const prof = (v.profs && dp[2] != null) ? v.profs[dp[2]] : null;
        const toOk = _norm(stops[stops.length - 1][0]) === _norm(to) || _norm(v.head) === _norm(to);
        if (toOk) return { lf, v, prof };
        if (!best) best = { lf, v, prof };
      }
    }
  }
  return best;
}
const _place = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/\s*perron\s*\d+\s*/gi, " ").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
function samePlace(a, b) {
  const x = _place(a), y = _place(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const short = x.length <= y.length ? x : y, lang = x.length <= y.length ? y : x;
  return lang.startsWith(short + " ");
}
function toCorrection(row) {
  const to = row[3], arrival = row[5];
  if (!arrival || !to || !BLOCK_ID) return to;
  const cand = BLOCK_ID.ritten.filter(o => o !== row && o[4] === arrival && o[2] && !samePlace(o[2], to) && (o[6] || []).some(s => (row[6] || []).includes(s)));
  return cand.length === 1 ? cand[0][2] : to;
}
function emptyTripBetween(previous, next) {
  if (BLOCK_ID && BLOCK_ID.vrij) return null;
  if (!previous || !next || !previous[3] || !next[2]) return null;
  if (samePlace(previous[3], next[2])) return null;
  if (turnPointNearby(previous, next)) return null;
  return { van: previous[3], naar: next[2], vert: previous[5], aank: next[4] };
}
const CONNECT_M = 300;
function turnPointNearby(previous, next) {
  const rp = BLOCK_ID && BLOCK_ID.routes && BLOCK_ID.routes[previous[8] || ""];
  const rv = BLOCK_ID && BLOCK_ID.routes && BLOCK_ID.routes[next[8] || ""];
  const ha = rp && Array.isArray(rp.haltes) && rp.haltes[rp.haltes.length - 1];
  const hb = rv && Array.isArray(rv.haltes) && rv.haltes[0];
  if (!ha || !hb || ha[1] == null || hb[1] == null) return false;
  return meter([ha[1], ha[2]], [hb[1], hb[2]]) <= CONNECT_M;
}
async function buildEmptyTrip(desc) {
  let A = null, B = null, aPts = null, bPts = null;
  if (desc.volgende != null) { const rv = await buildTrip(BLOCK_ID.ritten[desc.volgende]); if (rv && rv.halten.length) { B = rv.halten[0]; bPts = rv.pts; } }
  if (desc.vorige != null) { const rp = await buildTrip(BLOCK_ID.ritten[desc.vorige]); if (rp && rp.halten.length) { A = rp.halten[rp.halten.length - 1]; aPts = rp.pts; } }
  const prevRow = desc.vorige != null ? BLOCK_ID.ritten[desc.vorige] : null;
  const followRow = desc.volgende != null ? BLOCK_ID.ritten[desc.volgende] : null;
  const startM = prevRow ? _toMin(prevRow[5]) : (followRow ? _toMin(followRow[4]) - 5 : null);
  const endM = followRow ? _toMin(followRow[4]) : (prevRow ? _toMin(prevRow[5]) + 5 : null);
  let busStops, pts, fromName, toName;
  if (A && B) {
    fromName = A.naam; toName = B.naam;
    pts = [[A.lat, A.lon], [B.lat, B.lon]];
    busStops = [{ naam: A.naam, lat: A.lat, lon: A.lon, min: startM, tijd: _fmtMin(startM) },
              { naam: B.naam, lat: B.lat, lon: B.lon, min: endM, tijd: _fmtMin(endM) }];
  } else if (B) {
    return { rit: "leeg", d0: "", van: "Stelplaats", naar: B.naam, vert: _fmtMin(startM), aankomst: _fmtMin(endM),
             enkelDoel: true, doel: [B.lat, B.lon], pts: [], geo: null,
             halten: [{ naam: B.naam, lat: B.lat, lon: B.lon, min: endM, tijd: _fmtMin(endM) }] };
  } else if (A) {
    return { rit: "leeg", d0: "", van: A.naam, naar: "Stelplaats", vert: _fmtMin(startM), aankomst: _fmtMin(endM),
             enkelDoel: true, doel: [A.lat, A.lon], pts: [], geo: null,
             halten: [{ naam: A.naam, lat: A.lat, lon: A.lon, min: startM, tijd: _fmtMin(startM) }] };
  } else return null;
  return { rit: "leeg", d0: "", van: fromName, naar: toName, vert: _fmtMin(startM), aankomst: _fmtMin(endM), halten: busStops, pts, geo: buildGeo(busStops, pts) };
}
async function startEmptyTrip(desc) {
  if (!desc) return false;
  toast("Lege rit laden…", 1500);
  const trip = await buildEmptyTrip(desc);
  if (!trip || !trip.pts || trip.pts.length < 2) { toast("Geen routegegevens voor deze lege rit."); return false; }
  TRIP = trip;
  _rwHide();
  TRIP_I = (desc.volgende != null) ? desc.volgende : desc.vorige;
  _emptyMode = true; _emptyFollow = (desc.volgende != null) ? desc.volgende : null; _emptyBusy = false; _onlyRef = null;
  _blockReady = false; _endBusy = false;
  startDrive();
  return true;
}
function buildTripOwn(row) {
  const [trip, d0, from, to, depTime, arrival] = row;
  const route = (BLOCK_ID && BLOCK_ID.routes && BLOCK_ID.routes[row[8] || ""]) || null;
  if (!route || !Array.isArray(route.haltes) || !route.haltes.length) return null;
  const hs = route.haltes;
  const dm = _toMin(depTime); let t = (dm != null ? dm : 0);
  const busStops = hs.map((h, i) => {
    const tm = (i === 0 && dm != null) ? dm : t;
    const o = { tijd: BLOCK_ID.vrij ? "" : _fmtMin(tm), naam: h[0], lat: h[1], lon: h[2], min: tm };
    t = tm + (h[3] || 0);
    return o;
  });
  const am = _toMin(arrival);
  if (am != null && busStops.length) { const L = busStops[busStops.length - 1]; L.tijd = BLOCK_ID.vrij ? "" : arrival; L.min = am; }
  const pts = (route.pts || []).filter(p => Array.isArray(p) && p[0] != null).map(p => [p[0], p[1]]);
  const geo = buildGeo(busStops, pts);
  return { rit: trip, d0, van: from, naar: to, vert: depTime, aankomst: arrival, halten: busStops, pts, geo };
}
async function buildTrip(row) {
  if (BLOCK_ID && BLOCK_ID.eigen) return buildTripOwn(row);
  const [trip, d0, from, , depTime, arrival] = row;
  const to = toCorrection(row);
  const idxs = (LINE_FILES[d0] || []);
  if (!idxs.length) return null;
  const files = await Promise.all(idxs.map(lineFile));
  const m = linkVariant(files, from, to, depTime, BLOCK_ID ? BLOCK_ID.dag : "") || searchVariant(files, from, to, depTime);
  if (!m) return null;
  const stops = m.v.stops;
  let vi = stops.findIndex(s => _norm(s[0]) === _norm(from)); if (vi < 0) vi = 0;
  let ni = -1; for (let i = stops.length - 1; i >= vi; i--) if (_norm(stops[i][0]) === _norm(to)) { ni = i; break; } if (ni < 0) ni = stops.length - 1;
  const seg = stops.slice(vi, ni + 1);
  const prof = m.prof, dm = _toMin(depTime);
  const profBase = (prof && prof[vi] != null) ? prof[vi] : null;
  const base = _toMin(stops[vi][3]), off = (base != null && dm != null) ? dm - base : 0;
  const timeFor = (s, i) => {
    const abs = vi + i;
    if (prof && dm != null && prof[abs] != null && profBase != null) return _fmtMin(dm + prof[abs] - profBase);
    if (i === 0 && depTime) return depTime;
    if (i === seg.length - 1 && arrival) return arrival;
    const mm = _toMin(s[3]); return mm != null ? _fmtMin(mm + off) : String(s[3] || "").slice(0, 5);
  };
  const busStops = seg.map((s, i) => { const t = timeFor(s, i); return { tijd: t, naam: s[0], lat: s[1], lon: s[2], min: _toMin(t), id: s[4] != null ? String(s[4]) : null }; });
  const opRoad = Array.isArray(m.v.pm) && m.v.pm.length > 1;
  const pts = ((opRoad ? m.v.pm : m.v.pts) || []).filter(p => p && p[0] != null).map(p => [p[0], p[1]]);
  const geo = buildGeo(busStops, pts);
  const names = opRoad && Array.isArray(m.v.pn) ? m.v.pn.filter(x => geo.cum[x[0]] != null).map(x => [geo.cum[x[0]], x[1]]) : null;
  return { rit: trip, d0, van: from, naar: to, vert: depTime, aankomst: arrival, halten: busStops, pts, geo, namen: names, opWeg: opRoad, limieten: m.v.lim || null };
}
function buildGeo(busStops, pts) {
  if (pts.length < 2) {
    const hp = busStops.map(h => [h.lat, h.lon]).filter(p => p[0] != null);
    const cum = [0]; for (let i = 1; i < hp.length; i++) cum.push(cum[i - 1] + meter(hp[i - 1], hp[i]));
    return { pts: hp, cum, halteS: cum.slice(), totaal: cum[cum.length - 1] || 1 };
  }
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + meter(pts[i - 1], pts[i]));
  const total = cum[cum.length - 1] || 1;
  const stopS = busStops.map(h => {
    if (h.lat == null) return null;
    let bestD = Infinity, bestS = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const pr = projSeg([h.lat, h.lon], pts[i], pts[i + 1]);
      if (pr.d < bestD) { bestD = pr.d; bestS = cum[i] + pr.t * (cum[i + 1] - cum[i]); }
    }
    return bestS;
  });
  for (let i = 1; i < stopS.length; i++) if (stopS[i] == null || stopS[i] < stopS[i - 1]) stopS[i] = Math.max(stopS[i - 1], stopS[i] ?? stopS[i - 1]);
  return { pts, cum, halteS: stopS, totaal: total };
}
function course(a, b) {
  const dLat = b[0] - a[0], dLon = (b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180);
  return Math.atan2(dLon, dLat) * 180 / Math.PI;
}
function snap(pos, geo) {
  const pts = geo.pts; let bestD = Infinity, bestS = 0, bi = 0, bt = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const pr = projSeg(pos, pts[i], pts[i + 1]);
    if (pr.d < bestD) { bestD = pr.d; bi = i; bt = pr.t; bestS = geo.cum[i] + pr.t * (geo.cum[i + 1] - geo.cum[i]); }
  }
  const a = pts[bi], b = pts[bi + 1] || pts[bi];
  const lat = a[0] + (b[0] - a[0]) * bt, lon = a[1] + (b[1] - a[1]) * bt;
  const angle = course(a, b);
  return { s: bestS, lat, lon, hoek: angle, afstand: bestD };
}
function schemaOp(s, busStops, stopS) {
  const n = busStops.length;
  if (s <= stopS[0]) return busStops[0].min;
  for (let i = 0; i < n - 1; i++) {
    if (s <= stopS[i + 1]) {
      const span = stopS[i + 1] - stopS[i] || 1;
      const f = (s - stopS[i]) / span;
      return busStops[i].min + (busStops[i + 1].min - busStops[i].min) * f;
    }
  }
  return busStops[n - 1].min;
}
function posOpTime(targetMin, busStops, stopS) {
  const n = busStops.length;
  if (targetMin <= busStops[0].min) return stopS[0];
  for (let i = 0; i < n - 1; i++) {
    if (targetMin <= busStops[i + 1].min) {
      const dt = busStops[i + 1].min - busStops[i].min || 1;
      const f = (targetMin - busStops[i].min) / dt;
      return stopS[i] + (stopS[i + 1] - stopS[i]) * f;
    }
  }
  return stopS[n - 1];
}

let BLOCK_ID = null;
let TRIP_I = -1;
let TRIP = null;
let _tripStat = null;
let watchId = null, simOn = false, simLead = 0, simTimer = null;
let lastSnap = null;
let _gpsDenied = false;
let lastPos = null;
let _moveAngle = null;
let _devMin = 0;
let _speed = null;
let _prevKmh = null;
let _prevT = 0;
let followMode = true;
let _followNow = null, _followTarget = null, _followAnim = null;
const LOOK_AHEAD = 45;
let navOn = false;
window.__b = { get RIT() { return TRIP; }, get snap() { return lastSnap; }, get simLead() { return simLead; }, get OMLOOP() { return BLOCK_ID; } };

function nowT() { const d = new Date(); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; }
const NIGHT_HOURS = 6;
function yesterdayYmd() { const d = new Date(); d.setDate(d.getDate() - 1); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; }
function nowTrip() { const n = nowT(); return (BLOCK_ID && BLOCK_ID.dag && BLOCK_ID.dag < todayYmd() && n < NIGHT_HOURS * 60) ? n + 1440 : n; }
function clockStr() { const d = new Date(); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); }
function clockHHMMSS(secLeft) {
  secLeft = Math.max(0, Math.round(secLeft));
  const h = Math.floor(secLeft / 3600), m = Math.floor((secLeft % 3600) / 60), s = secLeft % 60;
  return (h ? String(h).padStart(2, "0") + ":" : "") + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
}

let _wakeLock = null, _wakeDesired = false;
async function screenAwake() {
  if (!_wakeDesired || !("wakeLock" in navigator) || document.visibilityState !== "visible" || _wakeLock) return;
  try { _wakeLock = await navigator.wakeLock.request("screen"); _wakeLock.addEventListener("release", () => { _wakeLock = null; }); } catch { _wakeLock = null; }
}
function releaseScreen() { _wakeDesired = false; try { _wakeLock && _wakeLock.release(); } catch {} _wakeLock = null; }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") screenAwake(); });
let _headClass = "groen";
function setStatusColor() {
  const dk = typeof dark !== "undefined" && dark;
  const rowEl = $("rij").classList.contains("aan");
  const tc = !rowEl ? (dk ? "#0e1116" : "#ffffff")
    : ({ groen: "#2e7d32", oranje: "#e8820c", blauw: "#1565c0", wit: dk ? "#1b2027" : "#ffffff" }[_headClass] || "#2e7d32");
  const mt = document.querySelector('meta[name="theme-color"]'); if (mt) mt.content = tc;
  document.documentElement.style.backgroundColor = tc;
}
function show(id) {
  for (const s of ["setup", "pauze", "overzicht", "rij"]) $(s).classList.toggle("aan", s === id);
  setStatusColor();
  if (id === "setup") releaseScreen(); else { _wakeDesired = true; screenAwake(); }
}

const WD = ["zondag", "maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag"];
function todayYmd() { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; }
function fillDays() {
  const days = Object.keys(SERVICES.dagen || {}).sort();
  const tdy = todayYmd(), opts = [];
  if (nowT() < NIGHT_HOURS * 60) {
    const gy = yesterdayYmd();
    const g = new Date(+gy.slice(0, 4), +gy.slice(4, 6) - 1, +gy.slice(6, 8));
    if (days.includes(gy)) opts.push(`<option value="${gy}">Gisteren · ${WD[g.getDay()]} ${gy.slice(6, 8)}/${gy.slice(4, 6)}</option>`);
  }
  const tag = ymd => ymd === tdy ? "Vandaag · " : ymd === isoPlus(1) ? "Morgen · " : ymd === isoPlus(2) ? "Overmorgen · " : "";
  for (const ymd of days) {
    if (ymd < tdy) continue;
    const d = new Date(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8));
    opts.push(`<option value="${ymd}">${tag(ymd)}${WD[d.getDay()]} ${ymd.slice(6, 8)}/${ymd.slice(4, 6)}/${ymd.slice(0, 4)}</option>`);
  }
  $("omldag").innerHTML = opts.join("") || `<option value="">(geen dienstregeling)</option>`;
  if (days.includes(tdy)) $("omldag").value = tdy;
}
function dayLabel(ymd) {
  if (!ymd || ymd.length < 8) return "";
  const d = new Date(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8));
  const tag = ymd === todayYmd() ? "Vandaag · " : (ymd === yesterdayYmd() ? "Gisteren · " : (ymd === isoPlus(1) ? "Morgen · " : (ymd === isoPlus(2) ? "Overmorgen · " : "")));
  return `${tag}${WD[d.getDay()]} ${ymd.slice(6, 8)}/${ymd.slice(4, 6)}/${ymd.slice(0, 4)}`;
}
function isoPlus(n) { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; }
let LOADED_FEED = null;
let SERVER_FEED = null;
try { LOADED_FEED = localStorage.getItem("bp_feed") || null; } catch {}
function parseFeed(v) { const m = /^(\d{8})_(\d{8})/.exec(v || ""); return m ? { start: m[1], eind: m[2] } : null; }
async function serverFeed() {
  try { return ((await fetch("/gtfs/feed_version.txt?v=" + Date.now(), { cache: "reload" }).then(r => r.text())) || "").trim() || null; }
  catch { return null; }
}
function rememberFeed(v) { if (!v) return; LOADED_FEED = v; try { localStorage.setItem("bp_feed", v); } catch {} }
function showVersion() {
  const el = $("dataversie"); if (!el) return;
  const fv = parseFeed(LOADED_FEED || SERVER_FEED);
  const dm = y => `${y.slice(6, 8)}/${y.slice(4, 6)}/${y.slice(0, 4)}`;
  const today = todayYmd();
  if (SERVER_FEED === null && !LOADED_FEED) { el.innerHTML = `<span class="fout">Niet nagekeken - geen verbinding</span>`; return; }
  if (SERVER_FEED && LOADED_FEED && SERVER_FEED !== LOADED_FEED) { el.innerHTML = `<span class="fout">⚠ Nieuwe dienstregeling - tik Vernieuwen</span>`; return; }
  if (fv && today > fv.eind) { el.innerHTML = `<span class="fout">⚠ Dienstregeling verlopen op ${dm(fv.eind)} - vernieuw</span>`; return; }
  if (SERVER_FEED === null) { el.innerHTML = `Dienstregeling <span class="hint">(kon niet nakijken)</span>`; return; }
  el.innerHTML = `<span class="goed">✓ Nieuwste dienstregeling</span>`;
}
async function refreshData(quiet) {
  const bust = "?v=" + Date.now();
  try {
    const [i, di, li, lb, fv] = await Promise.all([
      fetch("/gtfs/gepland/index.json" + bust, { cache: "reload" }).then(r => r.json()),
      fetch("/gtfs/gepland/diensten.json" + bust, { cache: "reload" }).then(r => r.json()),
      fetch("/gtfs/lijnen.json" + bust, { cache: "reload" }).then(r => r.json()),
      fetch("/gtfs/lijn-bestanden.json" + bust, { cache: "reload" }).then(r => r.json()),
      fetch("/gtfs/feed_version.txt" + bust, { cache: "reload" }).then(r => r.text()).catch(() => null),
    ]);
    INDEX = i; SERVICES = di; LINES = li; LINE_FILES = lb;
    for (const k in DEPOT_CACHE) delete DEPOT_CACHE[k];
    for (const k in LINE_FILE) delete LINE_FILE[k];
    BLOCK_INDEX = null;
    if (fv && fv.trim()) { SERVER_FEED = fv.trim(); rememberFeed(fv.trim()); }
    fillDays(); showVersion();
    if (!quiet) toast("Dienstregeling vernieuwd");
    return true;
  } catch { if (!quiet) toast("Vernieuwen mislukt - geen verbinding?"); return false; }
}
function activeSvc() { return new Set((SERVICES.dagen || {})[$("omldag").value] || []); }
function tripsFrom(data, key) {
  const svc = activeSvc();
  return (data.omlopen[key] || []).filter(r => (r[6] || []).some(s => svc.has(s))).sort((a, b) => (a[4] || "").localeCompare(b[4] || ""));
}
async function blockRunDays(source) {
  const days = SERVICES.dagen || {};
  const today = todayYmd();
  const dayList = Object.keys(days).sort().filter(d => d >= today);
  const out = new Set();
  for (const [abbr, key] of source) {
    let data; try { data = await depotData(abbr); } catch { continue; }
    const arr = (data.omlopen || {})[key]; if (!arr || !arr.length) continue;
    const svcs = new Set(); for (const r of arr) for (const s of (r[6] || [])) svcs.add(s);
    for (const d of dayList) { const set = days[d]; if (set && set.some(s => svcs.has(s))) out.add(d); }
  }
  return [...out].sort();
}

async function searchOpNumber() {
  const raw = $("omlnr").value.trim().replace(/\s/g, "");
  $("zoekfout").textContent = "";
  if (!raw) { $("zoekfout").textContent = "Geef een omloopnummer of stelplaatscode in."; return; }
  if (!BLOCK_INDEX) { try { BLOCK_INDEX = await fetchData("/gtfs/gepland/omloop-index.json"); } catch { BLOCK_INDEX = {}; } }
  const byTrip = BLOCK_INDEX.byRit || {}, byNo = BLOCK_INDEX.byNr || {};
  let source = [];
  const mKey = /^(\d+)-(\d+)$/.exec(raw);
  if (mKey) {
    const depotNo = mKey[1], block = mKey[2].padStart(4, "0"), key = `${depotNo}-${block}`;
    for (const pair of (byNo[block] || [])) if (pair[1] === key) source.push(pair);
    if (!source.length) for (const arr of Object.values(byNo)) for (const pair of arr) if (pair[1] === key) source.push(pair);
  } else {
    source = byTrip[raw] || [];
    if (!source.length) source = byNo[raw] || [];
    if (!source.length && /^[1-5]\d{3,}$/.test(raw)) source = byNo[raw.slice(1)] || [];
  }
  let hits = [];
  for (const [abbr, key] of source) {
    let data; try { data = await depotData(abbr); } catch { continue; }
    const trip = tripsFrom(data, key);
    if (trip.length) hits.push({ afk: abbr, key, rit: trip });
  }
  if (!hits.length) {
    const runDays = await blockRunDays(source);
    if (runDays.length) {
      const left = runDays.slice(0, 8).map(d => `<a href="#" data-dag="${d}" class="rijdaglink" style="color:var(--blauw);font-weight:700;text-decoration:underline">${esc(dayLabel(d))}</a>`).join(", ");
      $("zoekfout").innerHTML = `Omloop ${esc(raw)} rijdt niet op de gekozen dag. Wel op: ${left}${runDays.length > 8 ? ", …" : ""}. Tik een dag om die te bekijken.`;
      for (const a of $("zoekfout").querySelectorAll(".rijdaglink")) a.onclick = (e) => { e.preventDefault(); $("omldag").value = a.dataset.dag; searchOpNumber(); };
    } else {
      $("zoekfout").textContent = source.length ? `Omloop ${raw} rijdt niet in de gekende dienstregeling.` : `Geen omloop ${raw} gevonden.`;
    }
    return;
  }
  if (_autoAbbr) { const m = hits.find(t => t.afk === _autoAbbr); _autoAbbr = null; if (m) { startBlock(m); return; } }
  if (hits.length === 1) { startBlock(hits[0]); return; }
  const depotName = abbr => (INDEX.find(e => e.afk === abbr) || {}).naam || abbr;
  $("menuTitel").textContent = `Omloop ${raw} - kies je stelplaats`;
  $("menuLijst").innerHTML = hits.map((t, i) =>
    `<button class="knop" data-tref="${i}"><b>${esc(depotName(t.afk))}</b><br><small class="rn">${esc(t.rit.length)} ritten · lijn ${esc([...new Set(t.rit.map(r => lineNo(r[1])))].join(", "))} · vanaf ${esc(t.rit[0][4])}</small></button>`
  ).join("");
  _hits = hits; menuOpen("tref");
}
let _hits = null;
let _autoAbbr = null;

function reportUse(code, abbr) {
  try {
    const flag = "bp-gebruik-" + code;
    if (sessionStorage.getItem(flag)) return;
    sessionStorage.setItem(flag, "1");
  } catch {}
  try {
    fetch("/api/omloopgebruik", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, afk: abbr }) }).catch(() => {});
  } catch {}
}
function startBlock(t) {
  menuClose();
  BLOCK_ID = { afk: t.afk, key: t.key, ritten: t.rit, dag: $("omldag").value };
  reportUse(t.key, t.afk);
  let first = true; try { first = sessionStorage.getItem("bp-intro") !== "1"; } catch {}
  if (first) showIntro();
  showOverview();
}
function ownBusRead(id) { try { return JSON.parse(localStorage.getItem("eigenbus/" + id) || "{}") || {}; } catch { return {}; } }
function ownBusSave(id, busNo, type) { try { localStorage.setItem("eigenbus/" + id, JSON.stringify({ busnr: busNo || "", type: type || "" })); } catch {} }
async function startOwnBlock(id, blockKey, day) {
  try {
    const r = await (await fetch("/api/net", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actie: "publiek-laad", id }) })).json();
    if (!r.net || !r.net.projectie || !r.net.projectie.omlopen) { $("zoekfout").textContent = r.fout || "Eigen net niet gevonden of geen toegang."; return; }
    const proj = r.net.projectie;
    const d = (day && /^\d{8}$/.test(day)) ? day : todayYmd();
    const wd = new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)).getDay() || 7;
    const trips = (proj.omlopen[blockKey] || [])
      .filter(r => Array.isArray(r[6]) && r[6].includes(wd))
      .map(r => [String(r[0] || ""), String(r[1] || ""), String(r[2] || ""), String(r[3] || ""), String(r[4] || ""), String(r[5] || ""), r[6], (typeof r[7] === "number" ? r[7] : (+r[7] || 0)), String(r[8] || "")])
      .sort((a, b) => String(a[4]).localeCompare(String(b[4])));
    if (!trips.length) { $("zoekfout").textContent = "Geen ritten voor deze omloop op de gekozen dag."; return; }
    const bi = ownBusRead(id);
    BLOCK_ID = { afk: "eigen:" + id, key: blockKey, ritten: trips, dag: d, eigen: true, naam: r.net.naam || "Eigen net", routes: (proj.routes && typeof proj.routes === "object") ? proj.routes : {}, busnr: bi.busnr || "", busType: bi.type || "" };
    { let first = true; try { first = sessionStorage.getItem("bp-intro") !== "1"; } catch {} if (first) showIntro(); }
    showOverview();
  } catch { $("zoekfout").textContent = "Kon het eigen net niet laden."; }
}
let _ovwBest = 0;
let _emptyTrips = [];
let _emptyMode = false;
let _emptyFollow = null;
let _emptyBusy = false;
let _onlyRef = null;
function showOverview() {
  stopGps(); clearInterval(window._rt); clearInterval(window._pt);
  _ovwBest = BLOCK_ID.vrij ? 0 : pickCurrentTrip();
  const abbr = BLOCK_ID.afk, depotNo = BLOCK_ID.key.split("-")[0] || "", block = BLOCK_ID.key.split("-")[1] || BLOCK_ID.key;
  const nameStr = BLOCK_ID.eigen ? (BLOCK_ID.naam || "Eigen net") : ((INDEX.find(e => e.afk === abbr) || {}).naam || abbr);
  $("ovzkop").innerHTML = BLOCK_ID.vrij
    ? `<div class="ovz-sp">${esc(BLOCK_ID.naam || "Route")} · ${BLOCK_ID.pendel ? "pendel" : "zonder dienstregeling"}</div>`
    : `<div class="ovz-dag">${esc(dayLabel(BLOCK_ID.dag))}</div>` +
    (BLOCK_ID.eigen
      ? `<div class="ovz-sp">${esc(nameStr)} · omloop ${esc(block)}</div>`
      : `<div class="ovz-sp">${esc(nameStr)} <span>(${esc(abbr)} ${esc(depotNo)})</span> · omloop ${esc(block)}</div>`) +
    (BLOCK_ID.eigen
      ? `<div class="ovz-bus"><label>Bus <input id="busnrIn" inputmode="numeric" placeholder="bv. 5059" value="${esc(BLOCK_ID.busnr || "")}"></label><label>Type <input id="busTypeIn" placeholder="bv. Jonckheere Transcity (optioneel)" value="${esc(BLOCK_ID.busType || "")}"></label></div>`
      : "");
  if (BLOCK_ID.eigen && !BLOCK_ID.vrij) {
    const id = BLOCK_ID.afk.slice(6), bn = $("busnrIn"), bt = $("busTypeIn");
    const save = () => { BLOCK_ID.busnr = (bn && bn.value.trim()) || ""; BLOCK_ID.busType = (bt && bt.value.trim()) || ""; ownBusSave(id, BLOCK_ID.busnr, BLOCK_ID.busType); };
    if (bn) bn.oninput = save;
    if (bt) bt.oninput = save;
  }
  const kept = BLOCK_ID.ritten.map((r, i) => ({ r, i }));
  _emptyTrips = [];
  let h = "";
  kept.forEach(({ r, i }, k) => {
    if (k === 0 && i === 0 && !BLOCK_ID.vrij) {
      const li = _emptyTrips.push({ soort: "start", volgende: i }) - 1;
      h += `<button class="knop ovz-rit leegrit" data-leeg="${li}"><span class="rn">${r[4] ? "–" + esc(r[4]) : ""}</span><span class="rl">ledig</span><span class="rp">stelplaats → ${esc(r[2])}</span></button>`;
    }
    const empty = emptyTripBetween(k > 0 ? kept[k - 1].r : null, r);
    if (empty) {
      const li = _emptyTrips.push({ soort: "tussen", vorige: kept[k - 1].i, volgende: i }) - 1;
      h += `<button class="knop ovz-rit leegrit" data-leeg="${li}"><span class="rn">${(empty.vert && empty.aank) ? esc(empty.vert) + "–" + esc(empty.aank) : ""}</span><span class="rl">ledig</span><span class="rp">${esc(empty.van)} → ${esc(empty.naar)}</span></button>`;
    }
    h += `<button class="knop ovz-rit${i === _ovwBest ? " best" : ""}" data-riti="${i}">` +
      `<span class="rn">${BLOCK_ID.vrij ? (r[8] === "terug" ? "Terugrit" : r[8] === "heen" ? "Heenrit" : "Route") : esc(r[4]) + "–" + esc(r[5])}</span><span class="rl">${esc(r[1])}</span>` +
      `<span class="rp">${esc(r[2])} → ${esc(r[3])}${r[7] ? " · " + esc(r[7].toFixed(1).replace(".", ",")) + " km" : ""}</span></button>`;
    if (k === kept.length - 1 && i === BLOCK_ID.ritten.length - 1 && !BLOCK_ID.vrij) {
      const li = _emptyTrips.push({ soort: "eind", vorige: i }) - 1;
      h += `<button class="knop ovz-rit leegrit" data-leeg="${li}"><span class="rn">${r[5] ? esc(r[5]) + "–" : ""}</span><span class="rl">ledig</span><span class="rp">${esc(r[3])} → stelplaats</span></button>`;
    }
  });
  $("ovzlijst").innerHTML = h || `<p class="hint">Geen ritten meer vandaag voor deze omloop.</p>`;
  if (BLOCK_ID.pendel) $("ovzlijst").insertAdjacentHTML("beforeend", `<p class="hint">Pendel: kies met welke rit je begint. Daarna wisselen heen- en terugrit vanzelf af, zonder einde.</p>`);
  else if (BLOCK_ID.vrij) $("ovzlijst").insertAdjacentHTML("beforeend", `<p class="hint">Route zonder dienstregeling.</p>`);
  else if (BLOCK_ID.eigen) $("ovzlijst").insertAdjacentHTML("beforeend", `<p class="hint">Eigen net. Tik op een rit voor de haltes, uren en de route op de kaart (met live gps-volgen).</p>`);
  show("overzicht");
  setTimeout(() => { const b = $("ovzlijst").querySelector(".best"); if (b) b.scrollIntoView({ block: "center" }); }, 30);
}
function pickCurrentTrip() {
  const rt = BLOCK_ID.ritten;
  if (BLOCK_ID.dag > todayYmd()) return 0;
  const n = nowTrip();
  for (let i = 0; i < rt.length; i++) {
    const v = _toMin(rt[i][4]), a = _toMin(rt[i][5]);
    if (v != null && a != null && n >= v - 2 && n <= a + 2) return i;
  }
  for (let i = 0; i < rt.length; i++) { const v = _toMin(rt[i][4]); if (v != null && v >= n) return i; }
  return rt.length - 1;
}
let _infoShown = false;
function showInfoOnce() {
  const t = (BLOCK_ID && BLOCK_ID.vrij && BLOCK_ID.info) || "";
  if (!t || _infoShown) return;
  _infoShown = true;
  $("infoovKop").innerHTML = IC.info + " Info"; $("infoovtxt").textContent = t; $("infoov").classList.add("aan");
}
let _liveTimer = null, _liveLast = null;
function startLiveMessage() {
  clearInterval(_liveTimer); _liveTimer = null; _liveLast = null;
  const id = BLOCK_ID && BLOCK_ID.vrij && BLOCK_ID.routeId; if (!id) return;
  const seenKey = "liveGezien:" + id;
  const look = async () => {
    if (document.hidden || !BLOCK_ID || BLOCK_ID.routeId !== id) return;
    try {
      const r = await fetch("/api/route", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actie: "bericht-lees", id }) });
      const d = await r.json(); const b = d && d.bericht;
      _liveLast = b && b.tekst ? b : null;
      if (!_liveLast) return;
      let seen = 0; try { seen = +localStorage.getItem(seenKey) || 0; } catch {}
      if (b.t <= seen) return;
      try { localStorage.setItem(seenKey, String(b.t)); } catch {}
      $("livetijd").textContent = "Bericht · " + new Date(b.t).toLocaleTimeString("nl-BE", { hour: "2-digit", minute: "2-digit" });
      $("livetxt").textContent = b.tekst; $("livebalk").classList.add("aan");
      try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch {}
      try { const ac = new (window.AudioContext || window.webkitAudioContext)(), o = ac.createOscillator(), g = ac.createGain();
        o.frequency.value = 880; o.connect(g); g.connect(ac.destination); g.gain.value = 0.2; o.start(); o.stop(ac.currentTime + 0.35); } catch {}
    } catch {}
  };
  look(); _liveTimer = setInterval(look, 30000);
  window._liveKijk = look;
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && window._liveKijk) window._liveKijk(); });
$("liveSluit").onclick = () => $("livebalk").classList.remove("aan");
$("infoovOk").onclick = () => $("infoov").classList.remove("aan");
async function goToTrip(i, viaPause) {
  _emptyMode = false; _emptyBusy = false;
  TRIP_I = Math.max(0, Math.min(BLOCK_ID.ritten.length - 1, i));
  _blockReady = false; _endBusy = false;
  _rwHide();
  const row = BLOCK_ID.ritten[TRIP_I];
  TRIP = await buildTrip(row);
  if (!TRIP) {
    alert(BLOCK_ID && BLOCK_ID.eigen
      ? "Deze rit heeft nog geen route. Open het net in de net-bouwer en klik Bewaren, zodat de routes meegestuurd worden."
      : "Deze rit kon niet opgebouwd worden (geen routegegevens gevonden).");
    return;
  }
  checkRoute(row);
  if (BLOCK_ID.eigen && !TRIP.limieten) osmLimitsFor(TRIP);
  const v = _toMin(row[4]), n = nowTrip();
  if (viaPause && !BLOCK_ID.vrij && v != null && (v - n) > 1.5) { showPause(); return; }
  startDrive();
}
function nextTripIdx() { return BLOCK_ID && BLOCK_ID.pendel ? (TRIP_I + 1) % BLOCK_ID.ritten.length : TRIP_I + 1; }
async function afterNextTrip(fromIndex, toIndex) {
  const empty = emptyTripBetween(BLOCK_ID.ritten[fromIndex], BLOCK_ID.ritten[toIndex]);
  if (empty && await startEmptyTrip({ soort: "tussen", vorige: fromIndex, volgende: toIndex })) return;
  goToTrip(toIndex, true);
}

function showPause() {
  stopGps();
  const row = BLOCK_ID.ritten[TRIP_I];
  let emptyTxt = "";
  if (TRIP_I === 0) emptyTxt = `<div style="font-style:italic;opacity:.85;margin-bottom:6px">↳ eerst lege rit vanaf stelplaats naar ${esc(row[2])}</div>`;
  $("pauzeVolg").innerHTML = emptyTxt + `Tot volgende rit: <b>${row[0] ? "Rit " + esc(row[0]) : "Lijn " + esc(row[1])} – ${esc(row[3])}</b><div class="pvert">vertrek ${esc(row[4])} · ${esc(row[2])}</div>`;
  _pauseKey = "pauzeBegin:" + (BLOCK_ID.key || BLOCK_ID.routeId || "") + ":" + TRIP_I + ":" + row[4];
  try { _pauseStart = Number(localStorage.getItem(_pauseKey)) || 0; } catch { _pauseStart = 0; }
  if (!_pauseStart || Date.now() - _pauseStart > 12 * 3600e3) {
    _pauseStart = Date.now(); try { localStorage.setItem(_pauseKey, String(_pauseStart)); } catch {}
  }
  show("pauze");
  tapPause();
  clearInterval(window._pt); window._pt = setInterval(tapPause, 1000);
}
let _pauseStart = 0, _pauseKey = "";
const _hhmmss = sec => { sec = Math.max(0, Math.round(sec)); return [Math.floor(sec / 3600), Math.floor(sec % 3600 / 60), sec % 60].map(x => String(x).padStart(2, "0")).join(":"); };
document.addEventListener("visibilitychange", () => { if (!document.hidden && $("pauze").classList.contains("aan")) tapPause(); });
function tapPause() {
  if (!$("pauze").classList.contains("aan")) { clearInterval(window._pt); return; }
  const row = BLOCK_ID.ritten[TRIP_I]; const v = _toMin(row[4]);
  const secLeft = (v - nowT()) * 60 - 90;
  $("pauzeKlok").textContent = _hhmmss(secLeft);
  $("pauzeNu").textContent = clockStr();
  const total = (v - nowT()) * 60 - 90 + (Date.now() - _pauseStart) / 1000;
  $("pauzeBalk").style.width = (total > 0 ? Math.min(100, Math.max(0, 100 * (1 - secLeft / total))) : 100).toFixed(1) + "%";
  if (secLeft <= 0) { clearInterval(window._pt); try { localStorage.removeItem(_pauseKey); } catch {} startDrive(); }
}

const DRIVE_ZOOM = 17;
let mapView = null, layer = null, marker = null, doneLayer = null, randLayer = null, arrowLayer = null;
function startSnap() {
  if (TRIP.enkelDoel) {
    const d = TRIP.doel, sn = { enkelDoel: true, s: 0, lat: d[0], lon: d[1], hoek: 0, afstand: 0, afstandTot: null };
    if (lastPos) { sn.mLat = lastPos[0]; sn.mLon = lastPos[1]; sn.afstandTot = meter(lastPos, d); }
    return sn;
  }
  const geo = TRIP.geo, pts = geo.pts, h0 = TRIP.halten[0];
  const s = geo.halteS[0] != null ? geo.halteS[0] : 0;
  let angle = 0; if (pts.length > 1) angle = course(pts[0], pts[1]);
  const lat = h0 && h0.lat != null ? h0.lat : (pts[0] ? pts[0][0] : null);
  const lon = h0 && h0.lon != null ? h0.lon : (pts[0] ? pts[0][1] : null);
  const sn = { s, lat, lon, hoek: angle, afstand: 0 };
  if (lastPos) { sn.mLat = lastPos[0]; sn.mLon = lastPos[1]; }
  return sn;
}
function startDrive() {
  clearInterval(window._pt);
  if (_pauseKey) { try { localStorage.removeItem(_pauseKey); } catch {} _pauseKey = ""; }
  _tripStat = { devs: [], lastFi: -1, off: 0, tot: 0, snelTot: 0, snelTe: 0, snelVeel: 0, snelMax: 0,
               rijSec: 0, rijMeter: 0, accN: 0, accRustig: 0, rem: 0, trek: 0, _remAan: false, _trekAan: false };
  show("rij"); updNotices();
  drawList();
  fillFollowStrip();
  _scrollPauseUntil = 0;
  const mapOpen = $("kaart").style.display === "block";
  if (mapView) { try { mapView.remove(); } catch {} }
  mapView = layer = marker = doneLayer = randLayer = arrowLayer = null; _flashLayer = null; _flashMid = null;
  lastSnap = startSnap();
  startGps();
  startPosParts();
  render();
  $("volgstrip").style.display = mapOpen ? "none" : "";
  if (mapOpen) { makeMap(); setTimeout(() => mapView && mapView.invalidateSize(), 60); if (lastSnap) setMarker(); }
  clearInterval(window._rt); window._rt = setInterval(render, 1000);
}
function drawList() {
  if (!TRIP) { $("tl").innerHTML = `<li><span class="naam">Geen routegegevens voor deze rit.</span></li>`; return; }
  $("tl").innerHTML = TRIP.halten.map((h, i) =>
    `<li data-i="${i}"><span class="t">${esc(h.tijd || (BLOCK_ID && BLOCK_ID.vrij ? "" : "–"))}</span><span class="naam">${esc(h.naam)}</span></li>`
  ).join("");
}
function fillFollowStrip() {
  const strip = $("volgstrip"); if (!strip) return;
  if (!BLOCK_ID || !TRIP) { strip.innerHTML = ""; return; }
  if (_emptyMode) {
    let hl = `<div class="vs-rij"><span class="vs-n"><span class="vs-leegbadge">ledig</span> → ${esc(TRIP.naar || "")}</span></div>`;
    const follow = (_emptyFollow != null) ? BLOCK_ID.ritten[_emptyFollow] : null;
    if (follow) {
      const badge = `<span class="vs-lijnbadge" style="background:${lineColor(follow[1])};color:${lineText(follow[1])}">${esc(follow[1])}</span>`;
      hl += `<div class="vs-rij vs-volg"><span class="vs-t">${esc(follow[4] || "--:--")}</span><span class="vs-n">${badge} ${esc(follow[2] || "")}</span></div>`;
    }
    strip.innerHTML = hl; return;
  }
  if (BLOCK_ID.vrij) {
    const vol = BLOCK_ID.pendel ? BLOCK_ID.ritten[nextTripIdx()] : null;
    strip.innerHTML = `<div class="vs-rij"><span class="vs-n">${esc(TRIP.naar || "")}</span></div>` + (vol
      ? `<div class="vs-rij"><span class="vs-n" style="opacity:.75">Pendel · hierna ${vol[8] === "terug" ? "terug" : "heen"} naar ${esc(vol[3])}</span></div>`
      : `<div class="vs-rij"><span class="vs-n" style="opacity:.75">Vrije rit, zonder dienstregeling</span></div>`);
    return;
  }
  const row = BLOCK_ID.ritten[TRIP_I], vol = BLOCK_ID.ritten[TRIP_I + 1];
  let buf = "";
  let h = `<div class="vs-rij"><span class="vs-t">${esc(TRIP.aankomst || row[5] || "--:--")}</span><span class="vs-n">${esc(TRIP.naar || row[3] || "")}</span></div>`;
  if (vol) {
    const empty = emptyTripBetween(row, vol);
    if (empty) {
      h += `<div class="vs-rij vs-volg"><span class="vs-t">${esc(empty.vert || row[5] || "--:--")}</span><span class="vs-n"><span class="vs-leegbadge">ledig</span> → ${esc(empty.naar || "")}</span></div>`;
    } else {
      const p = _toMin(vol[4]) - _toMin(row[5]);
      buf = (p != null && p >= 0 && p < 600) ? `<div class="vs-buf">${p} min buffer</div>` : "";
      const badge = `<span class="vs-lijnbadge" style="background:${lineColor(vol[1])};color:${lineText(vol[1])}">${esc(vol[1])}</span>`;
      h += `<div class="vs-rij vs-volg"><span class="vs-t">${esc(vol[4] || "--:--")}</span><span class="vs-n">${badge} ${esc(vol[2] || "")}</span></div>`;
    }
  } else {
    h += `<div class="vs-rij"><span class="vs-n" style="opacity:.75">Laatste rit van de omloop</span></div>`;
  }
  strip.innerHTML = buf ? `<div class="vs-wrap"><div class="vs-links">${h}</div>${buf}</div>` : h;
}
let _scrollPauseUntil = 0;
function slideList(idx) {
  if (Date.now() < _scrollPauseUntil) return;
  const wrap = $("lijstwrap"), ul = $("tl");
  const li = ul.children[Math.max(0, idx)];
  if (!li) return;
  const target = Math.max(0, li.offsetTop);
  if (Math.abs(wrap.scrollTop - target) > 4) wrap.scrollTo({ top: target, behavior: "smooth" });
}
["touchstart", "wheel", "pointerdown"].forEach(ev =>
  $("lijstwrap").addEventListener(ev, () => { _scrollPauseUntil = Date.now() + 8000; }, { passive: true }));
function pickDepartureStop(i) {
  if (!TRIP) return;
  const h = TRIP.halten[i]; if (!h || h.lat == null) return;
  const sn = snap([h.lat, h.lon], TRIP.geo);
  sn.mLat = h.lat; sn.mLon = h.lon;
  lastSnap = sn;
  render();
  if ($("kaart").style.display !== "block") $("btnKaart").click();
  else if (mapView && lastSnap) setMarker();
}
function setHead(klass, devText, devSub) {
  if (BLOCK_ID && BLOCK_ID.vrij && !_emptyMode) { klass = "wit"; if (!devSub) devText = ""; }
  const k = $("kop"); k.className = klass;
  _headClass = klass; setStatusColor();
  $("afw").innerHTML = esc(devText) + (devSub ? `<small>${esc(devSub)}</small>` : "");
}
const OSM_OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"];
function osmMaxspeed(v) {
  v = String(v || "").trim().toLowerCase();
  const n = parseInt(v, 10);
  if (/^\d+$/.test(v)) return n;
  if (/^\d+\s*mph$/.test(v)) return Math.round(n * 1.609);
  if (/zone\s*30|:zone30/.test(v)) return 30;
  if (/zone\s*20|:zone20/.test(v)) return 20;
  if (/urban$/.test(v)) return 50;
  if (/rural$/.test(v)) return v.startsWith("be-vlg") ? 70 : 90;
  if (/motorway$/.test(v)) return 120;
  if (/trunk$/.test(v)) return 120;
  return null;
}
async function osmLimitsFor(trip) {
  const g = trip && trip.geo; if (!g || !g.pts || g.pts.length < 2) return;
  const keyName = "osmlim:" + [g.pts[0], g.pts[g.pts.length - 1]].map(p => p[0].toFixed(4) + "," + p[1].toFixed(4)).join(";") + ";" + Math.round(g.totaal);
  try {
    const c = JSON.parse(localStorage.getItem(keyName) || "null");
    if (c && Date.now() - c.t < 30 * 864e5) { trip.limieten = c.lim; return; }
  } catch {}
  let s = 90, w = 180, n = -90, e = -180;
  for (const [la, lo] of g.pts) { s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); e = Math.max(e, lo); }
  if ((n - s) * (e - w) > 0.25) return;
  const q = `[out:json][timeout:25];way[highway][maxspeed](${(s - 0.0015).toFixed(5)},${(w - 0.0025).toFixed(5)},${(n + 0.0015).toFixed(5)},${(e + 0.0025).toFixed(5)});out tags geom;`;
  let data = null;
  for (const url of OSM_OVERPASS) {
    try {
      const r = await fetch(url, { method: "POST", body: "data=" + encodeURIComponent(q), headers: { "content-type": "application/x-www-form-urlencoded" } });
      if (r.ok) { data = await r.json(); break; }
    } catch {}
  }
  if (!data || !Array.isArray(data.elements)) return;
  const seg = [];
  for (const el of data.elements) {
    const lim = osmMaxspeed(el.tags && (el.tags["maxspeed:bus"] || el.tags["maxspeed:hgv"] || el.tags.maxspeed));
    if (!lim || !el.geometry) continue;
    const gp = el.geometry.map(x => [x.lat, x.lon]);
    for (let i = 0; i < gp.length - 1; i++) seg.push({ a: gp[i], b: gp[i + 1], lim, k: course(gp[i], gp[i + 1]) });
  }
  if (!seg.length) return;
  const pointOp = (distance) => {
    let i = 0; while (i < g.cum.length - 2 && g.cum[i + 1] < distance) i++;
    const L = g.cum[i + 1] - g.cum[i] || 1, t = Math.min(1, Math.max(0, (distance - g.cum[i]) / L));
    return { p: [g.pts[i][0] + t * (g.pts[i + 1][0] - g.pts[i][0]), g.pts[i][1] + t * (g.pts[i + 1][1] - g.pts[i][1])], k: course(g.pts[i], g.pts[i + 1]) };
  };
  const angleDiff = (x, y) => { const d = Math.abs(x - y) % 180; return Math.min(d, 180 - d); };
  const lim = [];
  for (let distance = 0; distance <= g.totaal; distance += 20) {
    const { p, k } = pointOp(distance);
    let best = null, bestD = 20;
    for (const sg of seg) {
      if (angleDiff(sg.k, k) > 35) continue;
      const d = projSeg(p, sg.a, sg.b).d;
      if (d < bestD) { bestD = d; best = sg; }
    }
    const v = best ? best.lim : null;
    if (!lim.length || lim[lim.length - 1][1] !== v) lim.push([Math.round(distance), v]);
  }
  trip.limieten = lim;
  try { localStorage.setItem(keyName, JSON.stringify({ t: Date.now(), lim })); } catch {}
}
function maxLimitFor() {
  if (!TRIP || !TRIP.limieten || !TRIP.limieten.length || !lastSnap) return null;
  const s = lastSnap.s; let lim = null;
  for (const couple of TRIP.limieten) { if (couple[0] <= s) lim = couple[1]; else break; }
  return lim;
}
let _barPrev = null;
function setBar(bf) {
  const fill = $("balkvul"), pos = $("balkpos");
  const jump = _barPrev == null || bf < _barPrev - 0.02 || bf - _barPrev > 0.5;
  if (jump) { fill.style.transition = pos.style.transition = "none"; }
  fill.style.width = (bf * 100) + "%"; pos.style.left = (bf * 100) + "%";
  if (jump) { void fill.offsetWidth; fill.style.transition = pos.style.transition = ""; }
  _barPrev = bf;
}
function workSpeedometerAt() {
  const nowT = $("snelNu"); if (!nowT) return;
  nowT.textContent = (_speed != null) ? String(Math.round(_speed)) : "–";
  const mx = $("snelMax"), b = mx && mx.querySelector("b"); if (!b) return;
  const lim = maxLimitFor();
  if (lim != null) { mx.style.display = ""; mx.classList.remove("leeg"); b.textContent = String(lim); }
  else { mx.style.display = "none"; }
  $("snelmeter").classList.toggle("te", lim != null && _speed != null && Math.round(_speed) > lim);
}
function render() {
  if (!BLOCK_ID || !TRIP) return;
  $("rij").classList.toggle("geenhaltes", !!(BLOCK_ID.vrij && BLOCK_ID.geenHaltes && !_emptyMode));
  workSpeedometerAt();
  flashCheck();
  const row = BLOCK_ID.ritten[TRIP_I];
  if (_emptyMode) { $("blijn").textContent = "leeg"; $("blijn").style.background = "#667"; $("blijn").style.color = "#fff"; $("bintern").textContent = "↳"; $("bintern").style.display = ""; }
  else { $("blijn").textContent = row[1]; $("blijn").style.background = lineColor(row[1]); $("blijn").style.color = lineText(row[1]); $("bintern").style.display = "none"; }
  $("blijn").style.display = (!_emptyMode && !row[1]) ? "none" : "";
  $("brit").textContent = (!_emptyMode && row && row[0]) ? row[0] : "";
  if (TRIP.enkelDoel) { renderOnlyTarget(); return; }
  let s = null;
  if (simOn) {
    s = posOpTime(nowT() + simLead, TRIP.halten, TRIP.geo.halteS);
    lastSnap = { s, lat: null, lon: null, hoek: 0 };
  } else if (lastSnap) s = lastSnap.s;
  const busStops = TRIP.halten, stopS = TRIP.geo.halteS, total = TRIP.geo.totaal;
  let fi = 0;
  if (s != null) { fi = busStops.length - 1; for (let i = 0; i < busStops.length; i++) if (stopS[i] != null && stopS[i] > s - 20) { fi = i; break; } }
  const focus = busStops[fi];
  const atFocus = s != null && focus && stopS[fi] != null && Math.abs(stopS[fi] - s) <= 20;
  $("tptijd").textContent = BLOCK_ID.vrij ? "" : focus ? (focus.tijd || "--:--") : "--:--";
  $("tpnaam").textContent = focus ? focus.naam : "–";
  if (s == null) { setHead("wit", "– gps –", _gpsDenied ? "locatie geweigerd: sta locatie toe voor deze site in je instellingen" : "wacht op positie"); $("klokt").textContent = clockStr(); $("klokhand").style.display = "none"; $("klok").classList.remove("wacht"); }
  else {
    const schema = BLOCK_ID.vrij ? nowT() : schemaOp(s, busStops, stopS);
    const dev = nowT() - schema;
    _devMin = dev;
    if (_tripStat && !_emptyMode) {
      _tripStat.tot++;
      if (lastSnap && lastSnap.offRoute) _tripStat.off++;
      const _lim = maxLimitFor();
      if (_lim != null && _speed != null && _speed > 5) {
        _tripStat.snelTot++;
        const over = Math.round(_speed) - _lim;
        if (over > 10) _tripStat.snelVeel++; else if (over > 3) _tripStat.snelTe++;
        if (over > _tripStat.snelMax) _tripStat.snelMax = over;
      }
      if (fi > _tripStat.lastFi) { _tripStat.lastFi = fi; _tripStat.devs.push(dev); }
    }
    let klass, labelText;
    const am = Math.floor(Math.abs(dev));
    if (dev <= -1) klass = "oranje"; else if (dev >= 5) klass = "blauw"; else klass = "wit";
    if (am < 1) labelText = "";
    else labelText = dev < 0 ? `−${am}` : `+${am}`;
    setHead(klass, labelText);
    const secUntil = (!BLOCK_ID.vrij && atFocus && focus.min != null) ? (focus.min - nowT()) * 60 : -1;
    if (secUntil > 0) { $("klokhand").style.display = ""; $("klok").classList.add("wacht"); $("klokt").textContent = clockHHMMSS(secUntil); }
    else { $("klokhand").style.display = "none"; $("klok").classList.remove("wacht"); $("klokt").textContent = clockStr(); }
    const sPrev = (fi > 0 && stopS[fi - 1] != null) ? stopS[fi - 1] : (stopS[0] != null ? stopS[0] : 0);
    const sNext = stopS[fi] != null ? stopS[fi] : total;
    const bf = Math.max(0, Math.min(1, (s - sPrev) / ((sNext - sPrev) || 1)));
    setBar(bf);
    $("balk").classList.toggle("offroute", !!(lastSnap && lastSnap.offRoute));
    [...$("tl").children].forEach((li, i) => {
      li.classList.toggle("gehad", i < fi);
      li.classList.toggle("nu", i === fi && atFocus);
      li.classList.toggle("volgend", i === fi && !atFocus);
    });
    slideList(Math.min(fi + 1, busStops.length - 1));
    const endMin = busStops[busStops.length - 1].min;
    const atEnd = s >= total - 20;
    if (_emptyMode) {
      if (atEnd && !_emptyBusy) { _emptyBusy = true; const v = _emptyFollow; _emptyMode = false; setTimeout(() => { if (v != null) goToTrip(v, true); else showOverview(); }, 300); }
    }
    else if (atEnd && endMin != null && nowT() >= endMin - 0.5) endTrip(true);
    else if (endMin != null && nowT() >= endMin + 2 && s >= total - 400) endTrip(false);
    if (mapView && lastSnap) setMarker();
    if (navOn) updateNavBanner(s);
  }
}
function renderOnlyTarget() {
  const d = (lastSnap && lastSnap.enkelDoel) ? lastSnap.afstandTot : null;
  const targetH = TRIP.halten[0];
  $("tptijd").textContent = targetH.tijd || (BLOCK_ID.vrij ? "" : "--:--");
  $("tpnaam").textContent = TRIP.naar || targetH.naam;
  $("klokt").textContent = clockStr(); $("klokhand").style.display = "none"; $("klok").classList.remove("wacht");
  $("balk").classList.remove("offroute");
  if (d == null) { setHead("wit", "– gps –"); setBar(0); if (mapView && lastSnap) setMarker(); return; }
  if (_onlyRef == null || d > _onlyRef) _onlyRef = Math.max(d, 100);
  const bf = Math.max(0, Math.min(1, 1 - d / _onlyRef));
  setBar(bf);
  setHead("wit", d >= 1000 ? (d / 1000).toFixed(1) + " km" : Math.round(d) + " m");
  [...$("tl").children].forEach((li, i) => { li.classList.toggle("nu", d <= 20); li.classList.toggle("volgend", d > 20); li.classList.remove("gehad"); });
  if (mapView && lastSnap) setMarker();
  if (d <= 20 && !_emptyBusy) { _emptyBusy = true; const v = _emptyFollow; _emptyMode = false; setTimeout(() => { if (v != null) goToTrip(v, true); else showOverview(); }, 300); }
}
let _toastT = null;
function toast(txt, ms = 4000) {
  const t = $("toast"); if (!t) return;
  t.textContent = txt; t.classList.add("aan");
  clearTimeout(_toastT); _toastT = setTimeout(() => t.classList.remove("aan"), ms);
}
let _endBusy = false, _blockReady = false;
const ACC_CALM = 0.8, PULL_JERK = 1.5, REM_JERK = -2.0;
function noteDriving(a, v, dts, m) {
  const st = _tripStat; if (!st || _emptyMode || (BLOCK_ID && BLOCK_ID.vrij)) return;
  if (Math.abs(a) > 6) return;
  if (v < 3 && Math.abs(a) < 0.3) return;
  st.rijSec += dts; st.rijMeter += m || 0;
  st.accN++; if (Math.abs(a) <= ACC_CALM) st.accRustig++;
  if (a <= REM_JERK) { if (!st._remAan) { st.rem++; st._remAan = true; } } else if (a > REM_JERK / 2) st._remAan = false;
  if (a >= PULL_JERK) { if (!st._trekAan) { st.trek++; st._trekAan = true; } } else if (a < PULL_JERK / 2) st._trekAan = false;
}
function calcScore(st) {
  if (!st || st.devs.length < 2 || st.tot < 5) return null;
  const pointFor = (d) => {
    if (d < -1) return Math.max(0, 100 - (-d - 1) * 35);
    if (d <= 3) return 100 - Math.max(0, d) * 3;
    return Math.max(0, 100 - 9 - (d - 3) * 12);
  };
  const onTime = st.devs.reduce((a, d) => a + pointFor(d), 0) / st.devs.length;
  const route = st.tot > 0 ? (100 * (st.tot - st.off) / st.tot) : 100;
  const fast = (st.snelTot || 0) >= 30 ? Math.max(0, 100 * (1 - 3 * (st.snelTe + 2 * st.snelVeel) / st.snelTot)) : null;
  const smooth = (st.accN || 0) >= 60 ? Math.min(100, Math.max(0, (st.accRustig / st.accN - 0.6) / 0.35 * 100)) : null;
  const jerk = (st.rijSec || 0) >= 120 ? Math.max(0, 100 - 15 * (st.rem + st.trek) * 600 / st.rijSec) : null;
  const parts = [[onTime, 40], [fast, 20], [smooth, 20], [jerk, 20]].filter(([w]) => w != null);
  let total = parts.reduce((a, [w, g]) => a + w * g, 0) / parts.reduce((a, [, g]) => a + g, 0);
  if (route < 80) total *= 0.85 + 0.15 * route / 100;
  total = Math.round(total);
  const stars = Math.max(1, Math.min(5, Math.round(total / 20)));
  const tooEarly = st.devs.filter(d => d < -1).length;
  const tooLate = st.devs.filter(d => d >= 5).length;
  let fb;
  const weakest = [["snel", fast], ["ruk", jerk], ["vlot", smooth]].filter(([, w]) => w != null && w < 75).sort((a, b) => a[1] - b[1])[0];
  if (route < 80) fb = "Je week vaak van de route af.";
  else if (tooEarly > st.devs.length / 3) fb = "Vaak te vroeg - iets trager rijden.";
  else if (weakest && weakest[0] === "snel") fb = "Je reed regelmatig te snel" + (st.snelMax > 3 ? ` (tot ${st.snelMax} km/u boven de limiet).` : ".");
  else if (weakest && weakest[0] === "ruk") fb = `${st.rem} keer bruusk geremd en ${st.trek} keer bruusk opgetrokken - rustiger voor je passagiers.`;
  else if (weakest && weakest[0] === "vlot") fb = "Probeer gelijkmatiger te rijden: minder versnellen en vertragen.";
  else if (tooLate > st.devs.length / 3) fb = "Vaak te laat - probeer bij te blijven.";
  else if (total >= 90) fb = "Mooi en vlot gereden!";
  else if (total >= 75) fb = "Nette rit.";
  else fb = "Kan strakker op het schema.";
  const round = w => w == null ? null : Math.round(w);
  return { totaal: total, sterren: stars, fb, route: Math.round(route),
    cat: [["Op tijd", round(onTime)], ["Snelheid", round(fast)], ["Vlotheid", round(smooth)], ["Remmen & optrekken", round(jerk)]],
    rem: st.rem || 0, trek: st.trek || 0 };
}
function showTripScore(res, latest) {
  if (!res) return;
  _rwHide();
  const kl = res.totaal >= 85 ? "goed" : res.totaal >= 70 ? "matig" : "zwak";
  $("scoreTitel").textContent = latest ? "Einde van de omloop" : "Rit voltooid";
  $("scoreInhoud").innerHTML =
    `<div class="score-groot ${kl}"><span class="sterren">${"★".repeat(res.sterren)}${"☆".repeat(5 - res.sterren)}</span>`
    + `<span class="getal">${res.totaal}<small>/100</small></span></div>`
    + `<div class="score-fb">${esc(res.fb)}</div>`
    + `<div class="score-cats">${res.cat.map(([nameStr, w]) => {
        const k = w == null ? "sk-leeg" : w >= 85 ? "sk-goed" : w >= 70 ? "sk-matig" : "sk-zwak";
        return `<div class="scat ${k}"><span class="sn">${nameStr}</span><span class="sb"><i style="width:${w == null ? 0 : w}%"></i></span><b>${w == null ? "–" : w}</b></div>`;
      }).join("")}</div>`
    + `<div class="score-detail">Route gevolgd ${res.route}%${res.rem || res.trek ? ` · ${res.rem}× bruusk remmen · ${res.trek}× bruusk optrekken` : ""}</div>`;
  $("scoreov").classList.add("aan");
  clearTimeout(window._scoreT); window._scoreT = setTimeout(() => $("scoreov").classList.remove("aan"), 12000);
}
function endTrip(reached) {
  if (_endBusy || _blockReady) return;
  const latest = !BLOCK_ID.pendel && TRIP_I + 1 >= BLOCK_ID.ritten.length;
  const res = (!_emptyMode && !BLOCK_ID.vrij) ? calcScore(_tripStat) : null;
  if (latest) {
    _blockReady = true;
    if (res) showTripScore(res, true);
    else toast((reached ? "" : "Eindhalte niet bereikt - ") + (BLOCK_ID.vrij ? "Einde van de route" : "Einde van de omloop"), 8000);
    return;
  }
  _endBusy = true;
  if (res) showTripScore(res, false);
  else if (BLOCK_ID.pendel) { const v = BLOCK_ID.ritten[nextTripIdx()]; toast(`Keren - ${v[8] === "terug" ? "terugrit" : "heenrit"} naar ${v[3]}`, 4000); }
  else if (!reached) toast("Eindhalte niet bereikt - volgende rit", 4000);
  setTimeout(() => { _endBusy = false; afterNextTrip(TRIP_I, nextTripIdx()); }, 3000);
}

function startGps() {
  if (simOn) return;
  if (!navigator.geolocation) { return; }
  stopGps();
  watchId = navigator.geolocation.watchPosition(pos => {
    if (!TRIP) return;
    const previous = lastPos;
    lastPos = [pos.coords.latitude, pos.coords.longitude];
    if (_gpsDenied || _gpsRoad) { _gpsDenied = false; _gpsRoad = false; updNotices(); }
    let _kmh = null;
    if (pos.coords.speed != null && !isNaN(pos.coords.speed) && pos.coords.speed >= 0) _kmh = pos.coords.speed * 3.6;
    else if (previous && _prevT) { const dt = (pos.timestamp - _prevT) / 1000; if (dt > 0.3 && dt < 30) _kmh = meter(previous, lastPos) / dt * 3.6; }
    if (_kmh != null && _prevKmh != null && previous && _prevT) {
      const dts = (pos.timestamp - _prevT) / 1000;
      if (dts >= 0.5 && dts <= 3) noteDriving((_kmh - _prevKmh) / 3.6 / dts, _kmh, dts, meter(previous, lastPos));
    }
    _prevKmh = _kmh;
    _prevT = pos.timestamp;
    if (_kmh != null && _kmh < 160) _speed = (_speed == null) ? _kmh : _speed * 0.6 + _kmh * 0.4;
    if (previous && meter(previous, lastPos) > 5) { _moveAngle = course(previous, lastPos); }
    else if (pos.coords.heading != null && !isNaN(pos.coords.heading)) { _moveAngle = pos.coords.heading; }
    if (TRIP.enkelDoel) {
      const brg = course(lastPos, TRIP.doel);
      lastSnap = { enkelDoel: true, afstandTot: meter(lastPos, TRIP.doel), mLat: lastPos[0], mLon: lastPos[1], lat: TRIP.doel[0], lon: TRIP.doel[1], hoek: (_moveAngle != null ? _moveAngle : brg), s: 0 };
      return;
    }
    const sn = snap(lastPos, TRIP.geo);
    sn.mLat = lastPos[0]; sn.mLon = lastPos[1];
    sn.nauw = pos.coords && pos.coords.accuracy;
    if (sn.afstand > 150 && lastSnap) {
      sn.s = lastSnap.s; sn.lat = lastSnap.lat; sn.lon = lastSnap.lon;
      sn.hoek = (_moveAngle != null) ? _moveAngle : lastSnap.hoek;
      sn.offRoute = true;
    }
    lastSnap = sn;
  }, err => {
    if (err && err.code === 1) { _gpsDenied = true; updNotices(); render(); }
    else if (err && err.code === 2) { _gpsRoad = true; updNotices(); }
  }, { enableHighAccuracy: true, maximumAge: 1500, timeout: 12000 });
}
let _gpsRoad = false;
function updNotices() {
  $("meldOffline").classList.toggle("aan", navigator.onLine === false);
  const gps = !simOn && (_gpsDenied || _gpsRoad || !navigator.geolocation);
  $("meldGps").classList.toggle("aan", gps);
  $("meldGpsTxt").textContent = !navigator.geolocation ? "Dit toestel of deze browser kan geen locatie geven. Gebruik een telefoon met GPS."
    : _gpsDenied ? "Geef toegang tot je locatie om de rit en haltes automatisch te volgen."
    : "Je toestel vindt geen locatie. Zet locatie (GPS) aan in de instellingen van je telefoon.";
}
window.addEventListener("online", updNotices);
window.addEventListener("offline", updNotices);
$("meldGpsKnop").onclick = async () => {
  let st = "";
  try { st = (await navigator.permissions.query({ name: "geolocation" })).state; } catch {}
  if (st === "denied") toast("Locatie staat geblokkeerd. Tik op het slotje of ⓘ naast het adres (of ga naar Instellingen › Apps › je browser › Locatie) en kies Toestaan. Herlaad daarna de pagina.", 15000);
  else toast("Even geduld, je toestel vraagt nu om locatietoegang…", 5000);
  _gpsRoad = false; startGps(); updNotices();
};
function stopGps() { if (watchId != null) { try { navigator.geolocation.clearWatch(watchId); } catch {} watchId = null; } _speed = null; _prevT = 0; _prevKmh = null; stopPosParts(); }

let _posTimer = null, _posLast = 0;
function startPosParts() {
  stopPosParts();
  if (!(BLOCK_ID && BLOCK_ID.eigen && BLOCK_ID.busnr)) return;
  const send = () => {
    if (!(BLOCK_ID && BLOCK_ID.eigen && BLOCK_ID.busnr) || !lastPos) return;
    const now = Date.now(); if (now - _posLast < 10000) return; _posLast = now;
    const rowEl = TRIP || {};
    let delay = null;
    try {
      if (rowEl.geo && rowEl.halten && lastSnap && !lastSnap.enkelDoel && !lastSnap.offRoute && lastSnap.s != null) {
        const sched = schemaOp(lastSnap.s, rowEl.halten, rowEl.geo.halteS);
        if (sched != null) delay = Math.round(nowTrip() - sched);
      }
    } catch {}
    fetch("/api/eigenpos", {
      method: "POST", headers: { "content-type": "application/json" }, keepalive: true,
      body: JSON.stringify({
        actie: "post", net: BLOCK_ID.afk.slice(6), busnr: BLOCK_ID.busnr, type: BLOCK_ID.busType || "",
        lat: lastPos[0], lon: lastPos[1], hoek: (lastSnap && lastSnap.hoek != null) ? lastSnap.hoek : null,
        omloop: BLOCK_ID.key, rit: rowEl.rit || "", lijn: rowEl.d0 || "", bestemming: (rowEl.naar || ""), vertraging: delay,
      }),
    }).catch(() => {});
  };
  _posTimer = setInterval(send, 15000);
  setTimeout(send, 3000);
}
function stopPosParts() { if (_posTimer) { clearInterval(_posTimer); _posTimer = null; } }

const MAP_STYLES = {
  osm: [{ url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", max: 19 }],
  rustig: [{ url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", max: 19, klasse: "tegels-rustig" }],
  grijs: "gl",

};
let _mapStyle = "osm";
try { const v = localStorage.getItem("lk-boord-kaartstijl"); if (MAP_STYLES[v]) _mapStyle = v; } catch {}
let _tiles = null;
function tileLayer() {
  const st = MAP_STYLES[_mapStyle] || MAP_STYLES.osm;
  if (st === "gl") return glLayer();
  return L.layerGroup(st.map(oneTileLayer));
}
let _glStyle = null;
function loadScript(src) { return new Promise((ok, nok) => { const e = document.createElement("script"); e.src = src; e.onload = ok; e.onerror = nok; document.head.appendChild(e); }); }
const GlBackground = L.Layer.extend({
  onAdd(map) {
    this._map = map;
    const box = map.getContainer();
    this._div = L.DomUtil.create("div", "glkaart");
    box.insertBefore(this._div, box.firstChild);
    box.classList.add("metgl");
    map.on("move zoom rotate resize viewreset", this._sync, this);
    map.on("zoomanim", this._anim, this);
    (async () => {
      try {
        if (!window.maplibregl) {
          const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css"; document.head.appendChild(css);
          await loadScript("https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js");
        }
        if (!_glStyle) {
          const d = await (await fetch("https://tiles.openfreemap.org/styles/positron")).json();
          d.layers = d.layers.filter(l => l.type !== "symbol" || /^highway-name-(minor|major|path)$/.test(l.id));
          glStyleAdjust(d);
          _glStyle = d;
        }
        if (!this._map) return;
        this._gl = new maplibregl.Map({ container: this._div, style: _glStyle, interactive: false, attributionControl: false, fadeDuration: 0, ...this._stand() });
        this._sync();
      } catch {
        if (this._map) { this._terug = oneTileLayer({ url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", max: 19, klasse: "tegels-grijs" }).addTo(this._map); }
      }
    })();
  },
  onRemove(map) {
    map.off("move zoom rotate resize viewreset", this._sync, this);
    map.off("zoomanim", this._anim, this);
    if (this._gl) { try { this._gl.remove(); } catch {} }
    if (this._terug) map.removeLayer(this._terug);
    this._div.remove(); map.getContainer().classList.remove("metgl");
    this._gl = this._terug = this._map = null;
  },
  _stand(c, z) {
    const m = this._map; c = c || m.getCenter(); z = z ?? m.getZoom();
    return { center: [c.lng, c.lat], zoom: z - 1, bearing: m.getBearing ? -m.getBearing() : 0 };
  },
  _sync() {
    if (!this._gl) return;
    const w = this._div.clientWidth, h = this._div.clientHeight;
    if (this._w !== w || this._h !== h) { this._w = w; this._h = h; this._gl.resize(); }
    this._gl.jumpTo(this._stand());
  },
  _anim(e) { if (this._gl) this._gl.easeTo({ ...this._stand(e.center, e.zoom), duration: 250, easing: t => t }); },
});
function glLayer() { return new GlBackground(); }
function glStyleAdjust(d) {
  const wide = (a, b) => ["interpolate", ["exponential", 1.6], ["zoom"], 13, a, 18, b];
  for (const l of d.layers) {
    const p = l.paint = l.paint || {}, y = l.layout = l.layout || {};
    if (l.id === "background") p["background-color"] = "#e8eae7";
    else if (l.id === "landuse_residential") p["fill-color"] = "#e3e4e0";
    else if (l.id === "building") { p["fill-color"] = "#dcdcd8"; p["fill-outline-color"] = "#d0d0cc"; }
    else if (l.id === "highway_minor") { p["line-color"] = "#ffffff"; p["line-width"] = wide(1.5, 22); }
    else if (l.id === "highway_path") { p["line-color"] = "#f6f6f4"; p["line-width"] = wide(0.8, 6); }
    else if (l.id === "highway_major_inner") { p["line-color"] = "#ffffff"; p["line-width"] = wide(3, 30); }
    else if (l.id === "highway_major_casing") { p["line-color"] = "#c8ccd0"; p["line-width"] = wide(4, 34); }
    else if (/^highway-name-/.test(l.id)) {
      y["text-size"] = ["interpolate", ["linear"], ["zoom"], 13, 12, 16, 15, 18, 17];
      var nm = ["coalesce", ["get", "name:nl"], ["get", "name"], ""];
      y["text-field"] = ["let", "n", nm, ["let", "i", ["index-of", " - ", ["var", "n"]],
        ["case", [">", ["var", "i"], 0], ["slice", ["var", "n"], 0, ["var", "i"]], ["var", "n"]]]];
      y["symbol-spacing"] = 180;
      p["text-color"] = "#3a3f45"; p["text-halo-color"] = "rgba(255,255,255,.9)"; p["text-halo-width"] = 1.5;
    }
  }
}
function oneTileLayer(st) {
  const layer = L.tileLayer(st.url, { maxZoom: st.max, maxNativeZoom: st.nat || st.max, className: st.klasse || "", crossOrigin: true, attribution: "© OpenStreetMap, © Esri" });
  layer.createTile = function (coords, done) {
    const img = document.createElement("img"); img.alt = "";
    const url = this.getTileUrl(coords);
    const show = (src, revoke) => {
      img.onload = () => { if (revoke) URL.revokeObjectURL(src); done(null, img); };
      img.onerror = () => done(new Error("tegel"), img);
      img.src = src;
    };
    (async () => {
      try {
        if (typeof caches === "undefined") throw 0;
        const c = await caches.open("lk-tegels-v1");
        let resp = await c.match(url);
        if (!resp) { resp = await fetch(url, { mode: "cors" }); if (resp && resp.ok) await c.put(url, resp.clone()); }
        if (!resp || !resp.ok) throw 0;
        show(URL.createObjectURL(await resp.blob()), true);
      } catch { img.crossOrigin = ""; show(url, false); }
    })();
    return img;
  };
  return layer;
}
function makeMap() {
  if (mapView || !TRIP || (!TRIP.pts.length && !TRIP.enkelDoel)) return;
  const c0 = TRIP.enkelDoel ? TRIP.doel : [TRIP.pts[0][0], TRIP.pts[0][1]];
  mapView = L.map("kaartvlak", { zoomControl: true, attributionControl: false, rotate: true, rotateControl: false, touchRotate: true, shiftKeyRotate: false, bearing: 0, zoomSnap: 0, zoomDelta: 1 }).setView(c0, 15);
  mapView.on("zoomend", () => { if (performance.now() > _ownZoomUntil && _zoomAuto != null) _zoomExtra = Math.max(-3, Math.min(3, mapView.getZoom() - _zoomAuto)); });
  { const cc = mapView.getContainer().querySelector(".leaflet-control-container");
    if (cc) { $("kaart").appendChild(cc); mapView.getContainer().classList.forEach(c => { if (c.startsWith("leaflet-") && c !== "leaflet-container") $("kaart").classList.add(c); }); } }
  mapView.on("zoom zoomend", setLaneWidth);
  _tiles = tileLayer().addTo(mapView);
  if (!TRIP.enkelDoel) {
    randLayer = L.polyline(drawPts(), { color: "#0b2a5b", weight: 13, opacity: .4, interactive: false, lineJoin: "round" }).addTo(mapView);
    layer = L.polyline(drawPts(), { color: routeColor(), weight: 9, opacity: 1, lineJoin: "round" }).addTo(mapView);
  }
  if (!ROT) loadRot();
  doneLayer = L.polyline([], { color: "#8a8f98", weight: 9, opacity: .85, lineJoin: "round" }).addTo(mapView);
  drawArrows();
  setTilt();
  setLaneWidth();
  labelLayer = L.layerGroup(); _stopMk = [];
  TRIP.halten.forEach((h, hi) => { if (h.lat == null) return;
    _stopMk.push(L.circleMarker([h.lat, h.lon], { radius: 11, color: routeColor(), weight: 3, fillColor: "#fff", fillOpacity: 1 }).addTo(mapView)
      .on("click", () => { if (connCan()) showConn(hi); }));
    labelLayer.addLayer(L.tooltip({ permanent: true, direction: "bottom", offset: [0, 13], className: "halte-label", opacity: 1 }).setLatLng([h.lat, h.lon]).setContent(h.naam));
  });
  if (showLabels) labelLayer.addTo(mapView);
  const _c = (lastSnap && (lastSnap.mLat ?? lastSnap.lat) != null)
    ? [lastSnap.mLat ?? lastSnap.lat, lastSnap.mLon ?? lastSnap.lon]
    : c0;
  mapView.setView(_c, DRIVE_ZOOM, { animate: false });
  followButton = mapButton("topleft", IC.halte, "Volgmodus aan/uit", el => {
    followMode = !followMode;
    el.classList.toggle("aan", !followMode);
    el.title = followMode ? "Volgmodus aan - tik om de kaart vrij te bewegen" : "Vrij bewegen - tik om weer te volgen";
    if (!followMode) { if (_followAnim != null) cancelAnimationFrame(_followAnim); _followAnim = null; _followNow = null; }
    setTilt();
    if (followMode && lastSnap) setMarker();
  });
  followButton.classList.toggle("aan", !followMode);
  followButton.title = followMode ? "Volgmodus aan - tik om de kaart vrij te bewegen" : "Vrij bewegen - tik om weer te volgen";
  navButton = mapButton("topleft", IC.nav, "Navigatie aan/uit", el => {
    navOn = !navOn;
    el.classList.toggle("aan", navOn);
    if (!navOn) $("navbaan").classList.remove("aan");
    else if (lastSnap) updateNavBanner(lastSnap.s);
  });
  navButton.classList.toggle("aan", navOn);
  if (!navOn) $("navbaan").classList.remove("aan");
  labelButton = mapButton("topleft", IC.label, "Haltenamen tonen/verbergen", el => {
    showLabels = !showLabels; el.classList.toggle("aan", showLabels);
    if (showLabels) labelLayer.addTo(mapView); else if (labelLayer) mapView.removeLayer(labelLayer);
  });
  labelButton.classList.toggle("aan", showLabels);
  window.__kaart = mapView;
}
let followButton = null, navButton = null, labelButton = null, labelLayer = null, showLabels = false;
function mapButton(position, html, title, onClick) {
  const c = L.control({ position: position });
  let anchor = null;
  c.onAdd = function () {
    const d = L.DomUtil.create("div", "leaflet-bar");
    const a = L.DomUtil.create("a", "mapknop", d);
    a.href = "#"; a.title = title; a.innerHTML = html; anchor = a;
    L.DomEvent.on(a, "click", L.DomEvent.stop).on(a, "click", () => onClick(a));
    return d;
  };
  c.addTo(mapView);
  return anchor;
}
function _angleTo(from, to, t) { const d = ((to - from + 540) % 360) - 180; return from + d * t; }
let _followSeg = null, _followLastFix = 0, _followFrameT = 0;
const ZOOM_TABLE = [[0, 18.6], [10, 18.6], [20, 18], [30, 17.5], [50, 16.4], [70, 15.9], [90, 15.4], [120, 15]];
let _zoomMode = "auto";
try { _zoomMode = localStorage.getItem("lk-boord-zoom") || "auto"; } catch {}
let _zoomAuto = null, _zoomExtra = 0, _zoomFast = null, _zoomMoves = false;
function zoomForSpeed(v) {
  for (let i = 1; i < ZOOM_TABLE.length; i++) if (v <= ZOOM_TABLE[i][0]) {
    const [v0, z0] = ZOOM_TABLE[i - 1], [v1, z1] = ZOOM_TABLE[i]; return z0 + (z1 - z0) * (v - v0) / (v1 - v0); }
  return ZOOM_TABLE[ZOOM_TABLE.length - 1][1];
}
let _exitCache = { t: 0, v: 0 };
function zoomAtTiltAndExit() {
  const v = $("kaartvlak");
  let extra = v && v.classList.contains("kantel") ? 0.8 : 0;
  const nowT = performance.now();
  if (nowT - _exitCache.t > 500) {
    let a = 0;
    try {
      const s = _followNow && _followNow.s != null ? _followNow.s : (lastSnap && lastSnap.s);
      const r = s != null && TRIP && !TRIP.enkelDoel ? navInstruction(s, 150) : null;
      if (r && !r.rechtdoor && !r.einde && r.dist != null && r.dist < 150) a = 0.45 * (1 - Math.max(0, r.dist - 30) / 120);
    } catch {}
    _exitCache = { t: nowT, v: a };
  }
  return extra + _exitCache.v;
}
function followZoom(dt) {
  if (_zoomMode !== "auto") { _zoomAuto = null; return mapView.getZoom(); }
  const v = _speed != null ? _speed : 0;
  _zoomFast = _zoomFast == null ? v : _zoomFast + (v - _zoomFast) * (1 - Math.exp(-dt / 4000));
  const target = zoomForSpeed(_zoomFast) + zoomAtTiltAndExit();
  if (_zoomAuto == null) _zoomAuto = mapView.getZoom() - _zoomExtra;
  const diff = target - _zoomAuto;
  if (!_zoomMoves && Math.abs(diff) > 0.25) _zoomMoves = true;
  if (_zoomMoves) {
    _zoomAuto += diff * (1 - Math.exp(-dt / 2500));
    if (Math.abs(target - _zoomAuto) < 0.03) _zoomMoves = false;
  }
  return Math.max(12, Math.min(19, _zoomAuto + _zoomExtra));
}
function followSegment(lat1, lon1, s1, t0, dur) {
  if (s1 != null && _followNow.s == null && TRIP && TRIP.geo) {
    const sn = snap([_followNow.lat, _followNow.lon], TRIP.geo);
    if (sn.afstand < 3) _followNow.s = sn.s;
  }
  const alongRoute = s1 != null && _followNow.s != null && Math.abs(s1 - _followNow.s) < 250;
  return { lat0: _followNow.lat, lon0: _followNow.lon, lat1, lon1, t0, dur,
    s0: alongRoute ? _followNow.s : null, s1: alongRoute ? s1 : null };
}
function newFollowTarget(lat, lon, angle, s) {
  const nowT = performance.now();
  if (s == null) s = null;
  const changed = !_followTarget || meter([_followTarget.lat, _followTarget.lon], [lat, lon]) > 0.5;
  _followTarget = { lat, lon, hoek: angle, s };
  if (!_followNow) { _followNow = { lat, lon, hoek: angle, s }; _followSeg = null; _followLastFix = nowT; return; }
  if (!changed) {
    if (!_followSeg && meter([_followNow.lat, _followNow.lon], [lat, lon]) > 0.5)
      _followSeg = followSegment(lat, lon, s, nowT, 600);
    return;
  }
  const dur = Math.max(400, Math.min(2000, _followLastFix ? nowT - _followLastFix : 1000));
  _followLastFix = nowT;
  if (meter([_followNow.lat, _followNow.lon], [lat, lon]) > 250) { _followNow.lat = lat; _followNow.lon = lon; _followNow.s = s; _followSeg = null; return; }
  _followSeg = followSegment(lat, lon, s, nowT, dur);
}
let _ownZoomUntil = 0;
function followMove(center, zTarget, dotEl) {
  if (mapView._animatingZoom) return;
  const zNow = mapView.getZoom();
  if (_zoomMode === "auto" && Math.abs(zTarget - zNow) >= 0.15) {
    _ownZoomUntil = performance.now() + 1000;
    mapView.setZoomAround(L.latLng(dotEl), Math.round(zTarget * 20) / 20, { animate: true });
    return;
  }
  mapView.setView(center, zNow, { animate: false });
}
function startFollowAnim() {
  if (_followAnim != null) return;
  _followFrameT = performance.now();
  const step = (tnu) => {
    _followAnim = null;
    if (!mapView || !followMode || !_followTarget || !_followNow) return;
    tnu = tnu || performance.now();
    const dt = Math.min(100, Math.max(0, tnu - _followFrameT)); _followFrameT = tnu;
    let isRunning = false;
    if (_followSeg) {
      const sg = _followSeg;
      if (sg.s0 != null) {
        const f = Math.min(1.15, (tnu - sg.t0) / sg.dur);
        const s = Math.max(0, sg.s0 + (sg.s1 - sg.s0) * f), p = pointOpS(s);
        _followNow.lat = p[0]; _followNow.lon = p[1]; _followNow.s = s;
        if (f >= 1.15) _followSeg = null; else isRunning = true;
      } else {
        const f = Math.min(1, (tnu - sg.t0) / sg.dur);
        _followNow.lat = sg.lat0 + (sg.lat1 - sg.lat0) * f;
        _followNow.lon = sg.lon0 + (sg.lon1 - sg.lon0) * f;
        _followNow.s = null;
        if (f >= 1) { _followNow.s = _followTarget ? _followTarget.s : null; _followSeg = null; } else isRunning = true;
      }
    }
    const ah = 1 - Math.exp(-dt / 350);
    _followNow.hoek = _angleTo(_followNow.hoek, _followTarget.hoek, ah);
    const z = followZoom(dt);
    const tilts = tiltStep(dt);
    const mpp = 156543.03392 * Math.cos(_followNow.lat * Math.PI / 180) / Math.pow(2, mapView.getZoom());
    const ahead = mpp * aheadPx();
    if (marker) marker.setLatLng([_followNow.lat, _followNow.lon]);
    followMove(pointFrom(_followNow.lat, _followNow.lon, _followNow.hoek, ahead), z, [_followNow.lat, _followNow.lon]);
    if (mapView.setBearing) { try { mapView.setBearing(-_followNow.hoek); } catch {} }
    const dh = Math.abs(((_followTarget.hoek - _followNow.hoek + 540) % 360) - 180);
    if (!isRunning && !tilts && dh < 0.3 && !_zoomMoves && !mapView._animatingZoom) { _followNow.hoek = _followTarget.hoek; return; }
    _followAnim = requestAnimationFrame(step);
  };
  _followAnim = requestAnimationFrame(step);
}
function aimAngle(s0) {
  const pA = pointOpS(s0);
  if (!pA) return null;
  const STEP = 5, THRESHOLD = 10;
  let prev = pA, firstSeg = null, end = pA;
  for (let d = STEP; d <= LOOK_AHEAD; d += STEP) {
    const p = pointOpS(s0 + d);
    if (!p || (p[0] === prev[0] && p[1] === prev[1])) break;
    const seg = course(prev, p);
    if (firstSeg == null) firstSeg = seg;
    else if (Math.abs(((seg - firstSeg + 540) % 360) - 180) > THRESHOLD) break;
    end = p; prev = p;
  }
  if (end[0] === pA[0] && end[1] === pA[1]) return null;
  return course(pA, end);
}
function dotOnRouteMargin(sn) { return Math.min(140, Math.max(50, 1.5 * (sn.nauw || 0))); }
function setMarker() {
  if (!lastSnap) return;
  setStreetNow();
  let lat = lastSnap.mLat, lon = lastSnap.mLon, sDot = null;
  const opRoute = !TRIP.enkelDoel && !lastSnap.offRoute && TRIP.pts && TRIP.pts.length > 1 && lastSnap.s != null
    && (lastSnap.afstand == null || lastSnap.afstand <= dotOnRouteMargin(lastSnap));
  if (opRoute) { const pt = pointOpS(lastSnap.s); lat = pt[0]; lon = pt[1]; sDot = lastSnap.s; }
  if (lat == null) { lat = lastSnap.lat; lon = lastSnap.lon; }
  if (lat == null) { const pt = pointOpS(lastSnap.s); lat = pt[0]; lon = pt[1]; }
  if (!marker) {
    marker = L.marker([lat, lon], { zIndexOffset: 1000, icon: L.divIcon({ className: "boordmarker", iconSize: [60, 60], iconAnchor: [30, 30], html: `<div class="bm"><div class="richt"><svg viewBox="0 0 24 24"><path d="M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z"/></svg></div></div>` }) }).addTo(mapView);
  } else if (!followMode) marker.setLatLng([lat, lon]);
  let angle = lastSnap.hoek || 0;
  if (!TRIP.enkelDoel && !lastSnap.offRoute && TRIP.pts && TRIP.pts.length > 1) {
    const h = aimAngle(lastSnap.s || 0);
    if (h != null) angle = h;
  }
  if (followMode) {
    const el = marker.getElement && marker.getElement();
    if (el) { const w = el.querySelector(".bm"); if (w) w.style.setProperty("--h", "0deg"); }
    newFollowTarget(lat, lon, angle, sDot);
    startFollowAnim();
  } else {
    const el = marker.getElement && marker.getElement();
    if (el) { const w = el.querySelector(".bm"); if (w) w.style.setProperty("--h", (angle || 0) + "deg"); }
  }
  if (TRIP.enkelDoel) { if (doneLayer) doneLayer.setLatLngs([]); return; }
  const sLat = lastSnap.lat != null ? lastSnap.lat : lat, sLon = lastSnap.lon != null ? lastSnap.lon : lon;
  const done = []; for (let i = 0; i < TRIP.pts.length; i++) { if (TRIP.geo.cum[i] <= lastSnap.s) done.push(TRIP.pts[i]); else break; }
  done.push([sLat, sLon]); doneLayer.setLatLngs(done);
}
function pointFrom(lat, lon, brg, dist) {
  const R = 6371000, br = brg * Math.PI / 180, dr = dist / R, la = lat * Math.PI / 180, lo = lon * Math.PI / 180;
  const la2 = Math.asin(Math.sin(la) * Math.cos(dr) + Math.cos(la) * Math.sin(dr) * Math.cos(br));
  const lo2 = lo + Math.atan2(Math.sin(br) * Math.sin(dr) * Math.cos(la), Math.cos(dr) - Math.sin(la) * Math.sin(la2));
  return [la2 * 180 / Math.PI, lo2 * 180 / Math.PI];
}
function pointOpS(s) {
  const pts = TRIP.pts, cum = TRIP.geo.cum;
  for (let i = 0; i < pts.length - 1; i++) if (cum[i + 1] >= s) { const f = (s - cum[i]) / ((cum[i + 1] - cum[i]) || 1); return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f]; }
  return pts[pts.length - 1];
}

let ROT = null, _rotBusy = false, _rotFor = null, _rotTrip = [];
const ROT_CIRCLE_MAX = 30;
function rotSkew(p) {
  const ds = [];
  for (let s = p.sIn; s <= p.sUit; s += 2) ds.push(meter(p.c, pointOpS(s)));
  const a = ds.findIndex(d => d <= p.ring + 5);
  if (a < 0) return true;
  let b = ds.length - 1; while (ds[b] > p.ring + 5) b--;
  let dMin = Infinity, dMax = 0;
  for (let k = a; k <= b; k++) { dMin = Math.min(dMin, ds[k]); dMax = Math.max(dMax, ds[k]); }
  return dMax > p.ring + 8 || dMin < p.ring * 0.5;
}
function drawPts() {
  const pts = TRIP.pts;
  if (!ROT || !TRIP.geo || pts.length < 3 || TRIP.opWeg) return pts;
  const only = rotPassages().filter(p => !p.mini && p.c && p.ring && p.ring <= ROT_CIRCLE_MAX);
  if (!only.length) return pts;
  const cum = TRIP.geo.cum, out = []; let i = 0, until = -1;
  for (const p of only) {
    if (p.sIn <= until) continue;
    if (!rotSkew(p)) continue;
    while (i < pts.length && cum[i] < p.sIn) out.push(pts[i++]);
    const pIn = pointOpS(p.sIn), pOut = pointOpS(p.sUit);
    const kx = 111320 * Math.cos(p.c[0] * Math.PI / 180), ky = 111320;
    const angle = q => Math.atan2((q[0] - p.c[0]) * ky, (q[1] - p.c[1]) * kx);
    let a1 = angle(pIn), a2 = angle(pOut);
    while (a2 <= a1 + 0.2) a2 += 2 * Math.PI;
    out.push(pIn);
    for (let a = a1; a <= a2 + 1e-9; a += Math.PI / 12)
      out.push([p.c[0] + Math.sin(a) * p.ring / ky, p.c[1] + Math.cos(a) * p.ring / kx]);
    out.push([p.c[0] + Math.sin(a2) * p.ring / ky, p.c[1] + Math.cos(a2) * p.ring / kx]);
    out.push(pOut);
    while (i < pts.length && cum[i] <= p.sUit) i++;
    until = p.sUit;
  }
  while (i < pts.length) out.push(pts[i++]);
  return out;
}
const BUS_BELOW = 66;
function aheadPx() {
  const v = $("kaartvlak"), H = $("kaart").clientHeight || mapView.getSize().y;
  const t = Math.min(BUS_BELOW, H * 0.4);
  if (v && v.classList.contains("kantel")) {
    const p = H * 1.7, a = _tiltAngle * Math.PI / 180;
    const d = t * p / (p * Math.cos(a) - t * Math.sin(a));
    return mapView.getSize().y / 2 - d;
  }
  return mapView.getSize().y / 2 - t;
}
function mapMpp() {
  const c = mapView.getCenter();
  return 156543.03392 * Math.cos(c.lat * Math.PI / 180) / Math.pow(2, mapView.getZoom());
}
function setLaneWidth() {
  if (!mapView) return;
  const mpp = mapMpp(), w = Math.max(8, Math.min(22, 7 / mpp));
  if (layer) layer.setStyle({ weight: w });
  if (randLayer) randLayer.setStyle({ weight: w + 3 });
  if (doneLayer) doneLayer.setStyle({ weight: w });
  if (arrowLayer) arrowLayer.eachLayer(l => {
    if (l._pijl === "rand") l.setStyle({ weight: w * .45 + 3 });
    else if (l._pijl === "steel") l.setStyle({ weight: w * .45 });
    else if (l._kop) {
      const { tip, hk } = l._kop, m = w * 1.1 * mpp;
      l.setLatLngs([pointFrom(tip[0], tip[1], hk - 90, m * .8), pointFrom(tip[0], tip[1], hk, m), pointFrom(tip[0], tip[1], hk + 90, m * .8)]);
    }
  });
}
function setTilt() {
  const v = $("kaartvlak"); if (!v || !mapView) return;
  const on = !!followMode;
  if (v.classList.contains("kantel") === on) return;
  v.classList.toggle("kantel", on);
  if (on) _tiltAngle = tiltTarget();
  setTiltTransform();
  mapView.invalidateSize({ animate: false });
}
const TILT_MIN = 30, TILT_MAX = 38;
let _tiltAngle = TILT_MIN;
function tiltTarget() { return TILT_MIN + (TILT_MAX - TILT_MIN) * Math.min(1, Math.max(0, (_speed || 0) / 30)); }
function setTiltTransform() {
  const v = $("kaartvlak"); if (!v) return;
  const h = $("kaart").clientHeight || 700;
  const on = v.classList.contains("kantel");
  v.style.transform = on ? `perspective(${Math.round(h * 1.7)}px) rotateX(${_tiltAngle.toFixed(1)}deg)` : "";
}
function tiltStep(dt) {
  const v = $("kaartvlak"); if (!v || !v.classList.contains("kantel")) return false;
  const target = tiltTarget(), old = _tiltAngle;
  _tiltAngle += (target - _tiltAngle) * (1 - Math.exp(-dt / 2500));
  if (Math.abs(target - _tiltAngle) < 0.1) _tiltAngle = target;
  if (Math.abs(_tiltAngle - old) > 0.02) setTiltTransform();
  return _tiltAngle !== target;
}
function drawArrows() {
  if (!mapView || !TRIP || TRIP.enkelDoel || !TRIP.geo || !TRIP.pts || TRIP.pts.length < 3) return;
  if (arrowLayer) mapView.removeLayer(arrowLayer);
  arrowLayer = L.layerGroup().addTo(mapView);
  const list = navList(0, 400);
  for (const r of list) {
    if (r.einde || r.at == null) continue;
    const s0 = Math.max(0, r.at - 35), s1 = Math.min(TRIP.geo.totaal, (r.rotonde && r.sUit != null ? r.sUit : r.at) + 16);
    const stem = [];
    for (let s = s0; s <= s1; s += 2) { const p = pointOpS(s); if (p) stem.push([p[0], p[1]]); }
    if (stem.length < 3) continue;
    const tip = stem[stem.length - 1], hk = course360(pointOpS(s1 - 5), tip);
    const top = pointFrom(tip[0], tip[1], hk, 13), l = pointFrom(tip[0], tip[1], hk - 90, 10), rr = pointFrom(tip[0], tip[1], hk + 90, 10);
    const head = [l, top, rr];
    const randL = L.polyline(stem, { color: "#0b2a5b", opacity: .6, weight: 8, lineCap: "butt", lineJoin: "round", interactive: false }); randL._pijl = "rand";
    const st = L.polyline(stem, { color: "#fff", opacity: 1, weight: 4, lineCap: "butt", lineJoin: "round", interactive: false }); st._pijl = "steel";
    const kp = L.polygon(head, { color: "#0b2a5b", weight: 2, opacity: .6, fillColor: "#fff", fillOpacity: 1, interactive: false }); kp._kop = { tip, hk };
    arrowLayer.addLayer(randL).addLayer(st).addLayer(kp);
  }
  setLaneWidth();
}
async function loadRot() {
  if (ROT || _rotBusy) return; _rotBusy = true;
  try { const d = await fetchData("/gtfs/rotondes.json"); ROT = { r: d.r || [], m: d.m || [] }; } catch {}
  if (ROT && layer && TRIP && !TRIP.enkelDoel) { const tp = drawPts(); layer.setLatLngs(tp); if (randLayer) randLayer.setLatLngs(tp); drawArrows(); }
  _rotBusy = false;
}
const rankText = n => n === 1 ? "1ste" : n + "de";
const course360 = (a, b) => (course(a, b) + 360) % 360;
function rotPassages() {
  if (!ROT || !TRIP || !TRIP.pts || TRIP.pts.length < 2 || !TRIP.geo) return [];
  if (_rotFor === TRIP) return _rotTrip;
  _rotFor = TRIP; _rotTrip = [];
  const pts = TRIP.pts, cum = TRIP.geo.cum, total = TRIP.geo.totaal;
  let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
  for (const p of pts) { la0 = Math.min(la0, p[0]); la1 = Math.max(la1, p[0]); lo0 = Math.min(lo0, p[1]); lo1 = Math.max(lo1, p[1]); }
  const m = 0.003, inside = (a, b) => a >= la0 - m && a <= la1 + m && b >= lo0 - m && b <= lo1 + m;
  const cand = [];
  for (const r of ROT.r) if (inside(r[0], r[1])) cand.push({ c: [r[0], r[1]], R: r[2] + 6, ring: r[2], hoeken: r[3], mini: false });
  for (const r of ROT.m) if (inside(r[0], r[1])) cand.push({ c: [r[0], r[1]], R: 12, hoeken: null, mini: true });
  for (const k of cand) {
    const RR = k.R + (k.mini ? 12 : 25);
    const runs = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const pr = projSeg(k.c, pts[i], pts[i + 1]);
      if (pr.d > RR) continue;
      const len = cum[i + 1] - cum[i];
      for (let x = 0; x <= len; x += 2) {
        const sx = cum[i] + x;
        const dd = meter(k.c, pointOpS(sx));
        if (dd > RR) continue;
        const r = runs[runs.length - 1];
        if (r && sx - r[1] <= 12) { r[1] = sx; r[2] = Math.min(r[2], dd); } else runs.push([sx, sx, dd]);
      }
    }
    for (const [sIn, sOut, dMin] of runs) {
      if (dMin > k.R) continue;
      if (sOut - sIn < 5) continue;
      const pIn = pointOpS(sIn), pOut = pointOpS(sOut);
      const kIn = course360(pointOpS(Math.max(0, sIn - 15)), pIn), kOut = course360(pOut, pointOpS(Math.min(total, sOut + 15)));
      const netValue = ((kOut - kIn + 540) % 360) - 180;
      const side = Math.abs(netValue) <= 35 ? "rechtdoor" : Math.abs(netValue) >= 150 ? "terug" : (netValue > 0 ? "rechts" : "links");
      let no = null;
      if (k.hoeken && k.hoeken.length >= 3) {
        const aIn = course360(k.c, pIn), aOut = course360(k.c, pOut);
        const d = ((aIn - aOut) % 360 + 360) % 360;
        no = k.hoeken.filter(a => { const o = ((aIn - a) % 360 + 360) % 360; return o > 20 && o <= d + 25; }).length || null;
      }
      _rotTrip.push({ sIn, sUit: sOut, nr: no, kant: side, mini: k.mini, c: k.c, ring: k.ring });
    }
  }
  _rotTrip.sort((a, b) => a.sIn - b.sIn);
  return _rotTrip;
}
function navInstruction(s, ver = 900) {
  const r = navInstructionRaw(s, ver);
  if (r && r.dist != null) r.at = s + r.dist;
  if (r && r.einde && TRIP && TRIP.geo) r.at = TRIP.geo.totaal;
  return r;
}
function navInstructionRaw(s, ver) {
  if (s == null || !TRIP || !TRIP.pts || TRIP.pts.length < 3) return null;
  const pts = TRIP.pts, cum = TRIP.geo.cum, total = TRIP.geo.totaal;
  if (total - s < 40) return { einde: true };
  if (!ROT) loadRot();
  const only = rotPassages();
  let rot = null;
  for (const p of only) { if (p.sUit < s) continue; rot = p; break; }
  if (rot && rot.sIn - 5 <= s) return { rotonde: true, dist: 0, kant: rot.kant, nr: rot.nr, mini: rot.mini, sUit: rot.sUit };
  const inRot = sx => only.some(p => sx >= p.sIn - 30 && sx <= p.sUit + 30);
  const latm = 111320, lonm = 111320 * Math.cos(pts[0][0] * Math.PI / 180);
  const xy = p => [p[1] * lonm, p[0] * latm];
  let ci = 0; for (let i = 0; i < cum.length - 1; i++) { if (cum[i + 1] > s) { ci = i; break; } ci = i; }
  let bend = null;
  for (let i = Math.max(1, ci + 1); i < pts.length - 1; i++) {
    if (rot && cum[i] > rot.sIn) break;
    if (ROT && inRot(cum[i])) continue;
    const opRoad = !!(TRIP.namen && TRIP.namen.length);
    const a = xy(opRoad ? pointOpS(Math.max(0, cum[i] - 12)) : pts[i - 1]), b = xy(pts[i]),
          c = xy(opRoad ? pointOpS(Math.min(total, cum[i] + 12)) : pts[i + 1]);
    const ix = b[0] - a[0], iy = b[1] - a[1], ox = c[0] - b[0], oy = c[1] - b[1];
    const login = Math.hypot(ix, iy), onl = Math.hypot(ox, oy);
    if (login < 4 || onl < 4) continue;
    const dot = (ix * ox + iy * oy) / (login * onl);
    const cross = ix * oy - iy * ox;
    const ang = Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI;
    const exit = !opRoad ? ang >= 32 : (ang >= 70 || (ang >= 35 && nameOp(cum[i] - 20) !== nameOp(cum[i] + 20)));
    if (exit) {
      const dist = Math.max(0, cum[i] - s);
      if (dist > ver) break;
      if (!ROT) {
        const sign0 = cross > 0 ? 1 : -1;
        const courseIn = Math.atan2(iy, ix) * 180 / Math.PI;
        let sum = 0, count = 0, latest = i, courseOut = Math.atan2(oy, ox) * 180 / Math.PI;
        for (let k = i; k < pts.length - 1; k++) {
          const pa = xy(pts[k - 1]), pb = xy(pts[k]), pc = xy(pts[k + 1]);
          const vx = pb[0] - pa[0], vy = pb[1] - pa[1], wx = pc[0] - pb[0], wy = pc[1] - pb[1];
          const vnl = Math.hypot(vx, vy), wnl = Math.hypot(wx, wy);
          if (wnl < 2) break;
          const cr = vx * wy - vy * wx;
          const a2 = Math.acos(Math.max(-1, Math.min(1, (vx * wx + vy * wy) / ((vnl || 1) * (wnl || 1))))) * 180 / Math.PI;
          if (a2 >= 12 && (cr > 0 ? 1 : -1) !== sign0) break;
          if (a2 >= 12) { sum += a2; count++; latest = k; courseOut = Math.atan2(wy, wx) * 180 / Math.PI; }
          if (cum[k] - cum[i] > 130) break;
        }
        const arc = cum[latest] - cum[i];
        const radius = sum > 0 ? arc / (sum * Math.PI / 180) : 1e9;
        if (count >= 2 && sum >= 60 && arc <= 130 && radius <= 45) {
          const netValue = ((courseOut - courseIn + 540) % 360) - 180;
          const side = Math.abs(netValue) < 30 ? "rechtdoor" : (netValue > 0 ? "links" : "rechts");
          return { rotonde: true, dist, kant: side };
        }
      }
      bend = { dist, kant: cross > 0 ? "links" : "rechts", scherp: ang >= 100 };
      break;
    }
  }
  if (bend) return bend;
  if (rot && rot.sIn - s <= ver) return { rotonde: true, dist: Math.max(0, rot.sIn - s), kant: rot.kant, nr: rot.nr, mini: rot.mini, sUit: rot.sUit };
  return { rechtdoor: true };
}
function navList(s, max = 25) {
  const out = []; let x = s;
  for (let k = 0; k < 80 && out.length < max; k++) {
    const r = navInstruction(x, 1e9); if (!r) break;
    if (r.rechtdoor || r.einde) { out.push({ einde: true, at: TRIP.geo.totaal }); break; }
    const prev = out[out.length - 1];
    if (!(prev && !prev.rotonde && !r.rotonde && prev.kant === r.kant && r.at - prev.at < 30)) out.push(r);
    x = r.rotonde ? (r.sUit != null ? r.sUit + 2 : r.at + 60) : r.at + 5;
  }
  return out;
}
function navIcon(i) {
  const st = 'fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"';
  const head = (pts) => `<polygon points="${pts}" fill="#fff" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/>`;
  let g = "";
  if (!i || i.einde) g = `<path d="M14 44 V6" ${st}/><path d="M14 8 H36 L31 15 L36 22 H14 Z" fill="#fff"/>`;
  else if (i.rotonde) {
    g = `<circle cx="24" cy="24" r="11" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="5"/><path d="M24 47 V35" ${st}/>`;
    if (i.kant === "rechts") g += `<path d="M24 35 A11 11 0 0 0 35 24 H39" ${st}/>` + head("38,16.5 47,24 38,31.5");
    else if (i.kant === "links") g += `<path d="M24 35 A11 11 0 1 0 13 24 H9" ${st}/>` + head("10,16.5 1,24 10,31.5");
    else if (i.kant === "terug") g += `<path d="M24 35 A11 11 0 1 0 16.2 31.8 L16.2 37" ${st}/>` + head("9,37 16.2,46.5 23.4,37");
    else g += `<path d="M24 35 A11 11 0 0 0 24 13 V11" ${st}/>` + head("16,11.5 24,1.5 32,11.5");
    if (i.nr) g += `<text x="24" y="28.5" text-anchor="middle" font-size="13" font-weight="800" fill="#fff" font-family="system-ui,sans-serif">${i.nr}</text>`;
  } else if (i.kant === "links" || i.kant === "rechts") {
    g = i.scherp ? `<path d="M16 46 V15 Q16 6 24 10 L33 24" ${st}/>` + head("40,20.5 39,35 26.4,28.9")
                 : `<path d="M14 46 V26 Q14 14 26 14 H34" ${st}/>` + head("33,5 44,14 33,23");
    if (i.kant === "links") g = `<g transform="translate(48 0) scale(-1 1)">${g}</g>`;
  } else g = `<path d="M24 46 V12" ${st}/>` + head("15,13 24,2 33,13");
  return `<svg viewBox="0 0 48 48" aria-hidden="true">${g}</svg>`;
}
function navText(i) {
  if (!i || i.einde) return "Einde rit";
  if (i.rotonde) {
    const nameStr = i.mini ? "Mini-rotonde" : "Rotonde";
    if (i.nr) return `${nameStr}, ${rankText(i.nr)} afslag`;
    return nameStr + ", " + (i.kant === "rechtdoor" ? "rechtdoor" : i.kant === "terug" ? "helemaal rond" : i.kant + " eraf");
  }
  return (i.scherp ? "Scherp " + i.kant : i.kant[0].toUpperCase() + i.kant.slice(1)) + "af";
}
const navDist = m => m < 20 ? "Nu" : m >= 1000 ? (m / 1000).toFixed(1).replace(".", ",") + " km" : Math.round(m / 10) * 10 + " m";
function setStreetNow() {
  const el = $("straatnu"); if (!el) return;
  const view = $("kaart").style.display === "block" && lastSnap && !lastSnap.offRoute && lastSnap.s != null;
  const n = view ? nameOp(lastSnap.s) : "";
  el.classList.toggle("aan", !!n);
  if (!n) el.dataset.n = "";
  if (!n || el.dataset.n === n) return;
  el.dataset.n = n;
  el.innerHTML = `<span>${esc(n)}</span>`;
  const sp = el.firstElementChild, sm = $("snelmeter");
  if (!sp || !sm) return;
  const free = sm.getBoundingClientRect().right - el.getBoundingClientRect().left + 8;
  const maxB = Math.max(130, el.clientWidth - 2 * free);
  sp.style.maxWidth = maxB + "px";
  let k = n;
  if (sp.scrollWidth > maxB) sp.textContent = k = k.replace(/steenweg\b/gi, "stwg.").replace(/straat\b/gi, "str.").replace(/laan\b/gi, "ln.");
  if (sp.scrollWidth > maxB) { const w = k.split(" "); if (w.length > 1) sp.textContent = w.slice(0, -1).map(x => /^[A-ZÀ-Ý]/.test(x) ? x[0] + "." : x).join(" ") + " " + w[w.length - 1]; }
  const left = el.clientWidth / 2 - sp.offsetWidth / 2;
  sp.style.transform = left < free ? `translateX(${Math.round(free - left)}px)` : "";
}
function nameOp(s) {
  let nameStr = "";
  for (const [s0, n] of (TRIP && TRIP.namen) || []) { if (s0 <= s) nameStr = n; else break; }
  return nameStr;
}
function navStreet(i) {
  if (!i || i.einde || !TRIP || !TRIP.namen || !TRIP.namen.length) return "";
  const s = (i.rotonde && i.sUit != null ? i.sUit : i.at) + 15;
  let nameStr = "";
  for (const [s0, n] of TRIP.namen) { if (s0 <= s) nameStr = n; else break; }
  return nameStr;
}
let _navStart = null;
const NAV_NEXT = 0;
function updateNavBanner(s) {
  const lane = $("navbaan");
  const mapVisible = $("kaart").style.display === "block";
  let instr = navInstruction(s);
  if (instr && instr.rechtdoor) instr = navList(s, 1)[0] || null;
  if (instr && instr.at != null && !instr.einde) instr.dist = Math.max(0, instr.at - s);
  if (!navOn || !mapVisible || !instr) { lane.classList.remove("aan"); _navStart = null; return; }
  const dist = instr.einde ? Math.max(0, TRIP.geo.totaal - s) : instr.dist;
  $("navpijl").innerHTML = navIcon(instr);
  $("navafst").textContent = navDist(dist);
  $("navtxt").textContent = navText(instr);
  $("navbij").textContent = navStreet(instr);
  if (!_navStart || Math.abs(_navStart.at - instr.at) > 3) _navStart = { at: instr.at, d0: Math.max(dist, 1) };
  $("navvoort").style.width = Math.round(Math.max(0, Math.min(1, 1 - dist / _navStart.d0)) * 100) + "%";
  let html = "";
  if (!instr.einde) {
    let previous = instr.at;
    for (const n of navList(instr.rotonde && instr.sUit != null ? instr.sUit + 2 : instr.at + 5, NAV_NEXT)) {
      html += `<div><span class="navico">${navIcon(n)}</span><b>${navDist(Math.max(20, n.at - previous))}</b><em>${navText(n)}</em></div>`;
      previous = n.at;
    }
  }
  $("navvolg").innerHTML = html;
  lane.classList.add("aan");
  if ($("navlijst").classList.contains("aan")) fillNavList(s);
}
function fillNavList(s) {
  const ul = $("navlijstul"), list = s == null ? [] : navList(s);
  ul.innerHTML = list.map((i, k) => {
    const str = navStreet(i).replace(/[<>&]/g, "");
    return `<li class="${k === 0 ? "eerst" : ""}"><span class="navico">${navIcon(i)}</span><div><span>${navText(i)}</span>${str ? `<small>${str}</small>` : ""}</div><b>${navDist(Math.max(0, i.at - s))}</b></li>`;
  }).join("") || `<li><div><span>Geen afslagen meer</span></div></li>`;
}
$("navlijst").onclick = (e) => { if (e.target === $("navlijst")) $("navlijst").classList.remove("aan"); };
$("navbaan").onclick = () => { if (!lastSnap) return; fillNavList(lastSnap.s); $("navlijst").classList.add("aan"); };
$("navlijstSluit").onclick = () => $("navlijst").classList.remove("aan");

const _blockYmd = s => { const d = String(s || "").replace(/\D/g, ""); return d.length >= 8 ? d.slice(0, 8) : ""; };
function blockActiveOp(o, day) {
  const from = _blockYmd(o.van), until = _blockYmd(o.tot);
  if (from && day && from > day) return false;
  if (until && day && until < day) return false;
  return true;
}
function fmtThat(ymd) { return ymd && ymd.length === 8 ? `${ymd.slice(6, 8)}/${ymd.slice(4, 6)}/${ymd.slice(0, 4)}` : ""; }
let _rwKey = null, _rwClose = false;
function _rwHide() { const el = $("routewaar"); if (el) el.classList.remove("aan"); }
function blockActiveForTrip(o, day, tripMin) {
  const parse = (s) => {
    const t = String(s || ""); const d = t.replace(/\D/g, "").slice(0, 8);
    if (d.length < 8) return null;
    const m = t.match(/[T ](\d{2}):(\d{2})/);
    return { d, min: m ? (+m[1] * 60 + +m[2]) : null };
  };
  const from = parse(o.van), until = parse(o.tot);
  if (from) { if (from.d > day) return false; if (from.d === day && from.min != null && tripMin != null && from.min > tripMin) return false; }
  if (until) { if (until.d < day) return false; if (until.d === day && until.min != null && tripMin != null && until.min < tripMin) return false; }
  return true;
}
async function checkRoute(row) {
  if (!row || !TRIP || !Array.isArray(TRIP.halten) || !TRIP.halten.length) { _rwHide(); return; }
  if (BLOCK_ID && BLOCK_ID.eigen) { _rwHide(); return; }
  const d0 = String(row[1] || "");
  if (!/^\d{3,}$/.test(d0)) { _rwHide(); return; }
  const key = `${BLOCK_ID ? BLOCK_ID.key : ""}|${TRIP_I}`;
  if (key !== _rwKey) { _rwKey = key; _rwClose = false; }
  const ent = d0[0], internal = d0.slice(1), day = BLOCK_ID ? BLOCK_ID.dag : "";
  const tripMin = _toMin(row[4]);
  let data = null;
  try {
    const r = await fetch(`/api/omleidingen?entiteit=${encodeURIComponent(ent)}&lijn=${encodeURIComponent(internal)}`, { credentials: "same-origin" });
    data = r.ok ? await r.json() : null;
  } catch { return; }
  if (key !== _rwKey) return;
  if (!data || !data.geclassificeerd) { _rwHide(); return; }
  const active = (data.omleidingen || []).filter(o => blockActiveForTrip(o, day, tripMin));
  if (!active.length) { _rwHide(); return; }
  const tripIds = new Set(TRIP.halten.map(h => h.id).filter(Boolean).map(String));
  if (!tripIds.size) { _rwHide(); return; }
  const hitStill = new Set(), replaceRoad = new Set();
  for (const o of active) {
    const stopList = o.haltes || [];
    const isRoad = h => h.soort ? h.soort === "weg" : h.opRoute;
    const stillServed = stopList.filter(h => isRoad(h) && h.nr != null && tripIds.has(String(h.nr)));
    const opLine = stopList.filter(h => h.opRoute && h.nr != null);
    if (!stopList.some(h => h.soort) && opLine.length >= 3 && stillServed.length * 2 < opLine.length) continue;
    stillServed.forEach(h => hitStill.add((h.naam || String(h.nr)).trim()));
    if (stillServed.length) {
      stopList.filter(h => !isRoad(h) && h.nr != null && !tripIds.has(String(h.nr))).forEach(h => replaceRoad.add((h.naam || String(h.nr)).trim()));
    }
  }
  if (!hitStill.size && !replaceRoad.size) { _rwHide(); return; }
  if (_rwClose) return;
  const line = lineNo(d0);
  let t = `<b>⚠️ Controleer de route van lijn ${esc(line)}.</b> Volgens de online omleidingsdata klopt deze rit mogelijk niet. `;
  if (hitStill.size) {
    const l = [...hitStill], m = l.length > 1;
    t += `Halte${m ? "s" : ""} ${l.map(esc).join(", ")} word${m ? "en" : "t"} vandaag volgens De Lijn <b>niet bediend</b>, maar staa${m ? "n" : "t"} nog op je route. `;
  }
  if (replaceRoad.size) {
    const l = [...replaceRoad], m = l.length > 1;
    t += `Tijdelijke vervanghalte${m ? "s" : ""} ${l.map(esc).join(", ")} ontbreek${m ? "en" : "t"} op je route. `;
  }
  $("rwTekst").innerHTML = t.trim();
  $("routewaar").classList.add("aan");
}

async function showDetour() {
  $("omlov").classList.add("aan");
  if (BLOCK_ID && BLOCK_ID.vrij) {
    $("omlTitel").innerHTML = IC.info + " Info bij deze route";
    const input = (t) => `<div style="background:#fff4c2;color:#3d2e00;border-radius:10px;padding:14px;font-size:18px;line-height:1.4;font-weight:600;white-space:pre-wrap;overflow-wrap:anywhere;margin-bottom:10px">${esc(t)}</div>`;
    const live = _liveLast && BLOCK_ID.routeId ? `<h4 style="margin:0 0 6px">${IC.bericht} Laatste bericht · ${new Date(_liveLast.t).toLocaleTimeString("nl-BE", { hour: "2-digit", minute: "2-digit" })}</h4>` + input(_liveLast.tekst) : "";
    $("omlInhoud").innerHTML = (live + (BLOCK_ID.info ? input(BLOCK_ID.info) : "")) || `<p class="hint">Geen extra info voor deze route.</p>`;
    return;
  }
  const row = BLOCK_ID && BLOCK_ID.ritten[TRIP_I];
  const line = row ? lineNo(row[1]) : "–";
  $("omlTitel").textContent = `Omleiding - lijn ${line}`;
  $("omlInhoud").innerHTML = `<p class="hint">Laden…</p>`;
  const d0 = String(row ? row[1] : "");
  if (!/^\d{3,}$/.test(d0)) { $("omlInhoud").innerHTML = `<p class="hint">Geen lijninfo voor deze rit.</p>`; return; }
  const ent = d0[0], internal = d0.slice(1);
  let block = [], data = null;
  try {
    const r = await fetch(`/api/omleidingen?entiteit=${encodeURIComponent(ent)}&lijn=${encodeURIComponent(internal)}`, { credentials: "same-origin" });
    data = r.ok ? await r.json() : null;
    block = (data && data.omleidingen) || [];
  } catch { $("omlInhoud").innerHTML = `<p class="fout">Kon de omleidingen niet ophalen.</p>`; return; }
  const day = BLOCK_ID ? BLOCK_ID.dag : "";
  const active = block.filter(o => blockActiveOp(o, day));
  const classified = data && data.geclassificeerd;
  const stopsRow = (items) => {
    const see = new Set(), out = [];
    for (const hh of items) { const n = (hh.naam || hh.nr || "").trim(); if (!n || see.has(n)) continue; see.add(n); out.push(n); }
    return out;
  };
  const stopBlock = (o) => {
    const everything = o.haltes || [];
    if (!everything.length) return "";
    if (!classified) {
      const n = stopsRow(everything);
      return n.length ? `<div class="omlhaltes betrokken"><span class="hl-lab">Betrokken haltes</span>${n.map(x => `<span class="hl-h">${esc(x)}</span>`).join("")}</div>` : "";
    }
    const road = h => h.soort ? h.soort === "weg" : h.opRoute;
    const driven = stopsRow(everything.filter(road));
    const ver = stopsRow(everything.filter(h => !road(h)));
    let b = "";
    if (driven.length) b += `<div class="omlhaltes geraakt"><span class="hl-lab">⛔ Geraakte haltes <span class="hl-sub">(mogelijk afgeschaft)</span></span>${driven.map(x => `<span class="hl-h">${esc(x)}</span>`).join("")}</div>`;
    if (ver.length) b += `<div class="omlhaltes vervang"><span class="hl-lab">➕ Vervang-/tijdelijke haltes</span>${ver.map(x => `<span class="hl-h">${esc(x)}</span>`).join("")}</div>`;
    return b;
  };
  let h;
  if (!active.length) {
    h = `<div class="omlstatus ok">✅ Route klopt - geen omleiding gemeld voor lijn ${esc(line)} op deze dag.</div>`;
  } else {
    h = `<div class="omlstatus waar">⚠️ Let op: ${active.length} omleiding${active.length > 1 ? "en" : ""} gemeld voor lijn ${esc(line)}. De route in de boordcomputer kan afwijken van wat je effectief rijdt.</div>`;
    h += `<div class="omllijst">` + active.map(o => {
      const per = (o.van || o.tot) ? `<div class="per">${o.van ? "van " + fmtThat(_blockYmd(o.van)) : ""}${o.tot ? " t.e.m. " + fmtThat(_blockYmd(o.tot)) : ""}</div>` : "";
      const red = o.reden ? `<div class="red">${esc(o.reden)}</div>` : "";
      return `<div class="omlkaart"><b>${esc(o.titel || "Omleiding")}</b>${per}${red}${stopBlock(o)}</div>`;
    }).join("") + `</div>`;
  }
  $("omlInhoud").innerHTML = h;
}

function menuOpen(mode) {
  if (mode === "tref") {
    $("menuLijst").style.display = "";
    $("menuActies").style.display = "none";
  } else {
    $("menuTitel").textContent = `Omloop ${esc(BLOCK_ID.key.split("-")[1] || BLOCK_ID.key)}`;
    $("menuLijst").innerHTML = ""; $("menuLijst").style.display = "none";
    $("menuActies").style.display = "";
  }
  $("menu").classList.add("aan");
}
function menuClose() { $("menu").classList.remove("aan"); }

$("omlzoek").onclick = searchOpNumber;
$("omlnr").addEventListener("keydown", e => { if (e.key === "Enter") searchOpNumber(); });
let _blockPrev = "";
$("omlnr").addEventListener("input", () => {
  const el = $("omlnr"), clear = el.value.length < _blockPrev.length;
  const d = el.value.replace(/\D/g, "").slice(0, 7);
  let v;
  if (d.length > 3) v = d.slice(0, 3) + "-" + d.slice(3);
  else if (d.length === 3 && !clear) v = d + "-";
  else v = d;
  if (v !== el.value) { el.value = v; try { el.selectionStart = el.selectionEnd = v.length; } catch {} }
  _blockPrev = v;
});
$("ververs").onclick = () => refreshData(false);
$("ovzlijst").addEventListener("click", e => {
  const l = e.target.closest("button[data-leeg]"); if (l) { startEmptyTrip(_emptyTrips[+l.dataset.leeg]); return; }
  const b = e.target.closest("button[data-riti]");
  if (b) ovwStartTrip(+b.dataset.riti);
});
function ovwStartTrip(i) { goToTrip(i, true).then(() => { if (BLOCK_ID && BLOCK_ID.vrij && BLOCK_ID.geenHaltes && TRIP) $("btnKaart").click(); }); }
$("ovzStart").onclick = () => ovwStartTrip(_ovwBest);
$("ovzTerug").onclick = () => { stopGps(); clearInterval(window._rt); clearInterval(window._pt); _rwHide(); show("setup"); freeShowLast(); freeLoadList(); };
$("menu").addEventListener("click", e => {
  const tr = e.target.closest("button[data-tref]"); if (tr) { startBlock(_hits[+tr.dataset.tref]); return; }
  const ri = e.target.closest("button[data-riti]"); if (ri) { menuClose(); goToTrip(+ri.dataset.riti, true); }
});
$("menuSluit").onclick = menuClose;
$("menuOverzicht").onclick = () => { menuClose(); showOverview(); };
$("menuTerug").onclick = () => { menuClose(); stopGps(); clearInterval(window._rt); clearInterval(window._pt); _rwHide(); show("setup"); freeShowLast(); freeLoadList(); };
$("btnLijst").onclick = () => { $("lijstwrap").style.display = ""; $("kaart").style.display = "none"; $("volgstrip").style.display = ""; $("navbaan").classList.remove("aan"); $("snelmeter").classList.remove("aan"); $("straatnu").classList.remove("aan"); $("btnLijst").setAttribute("aria-pressed", "true"); $("btnKaart").setAttribute("aria-pressed", "false"); };
$("btnKaart").onclick = () => { $("lijstwrap").style.display = "none"; $("kaart").style.display = "block"; $("volgstrip").style.display = "none"; $("snelmeter").classList.add("aan"); $("btnLijst").setAttribute("aria-pressed", "false"); $("btnKaart").setAttribute("aria-pressed", "true"); makeMap(); setTimeout(() => mapView && mapView.invalidateSize(), 60); if (lastSnap) { setMarker(); if (navOn) updateNavBanner(lastSnap.s); } };
function toNextFromList() {
  if (_emptyMode) { const v = _emptyFollow; _emptyMode = false; _emptyBusy = false; if (v != null) goToTrip(v, true); else showOverview(); return; }
  if (BLOCK_ID.pendel || TRIP_I + 1 < BLOCK_ID.ritten.length) { afterNextTrip(TRIP_I, nextTripIdx()); return; }
  toast("Dit is de laatste rit van de omloop.");
}
$("tl").addEventListener("click", e => {
  const li = e.target.closest("li[data-i]"); if (!li) return;
  const i = +li.dataset.i;
  if (connCan()) { showConn(i); return; }
  if (TRIP && i === TRIP.halten.length - 1) { toNextFromList(); return; }
  pickDepartureStop(i);
});

const NET_NAME = { delijn: "De Lijn", tec: "TEC", mivb: "MIVB", nmbs: "NMBS" };
let _connI = null, _connTimer = null, _connFollow = 0, _connList = [], _connDetail = false;
const connCan = () => !!(TRIP && BLOCK_ID && !BLOCK_ID.eigen && Array.isArray(TRIP.halten));
function connArrival(h) {
  const nowS = Math.floor(Date.now() / 1000);
  if (!h || h.min == null || BLOCK_ID.vrij) return nowS;
  const d = new Date(); d.setHours(0, 0, 0, 0);
  let t = d.getTime() / 1000 + (h.min + Math.max(0, _devMin || 0)) * 60;
  if (t < nowS - 43200) t += 86400;
  return Math.floor(Math.max(t, nowS));
}
function showConn(i) {
  const h = TRIP && TRIP.halten[i]; if (!h) return;
  _connI = i; _connDetail = false;
  $("aanslTitel").textContent = "Aansluitingen · " + h.naam;
  const latest = i === TRIP.halten.length - 1;
  $("aanslKnoppen").innerHTML = `<button class="knop grijs" data-a="terug" hidden>Terug</button>` +
    (latest ? `<button class="knop" data-a="volg">Volgende rit</button>` : "") +
    `<button class="knop${latest ? " grijs" : ""}" data-a="pos">Positie hier</button>` +
    `<button class="knop grijs" data-a="sluit">Sluiten</button>`;
  $("aanslInhoud").innerHTML = h.lat == null ? `<p class="hint">Deze halte heeft geen ligging, dus geen aansluitingen.</p>` : `<p class="hint">Laden…</p>`;
  $("aanslov").classList.add("aan");
  if (h.lat == null) return;
  loadConn();
  clearInterval(_connTimer);
  _connTimer = setInterval(() => { if ($("aanslov").classList.contains("aan")) loadConn(); else clearInterval(_connTimer); }, 30000);
}
let _tecHL = null, _tecAct = null, _tecActDay = "";
const _tecLine = new Map();
async function tecLarge(url) {
  const t = await fetch(url, { cache: "default" }).then(r => r.ok ? r.text() : null).catch(() => null);
  if (t == null) return null;
  let m; try { m = JSON.parse(t); } catch { return null; }
  if (m && typeof m.split === "number" && !m.id) {
    const b = url.slice(0, -5);
    const st = await Promise.all(Array.from({ length: m.split }, (_, i) => fetch(`${b}.s${i}.json`, { cache: "default" }).then(r => r.ok ? r.text() : "").catch(() => "")));
    try { return JSON.parse(st.join("")); } catch { return null; }
  }
  return m;
}
async function tecPlanned(names, fromS, untilS) {
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const day = `${d0.getFullYear()}${String(d0.getMonth() + 1).padStart(2, "0")}${String(d0.getDate()).padStart(2, "0")}`;
  if (!_tecHL) _tecHL = await fetch("/tec/halte-lijnen.json", { cache: "default" }).then(r => r.json()).catch(() => null);
  if (!_tecHL) return [];
  if (!_tecAct || _tecActDay !== day) {
    const a = await fetch("/tec/active.json", { cache: "no-cache" }).then(r => r.json()).catch(() => ({}));
    _tecAct = new Set(a.date === day ? (a.services || []) : Object.keys(a.next || {}).filter(k => a.next[k] === day)); _tecActDay = day;
  }
  const nameSet = new Set(names), mid = d0.getTime() / 1000;
  const idx = [...new Set(names.flatMap(n => _tecHL[n] || []))].slice(0, 40);
  const files = await Promise.all(idx.map(n => { if (!_tecLine.has(n)) _tecLine.set(n, tecLarge(`/tec/l/${n}.json`)); return _tecLine.get(n); }));
  const out = [], see = new Set();
  for (const lj of files) {
    if (!lj) continue;
    for (const dr of (lj.directions || [])) for (const v of (dr.variants || [])) {
      const ns = (v.stops || []).length; let si = -1;
      for (let i = 0; i < ns - 1; i++) if (nameSet.has(v.stops[i][0])) { si = i; break; }
      if (si < 0) continue;
      const stopT = _toMin(v.stops[si][3]), first = (v.stops || []).find(x => x[3]), base = first ? _toMin(first[3]) : null;
      if (stopT == null || base == null) continue;
      for (const dep of (v.deps || [])) {
        if (!_tecAct.has(v.svcs[dep[1]])) continue;
        const dm = _toMin(dep[0]); if (dm == null) continue;
        const t = mid + (stopT + dm - base) * 60;
        if (t < fromS || t > untilS) continue;
        const k = t + "|" + lj.short + "|" + v.head; if (see.has(k)) continue; see.add(k);
        const q = /Quai\s+(\S+)/i.exec(v.stops[si][0]);
        out.push({ net: "tec", lijn: lj.short || "", kleur: lj.color || "e2001a", tekst: lj.text || "ffffff", best: v.head || "", tijd: t, vertraging: null, perron: q ? q[1].replace(/^0+(?=\d)/, "") : "", halte: v.stops[si][0].replace(/\s*-\s*Quai.*$/i, ""), afst: null, geschrapt: false, _v: v, _dm: dm, _si: si });
      }
    }
  }
  return out;
}
function tecTogether(scheduled, live) {
  const free = live.map(x => ({ ...x, gepl: x.tijd - (x.vertraging || 0) }));
  for (const g of scheduled) {
    let best = null, bd = 181;
    for (const l of free) if (!l.op && String(l.lijn) === String(g.lijn)) { const dd = Math.abs(l.gepl - g.tijd); if (dd < bd) { bd = dd; best = l; } }
    if (best) { best.op = true; g.vertraging = best.vertraging; g.tijd = best.tijd; }
  }
  return scheduled.length ? scheduled : live;
}
function backButton(on) { $("aanslKnoppen").querySelectorAll("button[data-a]").forEach(k => { const a = k.dataset.a; if (a !== "sluit") k.hidden = a === "terug" ? !on : on; }); }
function backToList() { _connDetail = false; backButton(false); $("aanslInhoud").innerHTML = `<p class="hint">Laden…</p>`; loadConn(); }
function closeConn() { $("aanslov").classList.remove("aan"); clearInterval(_connTimer); _connDetail = false; }

const meterShort = (a, b, c, d) => Math.hypot((c - a) * 111320, (d - b) * 111320 * Math.cos(a * Math.PI / 180));
const _lbCache = {};
async function lineFiles(net) {
  if (net === "delijn") { await loadBase(); return LINE_FILES || {}; }
  if (!_lbCache[net]) _lbCache[net] = fetch(`/${net}/lijn-bestanden.json`, { cache: "default" }).then(r => r.json()).catch(() => ({}));
  return _lbCache[net];
}
const _lfCache = {};
function netLineFile(net, n) { if (net === "delijn") return lineFile(n); const k = net + "/" + n; if (!_lfCache[k]) _lfCache[k] = tecLarge(`/${net}/l/${n}.json`); return _lfCache[k]; }
function variantTimes(v, dep) {
  const dm = _toMin(dep[0]); if (dm == null) return null;
  const prof = v.profs && dep[2] != null ? v.profs[dep[2]] : null;
  if (prof && prof.length === v.stops.length) return prof.map(o => dm + o);
  const e = v.stops.find(x => x[3]); const base = e ? _toMin(e[3]) : null; if (base == null) return null;
  return v.stops.map(x => { const m = _toMin(x[3]); return m == null ? null : m + dm - base; });
}
async function searchTrip(x, h) {
  const d0 = new Date(); d0.setHours(0, 0, 0, 0); const mid = d0.getTime() / 1000;
  const planned = x.tijd - (x.vertraging || 0), win = x.net === "mivb" ? 360 : 180;
  if (x._v) { const tt = variantTimes(x._v, [String(Math.floor(x._dm / 60)).padStart(2, "0") + ":" + String(x._dm % 60).padStart(2, "0")]); return tt ? { v: x._v, tijden: tt, si: x._si, mid } : null; }
  const lb = await lineFiles(x.net);
  let keys = [];
  if (x.net === "delijn") { const ent = (x.d0 || "")[0] || "", rest = (x.d0 || "").slice(1); keys = [x.d0, ent + rest.padStart(3, "0"), ent + rest.replace(/^0+/, "").padStart(3, "0")]; }
  else if (x.net === "mivb") keys = [x.rid, x.lijn];
  const idx = [...new Set(keys.filter(k => k && lb[k]).flatMap(k => lb[k]))];
  const files = await Promise.all(idx.map(n => netLineFile(x.net, n)));
  const best = (x.best || "").toLowerCase();
  let choice = null, score = Infinity;
  for (const lj of files) if (lj) for (const dr of (lj.directions || [])) for (const v of (dr.variants || [])) {
    const st = v.stops || []; let si = -1, sd = 300;
    for (let i = 0; i < st.length - 1; i++) { const dd = meterShort(h.lat, h.lon, st[i][1], st[i][2]); if (dd < sd) { sd = dd; si = i; } }
    if (si < 0) continue;
    const head = (v.head || "").toLowerCase(), headPenalty = best && head && !(head.includes(best) || best.includes(head)) ? 240 : 0;
    for (const dep of (v.deps || [])) {
      const tt = variantTimes(v, dep); if (!tt || tt[si] == null) continue;
      let dt = Math.abs(mid + tt[si] * 60 - planned); dt = Math.min(dt, Math.abs(mid + tt[si] * 60 - 86400 - planned));
      if (dt > win) continue;
      const sc = dt + headPenalty + sd;
      if (sc < score) { score = sc; choice = { v, tijden: tt, si, mid }; }
    }
  }
  return choice;
}
async function showTrip(x) {
  const h = TRIP && TRIP.halten[_connI]; if (!h) return;
  _connDetail = true;
  const [bg, fg] = x.net === "delijn" && x.d0 && lineColor(x.d0) !== "#444" ? [lineColor(x.d0), lineText(x.d0)] : x.net === "delijn" ? ["#ffd800", "#000"] : ["#" + (x.kleur || "555"), "#" + (x.tekst || "fff")];
  const head = `<div class="rit-kop"><span class="ab" style="display:inline-block;padding:3px 7px;border-radius:6px;font-weight:700;background:${bg};color:${fg}">${esc(x.rit || x.lijn)}</span><span class="rk-t">${esc(x.best || "")}</span></div>`;
  $("aanslInhoud").innerHTML = head + `<p class="hint">Laden…</p>`;
  backButton(true);
  const hhmm = s => { const t = new Date(s * 1000); return String(t.getHours()).padStart(2, "0") + ":" + String(t.getMinutes()).padStart(2, "0"); };
  const nowS = Date.now() / 1000;
  let rows = null, explain = "";
  try {
    if (x.net === "nmbs") {
      const d = await fetch(`/api/treinrit?id=${encodeURIComponent(x.vid || "")}&t=${x.tijd}`, { credentials: "same-origin", cache: "no-store" }).then(r => r.json());
      if (d.fout) throw new Error(d.fout);
      const hn = (x.halte || "").toLowerCase();
      rows = (d.stops || []).map(s => ({ naam: s.naam, tijd: s.tijd, vertraging: s.vertraging, perron: s.perron === "?" ? "" : s.perron, weg: s.geschrapt, voorbij: s.weg || s.tijd + (s.vertraging || 0) < nowS - 30, hier: s.naam.toLowerCase() === hn }));
      explain = "Live van de NMBS.";
    } else {
      const k = await searchTrip(x, h);
      if (k) {
        const vt = x.vertraging || 0;
        rows = k.v.stops.map((s, i) => k.tijden[i] == null ? null : ({ naam: s[0], tijd: k.mid + k.tijden[i] * 60 + (k.mid + k.tijden[i] * 60 < x.tijd - (x.vertraging || 0) - 43200 ? 86400 : 0), vertraging: i >= k.si && Math.abs(vt) >= 60 ? vt : 0, perron: "", hier: i === k.si })).filter(Boolean);
        rows.forEach(r => { r.voorbij = r.tijd + r.vertraging < nowS - 30; });
        explain = "Volgens de dienstregeling" + (Math.abs(vt) >= 60 ? ", met de huidige vertraging vanaf deze halte." : ".");
      }
    }
  } catch (e) { rows = null; }
  if (!_connDetail) return;
  if (!rows || !rows.length) { $("aanslInhoud").innerHTML = head + `<p class="hint">De haltes van deze rit konden niet gevonden worden.</p>`; return; }
  $("aanslInhoud").innerHTML = head + `<p class="hint">${esc(explain)}</p>` + rows.map(r =>
    `<div class="rit-h${r.hier ? " hier" : ""}${r.voorbij ? " voorbij" : ""}${r.weg ? " weg" : ""}"><span class="rt">${hhmm(r.tijd)}${r.vertraging && Math.abs(r.vertraging) >= 60 ? `<span class="vt">${r.vertraging > 0 ? "+" : ""}${Math.round(r.vertraging / 60)} min</span>` : ""}</span>` +
    `<span class="rn">${esc(r.naam)}</span><span class="rp">${r.perron ? (x.net === "nmbs" ? "spoor " : "perron ") + esc(r.perron) : ""}</span></div>`).join("");
  const here = $("aanslInhoud").querySelector(".rit-h.hier"); if (here) here.scrollIntoView({ block: "center" });
}
$("aanslInhoud").addEventListener("click", e => {
  const r = e.target.closest(".aansl-rij[data-k]"); if (!r || _connDetail) return;
  const x = _connList[+r.dataset.k]; if (x) showTrip(x);
});
async function loadConn() {
  if (_connDetail) return;
  const i = _connI, h = TRIP && TRIP.halten[i]; if (!h || h.lat == null) return;
  const no = ++_connFollow, arrTime = connArrival(h);
  const q = new URLSearchParams({ lat: h.lat, lon: h.lon, naam: h.naam || "", halte: h.id || "", t: arrTime });
  let d;
  try { const r = await fetch("/api/aansluitingen?" + q, { credentials: "same-origin", cache: "no-store" }); d = await r.json(); if (!r.ok && !d.vertrek) throw new Error(d.fout || r.status); }
  catch (e) { if (no === _connFollow) $("aanslInhoud").innerHTML = `<p class="hint">Kon de aansluitingen niet laden. Controleer je verbinding.</p>`; return; }
  if (no !== _connFollow || i !== _connI) return;
  if (d.tecHaltes && d.tecHaltes.namen && d.tecHaltes.namen.length) {
    let gp = []; try { gp = await tecPlanned(d.tecHaltes.namen, arrTime - 900, arrTime + 3600); } catch {}
    if (no !== _connFollow || i !== _connI) return;
    gp.forEach(x => { x.afst = d.tecHaltes.afst; });
    const tec = tecTogether(gp, (d.vertrek || []).filter(x => x.net === "tec"));
    d.vertrek = (d.vertrek || []).filter(x => x.net !== "tec").concat(tec).sort((a, b) => a.tijd - b.tijd);
  }
  const row = BLOCK_ID && BLOCK_ID.ritten ? BLOCK_ID.ritten[TRIP_I] : null;
  const own = x => x.net === "delijn" && row && x.d0 === String(row[1] || "") && (x.best || "").toLowerCase() === String(TRIP.naar || "").toLowerCase();
  const list = (d.vertrek || []).filter(x => x.tijd >= arrTime - 60 && x.tijd <= arrTime + 3600 && !own(x)).slice(0, 40);
  const hhmm = s => { const t = new Date(s * 1000); return String(t.getHours()).padStart(2, "0") + ":" + String(t.getMinutes()).padStart(2, "0"); };
  const kl = x => {
    if (x.net === "delijn" && x.d0) { const c = lineColor(x.d0); if (c !== "#444") return [c, lineText(x.d0)]; return ["#ffd800", "#000"]; }
    return ["#" + (x.kleur || "555"), "#" + (x.tekst || "fff")];
  };
  _connList = list;
  let html = list.map((x, k) => {
    const margin = Math.round((x.tijd - arrTime) / 60), [bg, fg] = kl(x);
    const planned = x.tijd - (x.vertraging != null && Math.abs(x.vertraging) >= 60 ? x.vertraging : 0);
    const vt = x.vertraging != null && Math.abs(x.vertraging) >= 60 ? ` <span class="vt">${x.vertraging > 0 ? "+" : ""}${Math.round(x.vertraging / 60)}</span>` : "";
    const sub = [NET_NAME[x.net] || x.net, x.perron ? (x.net === "nmbs" ? "spoor " : "perron ") + x.perron : "", x.net !== "delijn" && x.halte ? x.halte : "", x.afst ? x.afst + " m" : ""].filter(Boolean).join(" · ");
    const cls = x.geschrapt ? " weg" : margin < 2 ? " krap" : "";
    return `<div class="aansl-rij${cls}" data-k="${k}"><span class="at">${x.geschrapt ? "<s>" + hhmm(planned) + "</s>" : hhmm(planned)}${vt}</span>` +
      `<span class="ab" style="background:${bg};color:${fg}">${esc(x.lijn)}</span>` +
      `<span class="an">${esc(x.best || (x.geschrapt ? "" : "richting onbekend"))}${x.geschrapt ? " · afgeschaft" : ""}<small>${esc(sub)}</small></span>` +
      `<span class="am"><b>${margin <= 0 ? "meteen" : margin + " min"}</b>na aankomst</span></div>`;
  }).join("");
  if (!list.length) html = `<p class="hint">Geen vertrekken gevonden binnen een uur na je aankomst (${hhmm(arrTime)}).</p>`;
  else html = `<p class="hint">Je komt hier aan rond ${hhmm(arrTime)}. Ververst elke 30 s.</p>` + html;
  const road = Object.keys(d.fouten || {}).map(k => NET_NAME[k] || k);
  if (road.length) html += `<p class="hint">Niet bereikbaar: ${esc(road.join(", "))}.</p>`;
  if (list.length) html += `<p class="hint">Tik op een vertrek voor alle haltes van die rit.</p>`;
  if (_connDetail) return;
  $("aanslInhoud").innerHTML = html;
}
$("aanslov").addEventListener("click", e => { if (e.target === $("aanslov")) closeConn(); });
$("aanslKnoppen").addEventListener("click", e => {
  const b = e.target.closest("button[data-a]"); if (!b) return;
  const a = b.dataset.a;
  if (a === "terug") { backToList(); return; }
  const i = _connI; closeConn();
  if (a === "volg") toNextFromList(); else if (a === "pos") pickDepartureStop(i);
});
$("btnMenu").onclick = () => menuOpen("rit");
function reportScreenshot(file) {
  return new Promise((res) => {
    if (!file) { res(null); return; }
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        const max = 1280, sch = Math.min(1, max / Math.max(img.width, img.height));
        const w = Math.round(img.width * sch), h = Math.round(img.height * sch);
        const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
        cv.getContext("2d").drawImage(img, 0, 0, w, h);
        try { res(cv.toDataURL("image/jpeg", 0.7)); } catch { res(null); }
      };
      img.onerror = () => res(null);
      img.src = fr.result;
    };
    fr.onerror = () => res(null);
    fr.readAsDataURL(file);
  });
}
async function reportSend() {
  const labelText = $("meldTekst").value.trim();
  const st = $("meldStatus");
  if (!labelText) { st.style.color = "#c0392b"; st.textContent = "Schrijf eerst een beschrijving."; return; }
  st.style.color = ""; st.textContent = "Bezig met verzenden…";
  let shot = null;
  try { shot = await reportScreenshot($("meldShot").files[0]); } catch {}
  try {
    const r = await fetch("/api/melden", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ soort: $("meldSoort").value, tekst: labelText, screenshot: shot, pagina: "boordcomputer " + location.pathname, ua: navigator.userAgent }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.ok) { st.style.color = "#2d7d46"; st.textContent = "Bedankt! Je melding is verzonden."; $("meldTekst").value = ""; $("meldShot").value = ""; setTimeout(() => $("meldov").classList.remove("aan"), 1500); }
    else { st.style.color = "#c0392b"; st.textContent = d.fout || "Verzenden mislukt."; }
  } catch (e) { st.style.color = "#c0392b"; st.textContent = "Kon de server niet bereiken."; }
}
$("menuMelden").onclick = () => { menuClose(); $("meldStatus").textContent = ""; $("meldov").classList.add("aan"); };
$("meldSluit").onclick = () => $("meldov").classList.remove("aan");
$("meldVerzend").onclick = reportSend;
$("btnOml").onclick = showDetour;
$("rwSluit").onclick = () => { _rwClose = true; _rwHide(); };
$("omlSluit").onclick = () => $("omlov").classList.remove("aan");
$("scoreSluit").onclick = () => { clearTimeout(window._scoreT); $("scoreov").classList.remove("aan"); };
$("omlov").addEventListener("click", e => { if (e.target === $("omlov")) $("omlov").classList.remove("aan"); });
$("pauzeStart").onclick = () => startDrive();
$("pauzeMenu").onclick = () => menuOpen("rit");

let FLASH = null, _flashBusy = false, _flashLayer = null, _flashMid = null;
let _flashChoice = "aan";
try { _flashChoice = localStorage.getItem("lk-boord-flits") || "aan"; } catch {}
const _flashPrev = new Map();
let _flashTC = null;
let _tcEnd = null;
const FLASH_SVG = `<svg viewBox="0 0 24 24"><path d="M9 4 7.2 6H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3.2L15 4zm3 4.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zm0 2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"/></svg>`;
async function loadFlash() {
  if (FLASH || _flashBusy) return; _flashBusy = true;
  try {
    const d = await fetchData("/gtfs/flitspalen.json");
    FLASH = { p: (d.p || []).map((x, i) => ({ id: "p" + i, lat: x[0], lon: x[1], max: x[2] || 0, rood: x[3] === "r", richt: x[4] ?? null })),
              tc: (d.tc || []).map((x, i) => ({ id: "t" + i, van: x[0], tot: x[1], max: x[2] || 0, naam: x[3] || "Trajectcontrole" })),
              tz: (d.tz || []).map((x, i) => { const st = x[3] || []; const a = st.flat();
                return { id: "z" + i, weg: x[0] || "", gem: x[1] || "", max: x[2] || 0, st,
                  bb: [Math.min(...a.map(q => q[0])), Math.min(...a.map(q => q[1])), Math.max(...a.map(q => q[0])), Math.max(...a.map(q => q[1]))] }; }).filter(z => z.st.length) };
  } catch { FLASH = { p: [], tc: [], tz: [] }; }
  _flashBusy = false;
}
function flashPos() {
  const s = lastSnap;
  if (s && s.mLat != null) return [s.mLat, s.mLon];
  if (simOn && s && s.lat != null) return [s.lat, s.lon];
  return lastPos || null;
}
function flashIcon(kl, content) { return L.divIcon({ className: "fpmk", iconSize: [26, 26], iconAnchor: [13, 13], html: `<div class="${kl}">${content}</div>` }); }
function drawFlash(pos) {
  if (!mapView) return;
  if (_flashChoice === "uit") { if (_flashLayer) { mapView.removeLayer(_flashLayer); _flashLayer = null; } return; }
  if (_flashLayer && _flashMid && meter(_flashMid, pos) < 1500) return;
  if (_flashLayer) mapView.removeLayer(_flashLayer);
  _flashLayer = L.layerGroup(); _flashMid = pos; _flashMk = {};
  for (const c of FLASH.p) if (meter(pos, [c.lat, c.lon]) < 6000)
    _flashLayer.addLayer(_flashMk[c.id] = L.marker([c.lat, c.lon], { icon: flashIcon(c.rood ? "r" : "", FLASH_SVG), interactive: false, keyboard: false }));
  for (const t of FLASH.tc) for (const [pt, lbl, k] of [[t.van, "TC", t.id + "v"], [t.tot, "■", t.id + "e"]]) if (meter(pos, pt) < 6000)
    _flashLayer.addLayer(_flashMk[k] = L.marker(pt, { icon: flashIcon("tc", lbl), interactive: false, keyboard: false }));
  for (const z of FLASH.tz) if (pos[0] > z.bb[0] - 0.06 && pos[0] < z.bb[2] + 0.06 && pos[1] > z.bb[1] - 0.09 && pos[1] < z.bb[3] + 0.09)
    _flashLayer.addLayer(L.polyline(z.st, { color: "#1d4ed8", weight: 7, opacity: .3, interactive: false }));
  _flashLayer.addTo(mapView);
  const a = _flashCut; _flashCut = null; markFlash(a);
}
let _flashMk = {}, _flashCut = null;
function markFlash(k) {
  if (k === _flashCut) return;
  const assign = (key, on) => { const el = key && _flashMk[key] && _flashMk[key].getElement(); if (!el) return;
    el.classList.toggle("knipt", on); const d = el.firstElementChild; if (d) d.classList.toggle("knip", on); };
  assign(_flashCut, false); assign(k, true); _flashCut = k;
}
function angleDiff(a, b) { const d = Math.abs(((a - b) % 360 + 360) % 360); return d > 180 ? 360 - d : d; }
let _flashKey = null, _flashToo = false;
let _beepChoice = "aan", _beepAC = null;
try { _beepChoice = localStorage.getItem("lk-boord-piep") || "aan"; } catch {}
function beepAC() {
  try { if (!_beepAC) _beepAC = new (window.AudioContext || window.webkitAudioContext)();
    if (_beepAC.state === "suspended") _beepAC.resume(); } catch {}
  return _beepAC;
}
["pointerdown", "touchend", "keydown"].forEach(ev => document.addEventListener(ev, beepAC, { passive: true }));
function beep(display, test) {
  if (_beepChoice === "uit" && !test) return;
  const ac = beepAC(); if (!ac) return;
  try {
    let t = ac.currentTime + 0.02;
    for (const [f, d] of display) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = "sine"; o.frequency.value = f; o.connect(g); g.connect(ac.destination);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.start(t); o.stop(t + d + 0.02); t += d + 0.09;
    }
  } catch {}
}
const BEEP_NEW = [[660, 0.22], [660, 0.22]], BEEP_TOO = [[880, 0.18], [880, 0.18], [880, 0.18]];
function flashAttention(keyName, max, tc) {
  const rand = $("flitsrand"), m = $("meldFlits");
  if (keyName && keyName !== _flashKey) {
    for (const el of [rand, m]) { el.classList.remove("nieuw"); void el.offsetWidth; el.classList.add("nieuw"); }
    try { navigator.vibrate && navigator.vibrate([250, 120, 250]); } catch {}
    if (!/^Einde/.test(keyName)) beep(BEEP_NEW);
  }
  _flashKey = keyName;
  const too = !!keyName && !!max && ((_speed != null && Math.round(_speed) > max) || (!!tc && tc.gem != null && tc.gem > max));
  rand.classList.toggle("te", too);
  if (too && !_flashToo) beep(BEEP_TOO);
  _flashToo = too;
  if (!keyName) rand.classList.remove("nieuw");
}
function showFlashNotice(title, sub, max, tc) {
  const m = $("meldFlits"); const on = !!title;
  flashAttention(on ? title.replace(/ (over|nu)\b.*$/, "") + "|" + (max || "") : null, max, tc);
  m.classList.toggle("tc", !!tc); $("rij").classList.toggle("tcaan", !!(on && tc));
  if (tc) {
    $("tcVul").style.height = Math.round(Math.max(0, Math.min(1, tc.deel)) * 100) + "%";
    const too = tc.max && tc.gem != null && tc.gem > tc.max;
    $("tcInfo").innerHTML = (tc.gem != null ? `Gemiddeld <b class="${too ? "te" : ""}">${tc.gem}</b> km/u` : "Gemiddeld –")
      + (tc.rest != null ? ` · einde over ${kmText(tc.rest)}` : "");
  }
  if (on) { $("meldFlitsT").textContent = title; $("meldFlitsS").textContent = sub ? " " + sub : ""; $("meldFlitsMax").textContent = max ? String(max) : ""; }
  m.classList.toggle("aan", on);
}
function flashCheck() {
  if (_flashChoice === "uit") { showFlashNotice(null); if (_flashLayer && mapView) { mapView.removeLayer(_flashLayer); _flashLayer = null; } return; }
  if (!FLASH) { loadFlash(); return; }
  const pos = flashPos(); if (!pos) { showFlashNotice(null); return; }
  drawFlash(pos);
  if (_flashChoice !== "aan") { markFlash(null); showFlashNotice(null); return; }
  const prior = (pt) => _moveAngle == null || angleDiff(course(pos, pt), _moveAngle) < 50;
  if (_flashTC) {
    const t = _flashTC.tc, dEnd = meter(pos, t.tot), lengthM = meter(t.van, t.tot);
    const step = meter(_flashTC.last, pos); if (step > 3) { _flashTC.afg += step; _flashTC.last = pos; }
    const sec = (Date.now() - _flashTC.t0) / 1000;
    const avg = (sec > 10 && _flashTC.afg > 50) ? Math.round(_flashTC.afg / sec * 3.6) : null;
    if (dEnd < 60) { _tcEnd = { gem: avg, max: t.max, tot: Date.now() + 15000 }; _flashTC = null; }
    else if (dEnd > lengthM + 3000) _flashTC = null;
    else { markFlash(t.id + "e"); showTC(t, avg, dEnd, _flashTC.afg); return; }
  }
  if (_tcEnd) {
    if (Date.now() < _tcEnd.tot) { showFlashNotice("Einde trajectcontrole", _tcEnd.max ? "Max. " + _tcEnd.max + " km/u" : "", _tcEnd.max, { deel: 1, gem: _tcEnd.gem, max: _tcEnd.max }); return; }
    _tcEnd = null;
  }
  let best = null;
  const look = (id, pt, kind, obj) => {
    const d = meter(pos, pt); const v = _flashPrev.get(id); _flashPrev.set(id, d);
    if (d > 400) { if (d > 2000) _flashPrev.delete(id); return; }
    if (kind === "tc" && d < 40) { _flashTC = { tc: obj, t0: Date.now(), afg: d, last: pos }; return; }
    const approaching = v == null ? true : d < v + 2;
    if (approaching && (d < 30 || prior(pt)) && (!best || d < best.d)) best = { d, soort: kind, obj };
  };
  const otherRoad = c => c.richt != null && _moveAngle != null && (x => Math.min(x, 180 - x) > 35)(angleDiff(c.richt, _moveAngle));
  for (const c of FLASH.p) if (Math.abs(c.lat - pos[0]) < 0.01 && Math.abs(c.lon - pos[1]) < 0.015 && !otherRoad(c)) look(c.id, [c.lat, c.lon], "p", c);
  for (const t of FLASH.tc) if (Math.abs(t.van[0] - pos[0]) < 0.01 && Math.abs(t.van[1] - pos[1]) < 0.015
    && (_moveAngle == null || angleDiff(course(t.van, t.tot), _moveAngle) < 70)) look(t.id, t.van, "tc", t);
  if (_flashTC) { markFlash(_flashTC.tc.id + "e"); showTC(_flashTC.tc, null, meter(pos, _flashTC.tc.tot), 0); return; }
  if (!best) {
    const z = inTCZone(pos);
    if (z) { markFlash(null); const mx = z.max || maxLimitFor() || 0;
      showFlashNotice("Trajectcontrole", [z.weg, z.gem].filter(Boolean).join(" · ") + (mx ? " · max. " + mx + " km/u" : ""), mx); return; }
    markFlash(null); showFlashNotice(null); return;
  }
  markFlash(best.soort === "tc" ? best.obj.id + "v" : best.obj.id);
  const o = best.obj, distance = best.d < 30 ? "nu" : "over " + Math.round(best.d / 10) * 10 + " m";
  if (best.soort === "tc") showFlashNotice("Trajectcontrole " + distance, o.max ? "Max. " + o.max + " km/u" : "", o.max);
  else showFlashNotice((o.rood ? "Roodlicht-/flitscamera " : "Flitspaal ") + distance, o.max ? "Max. " + o.max + " km/u" : "", o.max);
}
function inTCZone(pos) {
  for (const z of FLASH.tz || []) {
    if (pos[0] < z.bb[0] - 0.001 || pos[0] > z.bb[2] + 0.001 || pos[1] < z.bb[1] - 0.0015 || pos[1] > z.bb[3] + 0.0015) continue;
    for (const s of z.st) for (let i = 1; i < s.length; i++) {
      const a = s[i - 1], b = s[i];
      if (_tzDistance(pos, a, b) > 30) continue;
      if (_moveAngle == null) return z;
      const as = course(a, b), d = angleDiff(as, _moveAngle);
      if (Math.min(d, 180 - d) < 35) return z;
    }
  }
  return null;
}
function _tzDistance(p, a, b) {
  const kx = 111320 * Math.cos(p[0] * Math.PI / 180), ky = 111320;
  const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}
function showTC(t, avg, rest, derived) {
  showFlashNotice("Trajectcontrole", t.max ? "Max. " + t.max + " km/u" : "", t.max, { deel: derived / (derived + rest), gem: avg, max: t.max, rest });
}
const kmText = m => m >= 1000 ? (m / 1000).toFixed(1).replace(".", ",") + " km" : Math.round(m / 10) * 10 + " m";
$("zoomKeuze").value = _zoomMode;
$("zoomKeuze").onchange = () => {
  _zoomMode = $("zoomKeuze").value; _zoomAuto = null; _zoomExtra = 0;
  try { localStorage.setItem("lk-boord-zoom", _zoomMode); } catch {}
};
$("piepKeuze").value = _beepChoice;
$("piepKeuze").onchange = () => { _beepChoice = $("piepKeuze").value; try { localStorage.setItem("lk-boord-piep", _beepChoice); } catch {} };
$("piepTest").onclick = (e) => { e.preventDefault(); beep(BEEP_NEW, true); setTimeout(() => beep(BEEP_TOO, true), 800); };
$("flitsKeuze").value = _flashChoice;
$("flitsKeuze").onchange = () => {
  _flashChoice = $("flitsKeuze").value;
  try { localStorage.setItem("lk-boord-flits", _flashChoice); } catch {}
  _flashMid = null; if (_flashLayer && mapView) { mapView.removeLayer(_flashLayer); _flashLayer = null; }
  flashCheck();
};

let dark = false;
try { dark = localStorage.getItem("lk-boord-thema") === "donker"; } catch {}
function onlyThemeTo() {
  $("rij").classList.toggle("donker", dark);
  document.body.classList.toggle("donker", dark);
  document.documentElement.classList.toggle("donker", dark);
  setStatusColor();
  $("menuThema").querySelector("span").textContent = dark ? "Lichte modus" : "Donkere modus";
  colorRoute();
  const v = _bright[dark ? "donker" : "licht"];
  document.documentElement.style.setProperty("--kaartlicht", (dark ? 1.2 + v * 0.012 : 1 + v * 0.006).toFixed(2));
  const layer = $("dimlaag");
  layer.style.background = v < 0 ? "#000" : "#fff";
  layer.style.opacity = v < 0 ? (-v / 100).toFixed(2) : (dark ? (v * 0.003).toFixed(3) : 0);
  $("dimBalk").value = v; $("dimWaarde").textContent = (v > 0 ? "+" : "") + v;
}
const _bright = { donker: 0, licht: 0 };
try { for (const m of ["donker", "licht"]) { const x = parseInt(localStorage.getItem("lk-boord-helder-" + m) || "0", 10); _bright[m] = Math.max(-50, Math.min(50, x || 0)); } } catch {}
$("kaartStijl").value = _mapStyle;
$("kaartStijl").onchange = () => {
  _mapStyle = $("kaartStijl").value;
  try { localStorage.setItem("lk-boord-kaartstijl", _mapStyle); } catch {}
  if (mapView) { if (_tiles) mapView.removeLayer(_tiles); _tiles = tileLayer().addTo(mapView); }
};
$("dimBalk").oninput = () => {
  const m = dark ? "donker" : "licht";
  _bright[m] = +$("dimBalk").value;
  try { localStorage.setItem("lk-boord-helder-" + m, String(_bright[m])); } catch {}
  onlyThemeTo();
};
$("menuThema").onclick = () => {
  dark = !dark;
  try { localStorage.setItem("lk-boord-thema", dark ? "donker" : "licht"); } catch {}
  onlyThemeTo();
  menuClose();
};
onlyThemeTo();

function showIntro() { $("intro").classList.add("aan"); }
$("introOk").onclick = () => { $("intro").classList.remove("aan"); document.documentElement.classList.remove("linkstart"); try { sessionStorage.setItem("bp-intro", "1"); } catch {} };
$("introHer").onclick = e => { e.preventDefault(); showIntro(); };
$("menuInfo").onclick = () => { menuClose(); showIntro(); };

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("sw.js").catch(() => {}); });
}

let _instalEvent = null;
function alInstalled() { try { return window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true; } catch { return false; } }
function isIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); }
if (!alInstalled()) $("instalKnop").style.display = "";
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); _instalEvent = e; if (!alInstalled()) $("instalKnop").style.display = ""; });
window.addEventListener("appinstalled", () => { $("instalKnop").style.display = "none"; });
$("instalKnop").onclick = async () => {
  if (_instalEvent) {
    _instalEvent.prompt();
    const choice = await _instalEvent.userChoice.catch(() => ({}));
    _instalEvent = null;
    if (choice && choice.outcome === "accepted") $("instalKnop").style.display = "none";
    return;
  }
  $("instalStappen").innerHTML = isIOS()
    ? `<ol style="padding-left:20px;line-height:1.7;font-size:15px;margin:6px 0">
         <li>Tik onderaan in Safari op het <b>deel-icoon</b> (vierkantje met een pijl omhoog).</li>
         <li>Scrol en kies <b>"Zet op beginscherm"</b>.</li>
         <li>Tik rechtsboven op <b>Voeg toe</b>.</li>
       </ol>
       <p class="hint">Je krijgt dan een Buspilot-icoon op je startscherm en opent de boordcomputer voortaan als app (ook offline).</p>`
    : `<ol style="padding-left:20px;line-height:1.7;font-size:15px;margin:6px 0">
         <li>Open het menu van je browser (⋮ of ⋯).</li>
         <li>Kies <b>"App installeren"</b> of <b>"Toevoegen aan startscherm"</b>.</li>
       </ol>
       <p class="hint">Je opent Buspilot dan voortaan als app (ook offline).</p>`;
  $("instalhulp").classList.add("aan");
};
$("instalSluit").onclick = () => $("instalhulp").classList.remove("aan");
$("instalhulp").addEventListener("click", e => { if (e.target === $("instalhulp")) $("instalhulp").classList.remove("aan"); });

function freeOutGpx(labelText, fileName) {
  const doc = new DOMParser().parseFromString(labelText, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("Dit GPX-bestand kon niet gelezen worden.");
  let tp = [...doc.getElementsByTagName("trkpt")]; if (tp.length < 2) tp = [...doc.getElementsByTagName("rtept")];
  const pts = tp.map(t => [parseFloat(t.getAttribute("lat")), parseFloat(t.getAttribute("lon"))]).filter(p => isFinite(p[0]) && isFinite(p[1]));
  if (pts.length < 2) throw new Error("Geen route (track) gevonden in dit bestand.");
  const nm = doc.querySelector("trk > name") || doc.querySelector("metadata > name");
  const nameStr = (nm && nm.textContent.trim()) || String(fileName || "Route").replace(/\.gpx$/i, "");
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + meter(pts[i - 1], pts[i]));
  const place = (ll) => { let b = 0, bd = Infinity; pts.forEach((p, k) => { const d = meter(p, ll); if (d < bd) { bd = d; b = k; } }); return b; };
  let stopList = [...doc.getElementsByTagName("wpt")].map(w => {
    const ll = [parseFloat(w.getAttribute("lat")), parseFloat(w.getAttribute("lon"))];
    const n = w.getElementsByTagName("name")[0];
    return { naam: (n && n.textContent.trim()) || "Halte", ll, k: place(ll) };
  }).filter(h => isFinite(h.ll[0]) && isFinite(h.ll[1])).sort((a, b) => a.k - b.k);
  if (!stopList.length || meter(stopList[0].ll, pts[0]) > 60) stopList.unshift({ naam: "Start", ll: pts[0], k: 0 });
  else stopList[0].k = 0;
  const L = pts.length - 1;
  if (stopList.length < 2 || meter(stopList[stopList.length - 1].ll, pts[L]) > 60) stopList.push({ naam: "Einde", ll: pts[L], k: L });
  else stopList[stopList.length - 1].k = L;
  const hs = stopList.map((h, i) => {
    const vol = stopList[i + 1];
    const min = vol ? Math.max(1, Math.round((cum[vol.k] - cum[h.k]) / 1000 / 25 * 60)) : 0;
    return [h.naam, h.ll[0], h.ll[1], min];
  });
  const noStops = !doc.getElementsByTagName("wpt").length;
  return { naam: nameStr, haltes: hs, pts, km: cum[cum.length - 1] / 1000, geenHaltes: noStops };
}
function freeReversed(r) {
  const h = r.haltes.slice().reverse().map((x, i, a) => [x[0], x[1], x[2], i + 1 < a.length ? (a[i + 1][3] || 0) : 0]);
  return { naam: r.naam, haltes: h, pts: r.pts.slice().reverse(), km: r.km, geenHaltes: r.geenHaltes };
}
async function startFreeTrip(route) {
  const n = Math.ceil(nowT());
  const wd = new Date().getDay() || 7;
  const duration = r => r.haltes.reduce((s, h) => s + (h[3] || 0), 0);
  const rowEl = (r, keyName, label, t) => ["", label, r.haltes[0][0], r.haltes[r.haltes.length - 1][0], _fmtMin(t % 1440), _fmtMin((t + duration(r)) % 1440), [wd], r.km || 0, keyName];
  let routes, trips;
  if (route.pendel) {
    const outbound = route, back = route.terug || freeReversed(route);
    routes = { heen: { haltes: outbound.haltes, pts: outbound.pts }, terug: { haltes: back.haltes, pts: back.pts } };
    trips = [rowEl(outbound, "heen", "H", n), rowEl(back, "terug", "T", n + duration(outbound))];
  } else {
    routes = { vrij: { haltes: route.haltes, pts: route.pts } };
    trips = [rowEl(route, "vrij", "", n)];
  }
  BLOCK_ID = {
    afk: "vrij", key: route.naam, dag: todayYmd(), eigen: true, vrij: true, pendel: !!route.pendel, naam: route.naam,
    geenHaltes: !!route.geenHaltes, routes, busnr: "", busType: "", ritten: trips, info: String(route.info || "").trim(), routeId: route.id || "",
  };
  try { localStorage.setItem("vrijeRoute", JSON.stringify(route)); } catch {}
  let first = true; try { first = sessionStorage.getItem("bp-intro") !== "1"; } catch {}
  if (first) showIntro();
  showInfoOnce();
  startLiveMessage();
  if (route.pendel) { showOverview(); return; }
  await goToTrip(0, false);
  if (BLOCK_ID && BLOCK_ID.geenHaltes && TRIP) $("btnKaart").click();
}
function freeShowLast() {
  let r = null; try { r = JSON.parse(localStorage.getItem("vrijeRoute") || "null"); } catch {}
  const b = $("vrijLaatste");
  if (window._vrijEnkelLink) { b.style.display = "none"; return; }
  if (r && r.haltes && r.pts) { b.style.display = ""; b.textContent = `▶ Opnieuw rijden: ${r.naam}`; b.onclick = () => startFreeTrip(r); }
  else b.style.display = "none";
}
$("vrijKies").onclick = () => $("vrijGpx").click();
$("vrijGpx").onchange = async (e) => {
  const f = e.target.files && e.target.files[0]; e.target.value = "";
  if (!f) return;
  $("vrijFout").textContent = "";
  try { startFreeTrip(freeOutGpx(await f.text(), f.name)); }
  catch (er) { $("vrijFout").textContent = er.message || "Kon deze route niet openen."; }
};
freeShowLast();
async function freeLoadList() {
  const box = $("vrijLijst"); if (!box || window._vrijEnkelLink) return;
  let routes = [];
  try {
    const r = await fetch("/api/route", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actie: "lijst" }) });
    if (r.ok) routes = (await r.json()).routes || [];
  } catch {}
  if (window._vrijEnkelLink) return;
  box.innerHTML = routes.length
    ? `<p class="hint" style="margin:0 0 6px">Klaargezette routes:</p>` + routes.map(x =>
        `<button class="knop" data-route="${esc(x.id)}" style="width:100%;margin-bottom:8px;text-align:left">${x.pendel ? IC.wissel : IC.start} ${esc(x.naam)}${x.km ? ` <small style="opacity:.7">· ${String(x.km).replace(".", ",")} km</small>` : ""}</button>`).join("")
    : "";
}
function freeOutSaved(o) {
  const route = freeOutGpx(o.gpx); route.naam = o.naam; route.info = o.info || "";
  if (o.pendel) {
    route.pendel = true; if (o.gpxTerug) { route.terug = freeOutGpx(o.gpxTerug); route.terug.naam = o.naam; }
    const rename = (r, earliest, last) => { if (!r) return; const h = r.haltes;
      if (h[0][0] === "Start") h[0][0] = earliest; if (h[h.length - 1][0] === "Einde") h[h.length - 1][0] = last; };
    rename(route, "Beginpunt", "Keerpunt"); rename(route.terug, "Keerpunt", "Beginpunt");
  }
  return route;
}
async function freeStartSaved(id) {
  const r = await fetch("/api/route", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actie: "laad", id }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.route) throw new Error(d.fout || "Kon deze route niet laden.");
  const route = freeOutSaved(d.route); route.id = d.route.id || id;
  startFreeTrip(route);
}
$("vrijLijst").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-route]"); if (!b) return;
  $("vrijFout").textContent = ""; b.disabled = true;
  try { await freeStartSaved(b.dataset.route); }
  catch (er) { $("vrijFout").textContent = er.message || "Kon deze route niet laden."; }
  finally { b.disabled = false; }
});
try {
  const rid = new URLSearchParams(location.search).get("route");
  if (rid) { $("menuTerug").style.display = "none"; $("ovzTerug").style.display = "none"; }
  if (rid) setTimeout(() => freeStartSaved(rid).catch(er => { document.documentElement.classList.remove("linkstart"); $("vrijFout").textContent = er.message; $("vrijKaart").hidden = false; $("vrijKaart").scrollIntoView(); }), 0);
} catch {}
freeLoadList();
try {
  if (new URLSearchParams(location.search).get("vrij") === "1") {
    const g = localStorage.getItem("vrijeGpx"); localStorage.removeItem("vrijeGpx");
    const r = g ? freeOutGpx(g) : JSON.parse(localStorage.getItem("vrijeRoute") || "null");
    if (r && r.haltes && r.pts) setTimeout(() => startFreeTrip(r), 0);
  }
} catch {}

let OWN_NETWORKS = [];
const _ownProj = {};
function ownFillDays() {
  const sel = $("eigdag"); const nowT = new Date(); const opts = [];
  for (let i = -1; i < 7; i++) {
    const d = new Date(nowT.getFullYear(), nowT.getMonth(), nowT.getDate() + i);
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
    opts.push(`<option value="${ymd}">${esc(dayLabel(ymd))}</option>`);
  }
  sel.innerHTML = opts.join(""); sel.value = todayYmd();
}
async function ownFillBlocks() {
  const id = $("eignet").value, day = $("eigdag").value, sel = $("eigoml");
  sel.innerHTML = ""; $("zoekfout").textContent = "";
  if (!id) return;
  try {
    if (!_ownProj[id]) {
      const r = await (await fetch("/api/net", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actie: "publiek-laad", id }) })).json();
      if (!r.net) { $("zoekfout").textContent = r.fout || "Net niet gevonden."; return; }
      _ownProj[id] = (r.net.projectie && r.net.projectie.omlopen) || {};
    }
    const wd = new Date(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8)).getDay() || 7;
    const block = Object.keys(_ownProj[id]).filter(k => (_ownProj[id][k] || []).some(r => Array.isArray(r[6]) && r[6].includes(wd)))
      .sort((a, b) => a.localeCompare(b, "nl", { numeric: true }));
    sel.innerHTML = block.length ? block.map(k => `<option value="${esc(k)}">${esc(k)}</option>`).join("") : `<option value="">Geen omlopen op deze dag</option>`;
    try { const v = localStorage.getItem("eigoml/" + id); if (v && block.includes(v)) sel.value = v; } catch {}
  } catch { $("zoekfout").textContent = "Kon de omlopen niet laden."; }
}
async function ownInit() {
  document.title = "Boordcomputer · Eigennet";
  $("delijnKaart").hidden = true; $("versieRij").style.display = "none"; $("eigKaart").hidden = false;
  $("eigKaart").appendChild($("zoekfout"));
  $("voettekst").textContent = "Eigennet · zelf geplande netten";
  $("brontekst").textContent = "Dienstregeling: zelf geplande netten (net-bouwer).";
  $("onaftekst").textContent = "Onafhankelijk project - niet verbonden aan, noch goedgekeurd door een vervoermaatschappij.";
  $("gateTekst").textContent = "Log eerst in om je omloop te openen.";
  $("privtekst").textContent = "Je locatie wordt gebruikt om je positie op de route te tonen. Vul je bij een omloop een busnummer in, dan wordt je positie tijdens die rit gedeeld op de live kaart en de halteborden van het net. Bij een route zonder dienstregeling wordt niets doorgestuurd.";
  $("gateLink").href = "/login?terug=/boord/";
  $("eignet").onchange = () => { try { localStorage.setItem("eignet", $("eignet").value); } catch {} ownFillBlocks(); };
  $("eigdag").onchange = ownFillBlocks;
  $("eigOpen").onclick = () => {
    const id = $("eignet").value, k = $("eigoml").value;
    if (!id || !k) { $("zoekfout").textContent = "Kies een net en een omloop."; return; }
    try { localStorage.setItem("eigoml/" + id, k); } catch {}
    startOwnBlock(id, k, $("eigdag").value);
  };
  try {
    const me = await fetch("/api/me", { cache: "no-store" }).then(r => r.json()).catch(() => ({}));
    if (me && me.nodig && !me.ingelogd) {
      $("eigKaart").hidden = true;
      const m = document.createElement("div"); m.className = "kaartje";
      m.innerHTML = `<h2>Omloop kiezen</h2><p class="hint" style="margin:0">Voor de omlopen van de netten moet je <a href="/login?terug=/boord/" style="color:inherit">inloggen</a>. Een route zonder dienstregeling open je zonder account via de link die je kreeg.</p>`;
      $("eigKaart").after(m);
      if (!new URLSearchParams(location.search).get("route")) $("vrijKaart").hidden = true;
      else {
        window._vrijEnkelLink = true;
        $("vrijKies").style.display = "none"; freeShowLast();
        $("vrijKaart").querySelector("p.hint").style.display = "none";
        $("vrijLijst").innerHTML = `<button class="knop" data-route="${esc(new URLSearchParams(location.search).get("route"))}" style="width:100%">${IC.start} Route opnieuw starten</button>`;
      }
      return;
    }
  } catch {}
  ownFillDays();
  const p = new URLSearchParams(location.search);
  try {
    const r = await (await fetch("/api/net", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actie: "publiek-lijst" }) })).json();
    OWN_NETWORKS = (r.nets || []).filter(n => n.heeftProjectie);
    if (r.fout) $("zoekfout").textContent = r.fout;
  } catch { $("zoekfout").textContent = "Kon de netten niet laden."; }
  $("eignet").innerHTML = OWN_NETWORKS.length ? OWN_NETWORKS.map(n => `<option value="${esc(n.id)}">${esc(n.naam || "Eigen net")}</option>`).join("") : `<option value="">Nog geen netten met omlopen</option>`;
  let chosen = (p.get("eigen") || "").trim();
  if (!chosen) { try { chosen = localStorage.getItem("eignet") || ""; } catch {} }
  if (chosen && OWN_NETWORKS.some(n => n.id === chosen)) $("eignet").value = chosen;
  const day = (p.get("dag") || "").trim();
  if (day && [...$("eigdag").options].some(o => o.value === day)) $("eigdag").value = day;
  await ownFillBlocks();
  const ownId = (p.get("eigen") || "").trim(), o = (p.get("omloop") || "").trim();
  if (ownId && o) await startOwnBlock(ownId, o, day);
}

(async function init() {
  if (OWN_MODE) { await ownInit(); return; }
  try {
    const me = await fetch("/api/me", { cache: "no-store" }).then(r => r.json()).catch(() => ({}));
    if (me && me.nodig && !me.ingelogd) { $("gate").classList.add("aan"); }
  } catch {}
  try {
    const ownId = (new URLSearchParams(location.search).get("eigen") || "").trim();
    if (ownId) { const p = new URLSearchParams(location.search); await startOwnBlock(ownId, (p.get("omloop") || "").trim(), (p.get("dag") || "").trim()); return; }
  } catch {}
  try {
    await loadBase();
    SERVER_FEED = await serverFeed();
    if (!LOADED_FEED || (SERVER_FEED && SERVER_FEED !== LOADED_FEED)) await refreshData(true);
    fillDays(); showVersion();
    try {
      const p = new URLSearchParams(location.search);
      const o = (p.get("omloop") || "").trim();
      if (o) {
        const day = (p.get("dag") || "").trim();
        if (day && [...$("omldag").options].some(op => op.value === day)) $("omldag").value = day;
        _autoAbbr = (p.get("afk") || "").trim() || null;
        $("omlnr").value = o;
        searchOpNumber();
      }
    } catch {}
  }
  catch (e) { $("zoekfout").textContent = "Kon de dienstregeling niet laden: " + e.message; }
})();
