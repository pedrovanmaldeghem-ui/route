(function () {
  'use strict';

  var BROUTER_URL = 'https://brouter.de/brouter';
  var BROUTER_PROFILE = 'car-fast';
  var BUS_PROFILE_URL = '/routetekenaar/bus.brf';
  var OVERPASS_URLS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
  var START_VIEW = [51.0357, 3.7106];
  var START_ZOOM = 16;

  var map = L.map('rt-map', { doubleClickZoom: false }).setView(START_VIEW, START_ZOOM);
  var OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-bijdragers';
  var layers = {
    'Standaard': L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: OSM_ATTR }),
    'Openbaar vervoer (ÖPNVKarte)': L.tileLayer('https://tile.memomaps.de/tilegen/{z}/{x}/{y}.png', { maxZoom: 18, attribution: OSM_ATTR + ', kaart <a href="https://memomaps.de/">memomaps.de</a>' }),
    'Fietskaart (CyclOSM)': L.tileLayer('https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png', { maxZoom: 20, subdomains: 'abc', attribution: OSM_ATTR + ', stijl <a href="https://www.cyclosm.org/">CyclOSM</a>' }),
    'Humanitair': L.tileLayer('https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', { maxZoom: 19, subdomains: 'abc', attribution: OSM_ATTR + ', stijl <a href="https://www.hotosm.org/">HOT</a>' }),
    'Luchtfoto': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Luchtfoto &copy; Esri, Maxar, Earthstar Geographics' })
  };
  var layerName = 'Standaard';
  try { var saved = localStorage.getItem('rt-laag'); if (saved && layers[saved]) layerName = saved; } catch (e) {}
  layers[layerName].addTo(map);
  L.control.layers(layers, null, { position: 'topright', collapsed: true }).addTo(map);
  map.on('baselayerchange', function (e) { try { localStorage.setItem('rt-laag', e.name); } catch (er) {} });

  var points = [];
  var mode = 'route';
  var reqCounter = 0;

  var STYLE = {
    route:   { color: '#1d4ed8', weight: 5, opacity: 0.85 },
    line:    { color: '#ea580c', weight: 5, opacity: 0.9, dashArray: '8 6' },
    busnet:  { color: '#7c3aed', weight: 5, opacity: 0.85 },
    loading: { color: '#9aa5b1', weight: 4, opacity: 0.8, dashArray: '2 6' }
  };

  function el(id) { return document.getElementById(id); }

  function setMode(m) {
    mode = m;
    el('rt-mode-route').classList.toggle('rt-active', m === 'route');
    el('rt-mode-line').classList.toggle('rt-active', m === 'line');
    el('rt-mode-busnet').classList.toggle('rt-active', m === 'busnet');
  }

  var BUSNET_URL = '/busnet/';
  var bnIdx = null, bnTiles = {};
  function bnIndex() {
    if (!bnIdx) bnIdx = fetch(BUSNET_URL + 'index.json').then(function (r) { return r.json(); })
      .then(function (d) { d.set = {}; d.tegels.forEach(function (k) { d.set[k] = true; }); return d; })
      .catch(function (e) { bnIdx = null; throw e; });
    return bnIdx;
  }
  function bnTile(key) {
    if (!bnTiles[key]) bnTiles[key] = fetch(BUSNET_URL + key + '.json').then(function (r) { return r.ok ? r.json() : { l: [] }; })
      .then(function (d) {
        return d.l.map(function (f) {
          var la = f[0], lo = f[1], out = [[la / 1e5, lo / 1e5]];
          for (var i = 2; i < f.length; i += 2) { la += f[i]; lo += f[i + 1]; out.push([la / 1e5, lo / 1e5]); }
          return out;
        });
      }).catch(function () { delete bnTiles[key]; return []; });
    return bnTiles[key];
  }
  function bnLines(z, w, n, o) {
    return bnIndex().then(function (idx) {
      var T = idx.tegel, keys = [];
      for (var tx = Math.floor(z / T); tx <= Math.floor(n / T); tx++)
        for (var ty = Math.floor(w / T); ty <= Math.floor(o / T); ty++)
          if (idx.set[tx + '_' + ty]) keys.push(tx + '_' + ty);
      if (keys.length > 60) throw new Error('Te groot gebied voor buslijnen volgen. Zet meer tussenpunten.');
      return Promise.all(keys.map(bnTile));
    }).then(function (lists) { return [].concat.apply([], lists); });
  }
  function bnMeter(a, b) {
    var k = Math.cos((a[0] + b[0]) * Math.PI / 360);
    return Math.hypot((b[0] - a[0]) * 111320, (b[1] - a[1]) * 111320 * k);
  }
  function bnProj(p, a, b) {
    var k = Math.cos(p[0] * Math.PI / 180);
    var ax = a[1] * k, ay = a[0], bx = b[1] * k, by = b[0], px = p[1] * k, py = p[0];
    var dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    var t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
    var q = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    return { t: t, d: bnMeter(p, q), q: q };
  }
  var BN_TOUCH = 12, BN_TRANSFER = 25, BN_SNAP = 60;
  function busnetRoute(a, b) {
    var A = [a.lat, a.lng], B = [b.lat, b.lng];
    var margin = Math.max(0.01, 0.4 * Math.max(Math.abs(A[0] - B[0]), Math.abs(A[1] - B[1])));
    return bnLines(Math.min(A[0], B[0]) - margin, Math.min(A[1], B[1]) - margin * 1.6,
                    Math.max(A[0], B[0]) + margin, Math.max(A[1], B[1]) + margin * 1.6).then(function (lines) {
      var id = {}, pos = [], adj = [];
      function node(p) {
        var k = Math.round(p[0] * 1e5) + ',' + Math.round(p[1] * 1e5);
        if (id[k] === undefined) { id[k] = pos.length; pos.push(p); adj.push([]); }
        return id[k];
      }
      function rand(u, v, cost, via) { adj[u].push(via ? [v, cost, via] : [v, cost]); }
      var seg = [];
      lines.forEach(function (l) {
        for (var i = 0; i < l.length - 1; i++) {
          var u = node(l[i]), v = node(l[i + 1]);
          if (u === v) continue;
          rand(u, v, bnMeter(l[i], l[i + 1]));
          seg.push([u, v]);
        }
      });
      if (!seg.length) throw new Error('Geen buslijnen in de buurt.');
      var CELL = 0.00025, grid = {};
      function cell(la, lo) { return Math.floor(la / CELL) + ':' + Math.floor(lo / (CELL * 1.6)); }
      seg.forEach(function (s, si) {
        var p = pos[s[0]], q = pos[s[1]], n = Math.max(1, Math.ceil(bnMeter(p, q) / 20)), seen = {};
        for (var j = 0; j <= n; j++) {
          var c = cell(p[0] + (q[0] - p[0]) * j / n, p[1] + (q[1] - p[1]) * j / n);
          if (!seen[c]) { seen[c] = 1; (grid[c] = grid[c] || []).push(si); }
        }
      });
      function piecesAt(p) {
        var la = Math.floor(p[0] / CELL), lo = Math.floor(p[1] / (CELL * 1.6)), result = {}, list = [];
        for (var x = -1; x <= 1; x++) for (var y = -1; y <= 1; y++) {
          (grid[(la + x) + ':' + (lo + y)] || []).forEach(function (si) { if (!result[si]) { result[si] = 1; list.push(si); } });
        }
        return list;
      }
      var nOrig = pos.length;
      for (var u = 0; u < nOrig; u++) {
        piecesAt(pos[u]).forEach(function (si) {
          var s = seg[si]; if (s[0] === u || s[1] === u) return;
          var pr = bnProj(pos[u], pos[s[0]], pos[s[1]]);
          if (pr.d > BN_TOUCH) return;
          rand(u, s[1], pr.d + bnMeter(pr.q, pos[s[1]]) + BN_TRANSFER, pr.q);
          rand(s[0], u, bnMeter(pos[s[0]], pr.q) + pr.d + BN_TRANSFER, pr.q);
        });
      }
      function at(p) {
        var list = [], best = Infinity;
        seg.forEach(function (s) { var pr = bnProj(p, pos[s[0]], pos[s[1]]); pr.s = s; list.push(pr); if (pr.d < best) best = pr.d; });
        if (best > BN_SNAP) return [];
        return list.filter(function (pr) { return pr.d <= Math.min(BN_SNAP, best + 20); });
      }
      var kA = at(A), kB = at(B);
      if (!kA.length || !kB.length) throw new Error('Geen buslijn binnen ' + BN_SNAP + ' m van het ' + (!kA.length ? 'vorige' : 'nieuwe') + ' punt.');
      var source = pos.length; pos.push(A); adj.push([]);
      var target = pos.length; pos.push(B); adj.push([]);
      kA.forEach(function (pr) { rand(source, pr.s[1], pr.d + bnMeter(pr.q, pos[pr.s[1]]), pr.q); });
      kB.forEach(function (pr) { rand(pr.s[0], target, bnMeter(pos[pr.s[0]], pr.q) + pr.d, pr.q); });
      kA.forEach(function (pa) { kB.forEach(function (pb) {
        if (pa.s === pb.s && pa.t <= pb.t) { var m = pos.length; pos.push(pb.q); adj.push([]); rand(source, m, pa.d + bnMeter(pa.q, pb.q), pa.q); rand(m, target, pb.d); }
      }); });
      var dist = new Float64Array(pos.length).fill(Infinity), previous = new Int32Array(pos.length).fill(-1), via = [];
      var heap = [[0, source]]; dist[source] = 0;
      function push(x) { heap.push(x); var i = heap.length - 1; while (i > 0) { var j = (i - 1) >> 1; if (heap[j][0] <= heap[i][0]) break; var t = heap[i]; heap[i] = heap[j]; heap[j] = t; i = j; } }
      function take() { var top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; var i = 0; for (;;) { var l = 2 * i + 1, r = l + 1, m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; var t = heap[i]; heap[i] = heap[m]; heap[m] = t; i = m; } } return top; }
      while (heap.length) {
        var top = take(), d = top[0], x = top[1];
        if (d > dist[x]) continue;
        if (x === target) break;
        var rs = adj[x];
        for (var k = 0; k < rs.length; k++) {
          var r = rs[k], nd = d + r[1];
          if (nd < dist[r[0]]) { dist[r[0]] = nd; previous[r[0]] = x; via[r[0]] = r[2] || null; push([nd, r[0]]); }
        }
      }
      if (dist[target] === Infinity) throw new Error('Geen busverbinding gevonden tussen deze twee punten.');
      var path = [], y = target;
      while (y !== -1) { path.unshift(pos[y]); if (via[y]) path.unshift(via[y]); y = previous[y]; }
      if (path.length > 2 && path[0] === A) path.shift();
      if (path.length > 2 && path[path.length - 1] === B) path.pop();
      return path;
    });
  }

  window.rtBusnetRoute = function (a, b) { return busnetRoute(L.latLng(a), L.latLng(b)); };

  var bnLayer = L.layerGroup(), bnOn = false, bnTimer = null;
  function bnDraw() {
    if (!bnOn) return;
    if (map.getZoom() < 13) { bnLayer.clearLayers(); return; }
    var bb = map.getBounds();
    bnLines(bb.getSouth(), bb.getWest(), bb.getNorth(), bb.getEast()).then(function (lines) {
      bnLayer.clearLayers();
      lines.forEach(function (l) { L.polyline(l, { color: '#a78bfa', weight: 3, opacity: 0.6, interactive: false }).addTo(bnLayer); });
    }).catch(function (e) { console.warn('Buslijnen:', e); });
  }

  function iconFor(p, idx) {
    if (p.stop) {
      return L.divIcon({ className: '', html: '<div class="rt-stop"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });
    }
    return L.divIcon({ className: '', html: '<div class="rt-pt' + (idx === 0 ? ' rt-first' : '') + '"></div>', iconSize: [12, 12], iconAnchor: [6, 6] });
  }

  function refreshMarker(i) {
    var p = points[i];
    if (!p) return;
    p.marker.setIcon(iconFor(p, i));
    p.marker.unbindTooltip();
    if (p.stop) {
      p.marker.bindTooltip(p.name || 'Halte', { permanent: true, direction: 'right', offset: [10, 0], className: 'rt-stoplabel' });
    }
  }

  

  function drawSegment(i, coords, style) {
    var p = points[i];
    if (p.lineIn) map.removeLayer(p.lineIn);
    p.lineIn = L.polyline(coords, style).addTo(map);
    p.lineIn.on('click', function (e) {
      L.DomEvent.stopPropagation(e);
      var idx = points.indexOf(p);
      if (idx > 0) openSegmentPopup(idx, e.latlng);
    });
  }

  var busProfile = null;
  function busProfileId(reload) {
    if (busProfile && !reload) return busProfile;
    busProfile = fetch(BUS_PROFILE_URL).then(function (r) { return r.text(); })
      .then(function (txt) { return fetch(BROUTER_URL + '/profile', { method: 'POST', body: txt }); })
      .then(function (r) { return r.json(); })
      .then(function (d) { if (d.error || !d.profileid) throw new Error(d.error || 'geen profiel'); return d.profileid; })
      .catch(function (e) { console.warn('Busprofiel niet geladen, autoprofiel gebruikt:', e); busProfile = null; return BROUTER_PROFILE; });
    return busProfile;
  }
  function fetchRoute(a, b, again) {
    return busProfileId(again).then(function (profile) { return fetchRouteWith(a, b, profile); })
      .catch(function (e) { if (!again) return fetchRoute(a, b, true); throw e; });
  }
  function fetchRouteWith(a, b, profile) {
    var lonlats = a.lng.toFixed(6) + ',' + a.lat.toFixed(6) + '|' + b.lng.toFixed(6) + ',' + b.lat.toFixed(6);
    var url = BROUTER_URL + '?lonlats=' + encodeURIComponent(lonlats) +
              '&profile=' + encodeURIComponent(profile) +
              '&alternativeidx=0&format=geojson';
    return fetch(url).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error(t || ('HTTP ' + r.status)); });
      return r.json();
    }).then(function (gj) {
      var c = gj.features[0].geometry.coordinates;
      return c.map(function (x) { return [x[1], x[0]]; });
    });
  }

  var SNAP_MAX = 75;
  function setOpRoad(idx, ll) {
    var p = points[idx]; if (!p) return;
    var fresh = L.latLng(ll[0], ll[1]);
    p.latlng = fresh; p.marker.setLatLng(fresh);
    if (idx > 0 && p.coordsIn && p.coordsIn.length) { p.coordsIn[p.coordsIn.length - 1] = [fresh.lat, fresh.lng]; if (p.lineIn) p.lineIn.setLatLngs(p.coordsIn); }
    var nxt = points[idx + 1];
    if (nxt && nxt.coordsIn && nxt.coordsIn.length) { nxt.coordsIn[0] = [fresh.lat, fresh.lng]; if (nxt.lineIn) nxt.lineIn.setLatLngs(nxt.coordsIn); }
  }
  function connect(i, coords) {
    var a = points[i - 1].latlng, b = points[i].latlng;
    var c0 = coords[0], cn = coords[coords.length - 1];
    if (map.distance(a, c0) <= SNAP_MAX) setOpRoad(i - 1, c0); else coords.unshift([a.lat, a.lng]);
    if (map.distance(b, cn) <= SNAP_MAX) { points[i].latlng = L.latLng(cn[0], cn[1]); points[i].marker.setLatLng(points[i].latlng);
      var nxt = points[i + 1]; if (nxt && nxt.coordsIn && nxt.coordsIn.length) { nxt.coordsIn[0] = cn.slice(); if (nxt.lineIn) nxt.lineIn.setLatLngs(nxt.coordsIn); } }
    else coords.push([b.lat, b.lng]);
    return coords;
  }

  function computeSegment(i) {
    if (i <= 0 || i >= points.length) return;
    var p = points[i];
    var a = points[i - 1].latlng, b = p.latlng;
    var straight = [[a.lat, a.lng], [b.lat, b.lng]];

    if (p.modeIn === 'line') {
      p.coordsIn = straight;
      drawSegment(i, straight, STYLE.line);
      updateInfo();
      return;
    }
    if (p.modeIn === 'busnet') {
      var bnReq = ++reqCounter;
      p.req = bnReq; p.coordsIn = straight;
      drawSegment(i, straight, STYLE.loading);
      busnetRoute(a, b).then(function (coords) {
        if (p.req !== bnReq || points.indexOf(p) === -1) return;
        p.coordsIn = connect(points.indexOf(p), coords);
        drawSegment(points.indexOf(p), coords, STYLE.busnet);
        updateInfo();
      }).catch(function (err) {
        if (p.req !== bnReq || points.indexOf(p) === -1) return;
        console.warn('Buslijnen volgen lukte niet:', err);
        el('rt-info').dataset.bus = err.message + ' Dit stuk volgt de weg.';
        setTimeout(function () { delete el('rt-info').dataset.bus; updateInfo(); }, 6000);
        p.modeIn = 'route';
        computeSegment(points.indexOf(p));
      });
      return;
    }

    var myReq = ++reqCounter;
    p.req = myReq;
    p.coordsIn = straight;
    drawSegment(i, straight, STYLE.loading);

    fetchRoute(a, b).then(function (coords) {
      if (p.req !== myReq || points.indexOf(p) === -1) return;
      p.coordsIn = connect(points.indexOf(p), coords);
      drawSegment(points.indexOf(p), coords, STYLE.route);
      updateInfo();
    }).catch(function (err) {
      if (p.req !== myReq || points.indexOf(p) === -1) return;
      console.warn('Routering mislukt, rechte lijn gebruikt:', err);
      p.modeIn = 'line';
      p.coordsIn = straight;
      drawSegment(points.indexOf(p), straight, STYLE.line);
      updateInfo();
    });
  }

  function updateInfo() {
    var m = 0, stops = 0;
    for (var i = 1; i < points.length; i++) {
      var c = points[i].coordsIn || [];
      for (var j = 1; j < c.length; j++) m += map.distance(c[j - 1], c[j]);
    }
    points.forEach(function (p) { if (p.stop) stops++; });
    el('rt-info').textContent = (m / 1000).toFixed(2).replace('.', ',') + ' km · ' +
      points.length + ' punten · ' + stops + (stops === 1 ? ' halte' : ' haltes') +
      (el('rt-info').dataset.bus ? ' · ' + el('rt-info').dataset.bus : '');
  }

  function addPoint(latlng, opts) {
    opts = opts || {};
    var p = {
      latlng: L.latLng(latlng),
      stop: !!opts.stop,
      name: opts.name || '',
      modeIn: opts.modeIn || mode,
      coordsIn: null, lineIn: null, req: 0, marker: null
    };
    p.marker = L.marker(p.latlng, { draggable: true, icon: iconFor(p, points.length) }).addTo(map);

    p.marker.on('dragend', function () {
      var i = points.indexOf(p);
      p.latlng = p.marker.getLatLng();
      computeSegment(i);
      computeSegment(i + 1);
    });
    p.marker.on('click', function (e) {
      L.DomEvent.stopPropagation(e);
      openPointPopup(points.indexOf(p));
    });

    points.push(p);
    refreshMarker(points.length - 1);
    if (!opts.noCompute) computeSegment(points.length - 1);
    updateInfo();
    return p;
  }

  function removePoint(i) {
    var p = points[i];
    if (!p) return;
    map.removeLayer(p.marker);
    if (p.lineIn) map.removeLayer(p.lineIn);
    points.splice(i, 1);

    if (i === 0 && points.length) {
      var f = points[0];
      if (f.lineIn) map.removeLayer(f.lineIn);
      f.lineIn = null; f.coordsIn = null; f.req = 0;
    } else if (i < points.length) {
      computeSegment(i);
    }
    for (var k = 0; k < points.length; k++) refreshMarker(k);
    updateInfo();
  }

  function clearAll() {
    while (points.length) removePoint(points.length - 1);
  }

  function openPointPopup(i) {
    var p = points[i];
    if (!p) return;
    var box = L.DomUtil.create('div', 'rt-popup');

    var lab = L.DomUtil.create('label', '', box);
    var chk = L.DomUtil.create('input', '', lab);
    chk.type = 'checkbox';
    chk.checked = p.stop;
    lab.appendChild(document.createTextNode(' Halte / perron'));

    var nameLab = L.DomUtil.create('label', '', box);
    nameLab.appendChild(document.createTextNode('Naam: '));
    var name = L.DomUtil.create('input', '', nameLab);
    name.type = 'text';
    name.placeholder = 'bv. Perron 13';
    name.value = p.name;

    var row = L.DomUtil.create('div', 'rt-row', box);
    var save = L.DomUtil.create('button', '', row);
    save.type = 'button'; save.textContent = 'Opslaan';
    var del = L.DomUtil.create('button', '', row);
    del.type = 'button'; del.textContent = 'Punt verwijderen';

    L.DomEvent.disableClickPropagation(box);

    function apply() {
      p.stop = chk.checked || name.value.trim() !== '';
      p.name = name.value.trim();
      refreshMarker(points.indexOf(p));
      updateInfo();
      map.closePopup();
    }
    save.addEventListener('click', apply);
    name.addEventListener('keydown', function (e) { if (e.key === 'Enter') apply(); });
    del.addEventListener('click', function () { map.closePopup(); removePoint(points.indexOf(p)); });

    L.popup({ offset: [0, -6] }).setLatLng(p.latlng).setContent(box).openOn(map);
    setTimeout(function () { name.focus(); }, 50);
  }

  function openSegmentPopup(i, latlng) {
    var p = points[i];
    var box = L.DomUtil.create('div', 'rt-popup');
    var txt = L.DomUtil.create('div', '', box);
    txt.textContent = p.modeIn === 'line' ? 'Dit stuk is vrij getekend.' : p.modeIn === 'busnet' ? 'Dit stuk volgt de buslijnen.' : 'Dit stuk volgt de weg.';
    var row = L.DomUtil.create('div', 'rt-row', box);
    var sw = L.DomUtil.create('button', '', row);
    sw.type = 'button';
    sw.textContent = p.modeIn === 'line' ? 'Weg laten volgen' : 'Rechte lijn maken';
    if (p.modeIn !== 'busnet') {
      var bn = L.DomUtil.create('button', '', row);
      bn.type = 'button'; bn.textContent = 'Buslijnen volgen';
      bn.addEventListener('click', function () { p.modeIn = 'busnet'; map.closePopup(); computeSegment(points.indexOf(p)); });
    }
    var ins = L.DomUtil.create('button', '', row);
    ins.type = 'button';
    ins.textContent = 'Punt invoegen';
    L.DomEvent.disableClickPropagation(box);

    sw.addEventListener('click', function () {
      p.modeIn = p.modeIn === 'line' ? 'route' : 'line';
      map.closePopup();
      computeSegment(points.indexOf(p));
    });
    ins.addEventListener('click', function () {
      map.closePopup();
      insertPoint(points.indexOf(p), latlng);
    });
    L.popup().setLatLng(latlng).setContent(box).openOn(map);
  }

  function insertPoint(i, latlng) {
    var modeIn = points[i].modeIn;
    var p = addPoint(latlng, { modeIn: modeIn, noCompute: true });
    points.pop();
    points.splice(i, 0, p);
    for (var k = 0; k < points.length; k++) refreshMarker(k);
    computeSegment(i);
    computeSegment(i + 1);
  }

  function xmlEscape(s) {
    return String(s).replace(/[<>&'"]/g, function (c) {
      return { '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c];
    });
  }

  function buildGpx() {
    var name = el('rt-name').value.trim() || 'Route';
    var out = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push('<gpx version="1.1" creator="Routetekenaar" xmlns="http://www.topografix.com/GPX/1/1">');
    out.push('  <metadata><name>' + xmlEscape(name) + '</name><time>' + new Date().toISOString() + '</time></metadata>');

    points.forEach(function (p, i) {
      if (!p.stop) return;
      out.push('  <wpt lat="' + p.latlng.lat.toFixed(7) + '" lon="' + p.latlng.lng.toFixed(7) + '">' +
               '<name>' + xmlEscape(p.name || ('Halte ' + (i + 1))) + '</name><type>Halte</type></wpt>');
    });

    out.push('  <trk><name>' + xmlEscape(name) + '</name><trkseg>');
    var last = null;
    function pushPt(lat, lng) {
      var key = lat.toFixed(7) + ',' + lng.toFixed(7);
      if (key === last) return;
      last = key;
      out.push('    <trkpt lat="' + lat.toFixed(7) + '" lon="' + lng.toFixed(7) + '"/>');
    }
    if (points.length) pushPt(points[0].latlng.lat, points[0].latlng.lng);
    for (var i = 1; i < points.length; i++) {
      (points[i].coordsIn || []).forEach(function (c) { pushPt(c[0], c[1]); });
    }
    out.push('  </trkseg></trk>');
    out.push('</gpx>');
    return out.join('\n');
  }

  function drive() {
    if (points.length < 2) { alert('Teken eerst een route met minstens twee punten.'); return; }
    var busy = points.some(function (p, i) { return i > 0 && p.req && p.lineIn && p.lineIn.options.dashArray === STYLE.loading.dashArray; });
    if (busy) { alert('De route wordt nog berekend. Probeer het zo meteen opnieuw.'); return; }
    try { localStorage.setItem('vrijeGpx', buildGpx()); } catch (e) { alert('Kon de route niet doorgeven aan de boordcomputer.'); return; }
    location.href = '/boord/?vrij=1';
  }

  function routeApi(body) {
    return fetch('/api/route', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) { var e = new Error(d.fout || ('Fout ' + r.status)); e.status = r.status; throw e; } return d; }); });
  }
  function routeKm() {
    var m = 0;
    for (var i = 1; i < points.length; i++) { var c = points[i].coordsIn || []; for (var j = 1; j < c.length; j++) m += map.distance(c[j - 1], c[j]); }
    return m / 1000;
  }
  function persist() {
    if (points.length < 2) { alert('Teken eerst een route met minstens twee punten.'); return; }
    var busy = points.some(function (p, i) { return i > 0 && p.req && p.lineIn && p.lineIn.options.dashArray === STYLE.loading.dashArray; });
    if (busy) { alert('De route wordt nog berekend. Probeer het zo meteen opnieuw.'); return; }
    var nameStr = el('rt-name').value.trim();
    if (!nameStr || nameStr === 'Nieuwe route') {
      nameStr = (prompt('Naam van de route, zoals de chauffeur ze in de boordcomputer ziet:', nameStr === 'Nieuwe route' ? '' : nameStr) || '').trim();
      if (!nameStr) return;
      el('rt-name').value = nameStr;
    }
    var button = el('rt-opslaan');
    button.disabled = true; button.textContent = 'Bezig…';
    routeApi({ actie: 'bewaar', naam: nameStr, gpx: buildGpx(), km: routeKm(), haltes: points.filter(function (p) { return p.stop; }).length })
      .then(function () { button.textContent = '✓ Opgeslagen'; })
      .catch(function (e) {
        button.textContent = 'Opslaan als rit';
        if (e.status === 401 || e.status === 403) { if (confirm(e.message + '\n\nNu inloggen? (Je route blijft hier niet bewaard, download ze eerst als GPX.)')) location.href = '/login?terug=/routetekenaar'; }
        else alert('Opslaan mislukt: ' + e.message);
      })
      .then(function () { button.disabled = false; setTimeout(function () { button.textContent = 'Opslaan als rit'; }, 2500); });
  }
  function saveDriven() {
    if (points.length < 2) { alert('Teken eerst een route met minstens twee punten.'); return; }
    var busy = points.some(function (p, i) { return i > 0 && p.req && p.lineIn && p.lineIn.options.dashArray === STYLE.loading.dashArray; });
    if (busy) { alert('De route wordt nog berekend. Probeer het zo meteen opnieuw.'); return; }
    var nameStr = el('rt-name').value.trim();
    if (!nameStr || nameStr === 'Nieuwe route') {
      nameStr = (prompt('Naam van de gereden route:', nameStr === 'Nieuwe route' ? '' : nameStr) || '').trim();
      if (!nameStr) return;
      el('rt-name').value = nameStr;
    }
    var pts = [[points[0].latlng.lat, points[0].latlng.lng]];
    for (var i = 1; i < points.length; i++) (points[i].coordsIn || []).forEach(function (c) { pts.push([c[0], c[1]]); });
    var button = el('rt-gereden');
    button.disabled = true; button.textContent = 'Bezig…';
    fetch('/api/gereden', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ actie: 'bewaar', naam: nameStr, pts: pts, bron: 'kaart', datum: new Date().toISOString().slice(0, 10) }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok || d.fout) { var e = new Error(d.fout || ('Fout ' + r.status)); e.status = r.status; throw e; } return d; }); })
      .then(function () { button.textContent = '✓ Bij gereden routes'; })
      .catch(function (e) {
        button.textContent = 'Opslaan als gereden route';
        if (e.status === 401 || e.status === 403) { if (confirm(e.message + '\n\nNu inloggen? (Je route blijft hier niet bewaard, download ze eerst als GPX.)')) location.href = '/login?terug=/routetekenaar'; }
        else alert('Opslaan mislukt: ' + e.message);
      })
      .then(function () { button.disabled = false; setTimeout(function () { button.textContent = 'Opslaan als gereden route'; }, 2500); });
  }
  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function showSaved() {
    el('rt-op').classList.add('aan'); el('rt-bw').classList.remove('aan');
    el('rt-oplijst').textContent = 'Laden…';
    routeApi({ actie: 'lijst' }).then(function (d) {
      var r = d.routes || [];
      el('rt-oplijst').innerHTML = r.length ? r.map(function (x) {
        return '<div class="rt-oprij"><div class="rt-opnaam"><b>' + esc(x.naam) + '</b><br><small>' + String(x.km || 0).replace('.', ',') + ' km · ' + (x.haltes || 0) + ' haltes</small></div>' +
          '<button type="button" data-a="open" data-id="' + esc(x.id) + '">Bewerken</button>' +
          '<button type="button" data-a="rij" data-id="' + esc(x.id) + '">Rijden</button>' +
          '<button type="button" data-a="weg" data-id="' + esc(x.id) + '" data-naam="' + esc(x.naam) + '" title="Verwijderen">✕</button></div>';
      }).join('') : 'Nog geen routes opgeslagen. Teken een route en klik <b>Opslaan als rit</b>.';
      el('rt-opmelding').textContent = '';
    }).catch(function (e) { el('rt-oplijst').textContent = ''; el('rt-opmelding').textContent = e.message; });
  }
  function gpxInfo(labelText) {
    var doc = new DOMParser().parseFromString(labelText, 'application/xml');
    var tp = Array.prototype.slice.call(doc.getElementsByTagName('trkpt'));
    if (tp.length < 2) tp = Array.prototype.slice.call(doc.getElementsByTagName('rtept'));
    if (doc.getElementsByTagName('parsererror').length || tp.length < 2) return null;
    var m = 0, previous = null;
    tp.forEach(function (t) { var ll = L.latLng(parseFloat(t.getAttribute('lat')), parseFloat(t.getAttribute('lon'))); if (previous) m += previous.distanceTo(ll); previous = ll; });
    return { km: m / 1000, haltes: doc.getElementsByTagName('wpt').length };
  }
  el('rt-op-gpx').addEventListener('click', function () { el('rt-op-file').click(); });
  el('rt-op-file').addEventListener('change', function () {
    var files = Array.prototype.slice.call(this.files || []); this.value = '';
    var errors = [];
    files.reduce(function (chain, f) {
      return chain.then(function () { return f.text(); }).then(function (labelText) {
        var info = gpxInfo(labelText);
        if (!info) { errors.push(f.name + ': geen route gevonden'); return; }
        var nameStr = (prompt('Naam voor ' + f.name + ' (zo ziet de chauffeur ze in de boordcomputer):', f.name.replace(/\.gpx$/i, '')) || '').trim();
        if (!nameStr) return;
        return routeApi({ actie: 'bewaar', naam: nameStr, gpx: labelText, km: info.km, haltes: info.haltes })
          .catch(function (e) { errors.push(f.name + ': ' + e.message); });
      });
    }, Promise.resolve()).then(function () { showSaved(); setTimeout(function () { el('rt-opmelding').textContent = errors.join(' · '); }, 300); });
  });
  el('rt-oplijst').addEventListener('click', function (ev) {
    var b = ev.target.closest('button[data-a]'); if (!b) return;
    var id = b.dataset.id;
    if (b.dataset.a === 'weg') {
      if (!confirm('Route "' + b.dataset.naam + '" verwijderen? Ze verdwijnt dan ook uit de boordcomputer.')) return;
      routeApi({ actie: 'verwijder', id: id }).then(showSaved).catch(function (e) { el('rt-opmelding').textContent = e.message; });
      return;
    }
    routeApi({ actie: 'laad', id: id }).then(function (d) {
      if (b.dataset.a === 'rij') { localStorage.setItem('vrijeGpx', d.route.gpx); location.href = '/boord/?vrij=1'; return; }
      importGpx(d.route.gpx); el('rt-name').value = d.route.naam; el('rt-op').classList.remove('aan');
    }).catch(function (e) { el('rt-opmelding').textContent = e.message; });
  });

  function exportGpx() {
    if (points.length < 2) { alert('Teken eerst een route met minstens twee punten.'); return; }
    var busy = points.some(function (p, i) { return i > 0 && p.req && p.lineIn && p.lineIn.options.dashArray === STYLE.loading.dashArray; });
    if (busy) { alert('De route wordt nog berekend. Probeer het zo meteen opnieuw.'); return; }
    var blob = new Blob([buildGpx()], { type: 'application/gpx+xml' });
    var a = document.createElement('a');
    var fname = (el('rt-name').value.trim() || 'route').replace(/[^\w\-]+/g, '_') + '.gpx';
    a.href = URL.createObjectURL(blob);
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function importGpx(text) {
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) { alert('Dit GPX-bestand kon niet gelezen worden.'); return; }
    var trkpts = Array.prototype.slice.call(doc.getElementsByTagName('trkpt'));
    if (!trkpts.length) trkpts = Array.prototype.slice.call(doc.getElementsByTagName('rtept'));
    if (trkpts.length < 2) { alert('Geen track gevonden in dit bestand.'); return; }

    clearAll();
    var nm = doc.querySelector('trk > name') || doc.querySelector('metadata > name');
    if (nm) el('rt-name').value = nm.textContent;

    var coords = trkpts.map(function (t) { return [parseFloat(t.getAttribute('lat')), parseFloat(t.getAttribute('lon'))]; });
    var wpts = Array.prototype.slice.call(doc.getElementsByTagName('wpt')).map(function (w) {
      var n = w.getElementsByTagName('name')[0];
      return { ll: L.latLng(parseFloat(w.getAttribute('lat')), parseFloat(w.getAttribute('lon'))), name: n ? n.textContent : '' };
    });

    var anchors = [{ idx: 0 }, { idx: coords.length - 1 }];
    wpts.forEach(function (w) {
      var best = 0, bd = Infinity;
      coords.forEach(function (c, k) { var d = w.ll.distanceTo(c); if (d < bd) { bd = d; best = k; } });
      anchors.push({ idx: best, stop: true, name: w.name });
    });
    anchors.sort(function (a, b) { return a.idx - b.idx; });
    var merged = [];
    anchors.forEach(function (a) {
      var prev = merged[merged.length - 1];
      if (prev && prev.idx === a.idx) { if (a.stop) { prev.stop = true; prev.name = a.name; } }
      else merged.push(a);
    });

    merged.forEach(function (a, k) {
      var p = addPoint(coords[a.idx], { stop: a.stop, name: a.name, modeIn: 'line', noCompute: true });
      if (k > 0) {
        var seg = coords.slice(merged[k - 1].idx, a.idx + 1);
        p.coordsIn = seg;
        drawSegment(points.length - 1, seg, STYLE.line);
      }
    });
    for (var k = 0; k < points.length; k++) refreshMarker(k);
    updateInfo();
    map.fitBounds(L.latLngBounds(coords), { padding: [30, 30] });
  }

  var busLayer = L.layerGroup(), busOn = false, busTimer = null, busAsk = 0, busLoaded = {};
  function busQuery(bb) {
    var b = bb.getSouth().toFixed(4) + ',' + bb.getWest().toFixed(4) + ',' + bb.getNorth().toFixed(4) + ',' + bb.getEast().toFixed(4);
    return '[out:json][timeout:25];(' +
      'way["highway"="busway"](' + b + ');' +
      'way["busway"~"lane|opposite_lane"](' + b + ');' +
      'way["busway:left"~"lane"](' + b + ');way["busway:right"~"lane"](' + b + ');way["busway:both"~"lane"](' + b + ');' +
      'way["lanes:bus"](' + b + ');way["lanes:psv"](' + b + ');' +
      'way["bus:lanes"~"designated"](' + b + ');way["psv:lanes"~"designated"](' + b + ');' +
      'way["highway"]["access"="no"]["bus"~"yes|designated"](' + b + ');' +
      'way["highway"]["motor_vehicle"="no"]["bus"~"yes|designated"](' + b + ');' +
      'way["highway"]["motor_vehicle"="no"]["psv"~"yes|designated"](' + b + ');' +
      ');out geom;';
  }
  function busLoad() {
    if (!busOn) return;
    if (map.getZoom() < 13) { el('rt-info').dataset.bus = 'Zoom verder in om busbanen te zien.'; updateInfo(); return; }
    var bb = map.getBounds().pad(0.2), my = ++busAsk;
    el('rt-info').dataset.bus = 'Busbanen laden…'; updateInfo();
    var body = 'data=' + encodeURIComponent(busQuery(bb));
    function ask(i) {
      return fetch(OVERPASS_URLS[i], { method: 'POST', body: body, headers: { 'content-type': 'application/x-www-form-urlencoded' } })
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .catch(function (e) { if (i + 1 < OVERPASS_URLS.length) return ask(i + 1); throw e; });
    }
    ask(0)
      .then(function (d) {
        if (my !== busAsk) return;
        var n = 0;
        (d.elements || []).forEach(function (w) {
          if (!w.geometry || busLoaded[w.id]) return;
          busLoaded[w.id] = true; n++;
          var t = w.tags || {};
          var street = t.highway === 'busway' || t.access === 'no' || t.motor_vehicle === 'no';
          L.polyline(w.geometry.map(function (g) { return [g.lat, g.lon]; }), { color: '#dc2626', weight: street ? 7 : 5, opacity: 0.55, interactive: false })
            .bindTooltip((street ? 'Busstraat' : 'Busbaan') + (t.name ? ': ' + t.name : ''))
            .addTo(busLayer);
        });
        el('rt-info').dataset.bus = Object.keys(busLoaded).length + ' busbaan-stukken'; updateInfo();
      })
      .catch(function (e) { if (my === busAsk) { el('rt-info').dataset.bus = 'Busbanen laden mislukt (probeer opnieuw)'; updateInfo(); } console.warn(e); });
  }
  function busToggle() {
    busOn = !busOn;
    el('rt-bus').classList.toggle('rt-active', busOn);
    if (busOn) { busLayer.addTo(map); busLoad(); }
    else { map.removeLayer(busLayer); delete el('rt-info').dataset.bus; updateInfo(); }
  }
  map.on('moveend', function () { clearTimeout(busTimer); busTimer = setTimeout(busLoad, 600); });

  var ehLayer = L.layerGroup(), ehOn = true, ehLoaded = false;
  function ehLoad() {
    if (ehLoaded) return;
    ehLoaded = true;
    routeApi({ actie: 'haltes' }).then(function (d) {
      (d.haltes || []).forEach(function (h) {
        var m = L.circleMarker([h.lat, h.lon], { radius: 6, color: '#92400e', weight: 1.5, fillColor: '#fbbf24', fillOpacity: 0.85, bubblingMouseEvents: false })
          .bindTooltip((h.naam || 'Halte') + '<br><small>klik om hier een halte te zetten</small>', { direction: 'top', offset: [0, -6] });
        m.on('click', function (e) {
          L.DomEvent.stopPropagation(e);
          addPoint(L.latLng(h.lat, h.lon), { stop: true, name: h.naam || '' });
        });
        m.addTo(ehLayer);
      });
    }).catch(function (e) { ehLoaded = false; console.warn('Eerdere haltes:', e); });
  }
  function ehSet(on) {
    ehOn = on;
    el('rt-haltes').classList.toggle('rt-active', on);
    if (on) { ehLayer.addTo(map); ehLoad(); } else map.removeLayer(ehLayer);
  }
  el('rt-haltes').addEventListener('click', function () { ehSet(!ehOn); });
  ehSet(true);
  window.rtEerdereHaltes = function () { return ehLayer.getLayers().length; };

  map.on('click', function (e) { addPoint(e.latlng); });
  el('rt-mode-route').addEventListener('click', function () { setMode('route'); });
  el('rt-mode-busnet').addEventListener('click', function () { setMode('busnet'); });
  el('rt-busnet').addEventListener('click', function () {
    bnOn = !bnOn;
    el('rt-busnet').classList.toggle('rt-active', bnOn);
    if (bnOn) { bnLayer.addTo(map); bnDraw(); } else { map.removeLayer(bnLayer); }
  });
  map.on('moveend', function () { clearTimeout(bnTimer); bnTimer = setTimeout(bnDraw, 400); });
  el('rt-mode-line').addEventListener('click', function () { setMode('line'); });
  el('rt-undo').addEventListener('click', function () { removePoint(points.length - 1); });
  el('rt-clear').addEventListener('click', function () {
    if (!points.length || confirm('Hele route wissen?')) clearAll();
  });
  el('rt-export').addEventListener('click', exportGpx);
  el('rt-rijden').addEventListener('click', drive);
  el('rt-opslaan').addEventListener('click', persist);
  el('rt-gereden').addEventListener('click', saveDriven);
  el('rt-opgeslagen').addEventListener('click', showSaved);
  el('rt-op-sluit').addEventListener('click', function () { el('rt-op').classList.remove('aan'); });
  el('rt-bus').addEventListener('click', busToggle);
  el('rt-brouter').addEventListener('click', function () { el('rt-bw').classList.toggle('aan'); });
  el('rt-bw-sluit').addEventListener('click', function () { el('rt-bw').classList.remove('aan'); });
  el('rt-bw-kopieer').addEventListener('click', function () {
    var button = this;
    fetch(BUS_PROFILE_URL).then(function (r) { return r.text(); })
      .then(function (t) { return navigator.clipboard.writeText(t); })
      .then(function () { button.textContent = '✓ Gekopieerd'; setTimeout(function () { button.textContent = 'Busprofiel kopiëren'; }, 2500); })
      .catch(function () { window.open(BUS_PROFILE_URL, '_blank'); });
  });
  el('rt-bw-open').addEventListener('click', function () {
    var c = map.getCenter();
    window.open('/brouter?z=' + map.getZoom() + '&lat=' + c.lat.toFixed(5) + '&lon=' + c.lng.toFixed(5), '_blank', 'noopener');
  });
  el('rt-import').addEventListener('click', function () { el('rt-file').click(); });
  el('rt-file').addEventListener('change', function () {
    var f = this.files[0];
    if (!f) return;
    f.text().then(importGpx);
    this.value = '';
  });
  document.addEventListener('keydown', function (e) {
    if (e.target.tagName === 'INPUT') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); removePoint(points.length - 1); }
    if (e.key === 'r' || e.key === 'R') setMode('route');
    if (e.key === 'v' || e.key === 'V') setMode('line');
    if (e.key === 'b' || e.key === 'B') setMode('busnet');
  });

  updateInfo();
})();
