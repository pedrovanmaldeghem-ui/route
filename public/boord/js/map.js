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
  calmRenderer(doneLayer);
  drawArrows();
  setTilt();
  setLaneWidth();
  watchMapSize();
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
let _zoomBusy = false, _zoomEndT = 0, _zoomEndTimer = null;
function followMove(center, zTarget) {
  if (mapView._animatingZoom) return;
  const zNow = mapView.getZoom();
  if (_zoomMode === "auto" && Math.abs(zTarget - zNow) >= 0.01 && typeof mapView._move === "function") {
    const t = performance.now();
    _ownZoomUntil = t + 600;
    mapView._move(L.latLng(center), zTarget, { pinch: true, round: false });
    _zoomBusy = true;
    if (t - _zoomEndT > 500) { _zoomEndT = t; mapView._moveEnd(true); }
    clearTimeout(_zoomEndTimer);
    _zoomEndTimer = setTimeout(() => { if (_zoomBusy && mapView) { _zoomBusy = false; _zoomEndT = performance.now(); mapView._moveEnd(true); } }, 300);
    return;
  }
  if (_zoomBusy) { _zoomBusy = false; _zoomEndT = performance.now(); mapView._moveEnd(true); }
  mapView.setView(center, zNow, { animate: false });
}
// De paarse routelijn is een groot, gekanteld SVG-vlak. Leaflet (met leaflet-rotate)
// tekent dat volledig opnieuw na elke verschuiving ("moveend") en elke draai
// ("rotate"), tijdens het volgen dus bij elk beeld. Op een gsm raakt de GPU daar niet
// mee rond en verdwijnt een stuk van de lijn even (knipperen). De kaart zelf schuift
// en draait nog elk beeld mee; alleen het hertekenen van de lijn gebeurt minder vaak:
// om de 400 ms, of sneller zodra de kaart 3 graden gedraaid is (bochten).
function calmRenderer(lyr) {
  const r = lyr && mapView.getRenderer && mapView.getRenderer(lyr);
  if (!r || r._rustig || typeof r._update !== "function") return;
  r._rustig = true;
  const brg = () => (mapView && mapView.getBearing ? mapView.getBearing() : 0);
  let t0 = 0, b0 = brg(), tm = null;
  const upd = () => { clearTimeout(tm); tm = null; if (!r._map) return; t0 = performance.now(); b0 = brg(); r._update(); };
  const maybe = () => {
    const dt = performance.now() - t0, db = Math.abs(((brg() - b0) % 360 + 540) % 360 - 180);
    if (dt >= 400 || (dt >= 60 && db >= 3)) upd();
    else if (!tm) tm = setTimeout(upd, 400 - dt);
  };
  mapView.off("moveend", r._update, r);
  mapView.off("rotate", r._update, r);
  mapView.on("moveend rotate", maybe);
}
// Weergave van de kaart tijdens het volgen. Standaard is de kaart plat ("licht"):
// die loopt op elke gsm vlot (60 beelden per seconde, zoals de versie van oktober).
// De gekantelde 3D-kaart kost veel meer rekenwerk. Kiest de chauffeur "auto", dan
// krijgt hij 3D, maar haalt de gsm 4 seconden lang geen 20 beelden per seconde,
// dan gaat de kaart vanzelf plat. Dat onthouden we 14 dagen.
const LICHT_KEY = "bp-licht", WEERGAVE_KEY = "bp-weergave";
let _weergave = "licht", _licht = true;
try {
  _weergave = localStorage.getItem(WEERGAVE_KEY) || "licht";
  const v = +localStorage.getItem(LICHT_KEY);
  _licht = _weergave === "licht" || (_weergave === "auto" && v > 0 && Date.now() - v < 14 * 864e5);
} catch {}
let _fpsLast = 0, _fpsEma = 0, _fpsSlowMs = 0;
function watchFps(tnu) {
  const raw = _fpsLast ? tnu - _fpsLast : 0; _fpsLast = tnu;
  if (_licht || _weergave !== "auto" || !raw || raw > 500) return;
  _fpsEma = _fpsEma ? _fpsEma + (raw - _fpsEma) * 0.08 : raw;
  _fpsSlowMs = _fpsEma > 50 ? _fpsSlowMs + raw : 0;
  if (_fpsSlowMs > 4000) setLight(true, true);
}
function setLight(on, auto) {
  if (_licht === on) return;
  _licht = on;
  _fpsSlowMs = 0; _fpsEma = 0;
  try { if (on && auto) localStorage.setItem(LICHT_KEY, String(Date.now())); else if (!on) localStorage.removeItem(LICHT_KEY); } catch {}
  setTilt();
  if (on && auto && typeof toast === "function") toast("Kaart staat nu plat: deze gsm heeft het moeilijk met de 3D-kaart. Aanpassen kan via Meer > Weergave.");
}
function setWeergave(w) {
  _weergave = w;
  try { localStorage.setItem(WEERGAVE_KEY, w); } catch {}
  setLight(w === "licht", false);
}
function startFollowAnim() {
  if (_followAnim != null) return;
  _followFrameT = performance.now();
  const step = (tnu) => {
    _followAnim = null;
    if (!mapView || !followMode || !_followTarget || !_followNow) return;
    tnu = tnu || performance.now();
    watchFps(tnu);
    // Zuinig: hooguit ~30 keer per seconde de kaart verschuiven. Aan 50 km/u schuift de
    // kaart dan minder dan 1 pixel per stap, dus het blijft er even vlot uitzien, maar de
    // gsm (GPU) moet maar half zoveel beelden maken en wordt minder warm.
    if (tnu - _followFrameT < 30) { _followAnim = requestAnimationFrame(step); return; }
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
    followMove(pointFrom(_followNow.lat, _followNow.lon, _followNow.hoek, ahead), z);
    if (mapView.setBearing) {
      const db = Math.abs(((-_followNow.hoek - mapView.getBearing()) % 360 + 540) % 360 - 180);
      if (db >= 0.1) { try { mapView.setBearing(-_followNow.hoek); } catch {} }
    }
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
// Als het kaartvak van hoogte verandert (bv. de trajectcontrole- of flitsmelding
// verschijnt of verdwijnt bovenaan), moet de kaart dat weten. Anders rekent ze met
// de oude hoogte en zakt het volg-pijltje onder de rand van het scherm.
let _sizeObs = null, _sizeH = 0, _sizeW = 0;
function watchMapSize() {
  if (_sizeObs || typeof ResizeObserver !== "function") return;
  _sizeObs = new ResizeObserver(() => {
    const k = $("kaart"), h = k.clientHeight, w = k.clientWidth;
    if (!h || !w || (h === _sizeH && w === _sizeW)) return;
    _sizeH = h; _sizeW = w;
    onMapResize();
  });
  _sizeObs.observe($("kaart"));
}
function onMapResize() {
  if (!mapView) return;
  setTiltTransform();
  mapView.invalidateSize({ animate: false, pan: false });
  if (followMode && _followNow && !mapView._animatingZoom) {
    const ahead = mapMpp() * aheadPx();
    mapView.setView(pointFrom(_followNow.lat, _followNow.lon, _followNow.hoek, ahead), mapView.getZoom(), { animate: false });
  } else if (followMode && lastSnap) setMarker();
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
  const on = !!followMode && !_licht;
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
// Welke afslag van de rotonde. rotondes.json kent per tak de hoek op 12 m en 30 m buiten de
// ring: daarmee vinden we langs welke tak de bus oprijdt en langs welke hij afrijdt, ook als
// de lijn vlak bij de ring de bocht afsnijdt (in Nederbrakel leek zo de oprit al de afrit en
// werd het "4de afslag" i.p.v. de 1ste). Daarna tellen we in tegenwijzerzin de afritten.
function rotAfslagNr(k, sIn, sOut) {
  const T = k.takken, ring = k.ring || k.R;
  const hv = (x, y) => Math.abs(((x - y + 540) % 360) - 180), ccw = (a, b) => ((a - b) % 360 + 360) % 360;
  const voor = d => { let x = sIn; for (let y = sIn; y <= sOut; y += 2) { if (meter(k.c, pointOpS(y)) <= ring + 6) break; x = y; }
    for (let y = x; y >= Math.max(0, sIn - 80); y -= 2) if (meter(k.c, pointOpS(y)) >= d) return course360(k.c, pointOpS(y));
    return course360(k.c, pointOpS(Math.max(0, sIn - 80))); };
  const na = d => { let x = sOut; for (let y = sOut; y >= sIn; y -= 2) { if (meter(k.c, pointOpS(y)) <= ring + 6) break; x = y; }
    const eind = Math.min(TRIP.geo.totaal, sOut + 80);
    for (let y = x; y <= eind; y += 2) if (meter(k.c, pointOpS(y)) >= d) return course360(k.c, pointOpS(y));
    return course360(k.c, pointOpS(eind)); };
  const bi = [voor(ring + 12), voor(ring + 30)], bo = [na(ring + 12), na(ring + 30)];
  const kies = (vlag, b) => { let best = null;
    for (const t of T) if (t[3] & vlag) { const kost = hv(t[1], b[0]) + hv(t[2], b[1]); if (!best || kost < best.kost) best = { kost, h: t[0] }; }
    return best; };
  const op = kies(1, bi), af = kies(2, bo);
  if (!op || !af) return null;
  const uit = [...new Set(T.filter(t => t[3] & 2).map(t => t[0]))];
  if (op.h === af.h) return uit.length;
  return uit.filter(h => h !== op.h && ccw(op.h, h) > 0 && ccw(op.h, h) <= ccw(op.h, af.h)).length || null;
}
function rotPassages() {
  if (!ROT || !TRIP || !TRIP.pts || TRIP.pts.length < 2 || !TRIP.geo) return [];
  if (_rotFor === TRIP) return _rotTrip;
  _rotFor = TRIP; _rotTrip = [];
  const pts = TRIP.pts, cum = TRIP.geo.cum, total = TRIP.geo.totaal;
  let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
  for (const p of pts) { la0 = Math.min(la0, p[0]); la1 = Math.max(la1, p[0]); lo0 = Math.min(lo0, p[1]); lo1 = Math.max(lo1, p[1]); }
  const m = 0.003, inside = (a, b) => a >= la0 - m && a <= la1 + m && b >= lo0 - m && b <= lo1 + m;
  const cand = [];
  for (const r of ROT.r) if (inside(r[0], r[1])) cand.push({ c: [r[0], r[1]], R: r[2] + 6, ring: r[2], hoeken: r[3], takken: r[4], mini: false });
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
      if (k.takken && k.takken.length >= 2) no = rotAfslagNr(k, sIn, sOut);
      else if (k.hoeken && k.hoeken.length >= 3) {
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
