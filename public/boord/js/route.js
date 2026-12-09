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
  _blockReady = false; _endBusy = false; _stillSince = null;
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
