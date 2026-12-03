const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const post = async (url, body) => { const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); let d = {}; try { d = await r.json(); } catch {} if (!r.ok && !d.fout) d.fout = "fout " + r.status; return d; };
const persist = (k, v) => { try { localStorage.setItem("en/" + k, v); } catch {} };
const read = (k) => { try { return localStorage.getItem("en/" + k) || ""; } catch { return ""; } };
const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
const DAYS = ["zondag", "maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag"];
const toMin = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || "")); return m ? +m[1] * 60 + +m[2] : null; };
const fmtMin = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const slCmp = (a, b) => a.localeCompare(b, "nl", { numeric: true });

let NETS = [], PROJ = {};

function fillDays() {
  const nowT = new Date(), opts = [];
  for (let i = -1; i < 14; i++) {
    const d = new Date(nowT.getFullYear(), nowT.getMonth(), nowT.getDate() + i);
    opts.push(`<option value="${ymd(d)}">${DAYS[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}${i === 0 ? " (vandaag)" : i === 1 ? " (morgen)" : ""}</option>`);
  }
  $("dag").innerHTML = opts.join(""); $("dag").value = ymd(nowT);
}

async function loadProj(id) {
  if (PROJ[id] !== undefined) return PROJ[id];
  $("meta").textContent = "Laden…"; $("lijst").innerHTML = "";
  const r = await post("/api/net", { actie: "publiek-laad", id });
  PROJ[id] = r.net ? { naam: r.net.naam, publiek: !!r.net.publiekHaltebord, ...(r.net.projectie || {}) } : null;
  if (!r.net) $("meta").textContent = r.fout || "Net niet gevonden.";
  return PROJ[id];
}

async function show() {
  const id = $("net").value, day = $("dag").value;
  if (!id) { $("meta").textContent = "Nog geen netten met omlopen. Maak er een in de net-bouwer en klik Bewaren."; $("lijst").innerHTML = ""; $("netlinks").innerHTML = ""; return; }
  const p = await loadProj(id);
  if (!p) return;
  $("netlinks").innerHTML = `<a class="knop" href="/eigenkaart?net=${encodeURIComponent(id)}">🗺️ Live kaart</a> <a class="knop" href="/haltebord?net=${encodeURIComponent(id)}">🚏 Halteborden met QR</a> <a class="knop" href="/eigennet?bekijk=${encodeURIComponent(id)}">📄 Dienstblad</a>` +
    (p.publiek ? ` <span class="muted">Halteborden staan openbaar.</span>` : ` <span class="muted">Halteborden zijn enkel zichtbaar na inloggen.</span>`);
  const wd = new Date(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8)).getDay() || 7;
  const q = $("zoek").value.trim().toLowerCase().replace(/^lijn\s+/, "");
  const block = p.omlopen || {};
  let html = "", nO = 0, nR = 0;
  for (const sl of Object.keys(block).sort(slCmp)) {
    let trips = (block[sl] || []).filter((r) => Array.isArray(r[6]) && r[6].includes(wd));
    if (!trips.length) continue;
    if (q && !(sl.toLowerCase().includes(q) || trips.some((r) => String(r[0]).toLowerCase() === q || String(r[1]).toLowerCase() === q))) continue;
    trips = trips.slice().sort((a, b) => String(a[4]).localeCompare(String(b[4])));
    nO++; nR += trips.length;
    const km = trips.reduce((s, r) => s + (+r[7] || 0), 0);
    const row = (r) => `<tr class="ritrij" data-rk="${esc(r[8] || "")}" data-vert="${esc(r[4] || "")}" data-aank="${esc(r[5] || "")}"><td><span class="lijn">${esc(r[1] || "–")}</span></td><td class="n">${esc(r[0] || "–")}</td><td class="n">${esc(r[4] || "–")}</td><td>${esc(r[2] || "–")}</td><td>${esc(r[3] || "–")}</td><td class="n">${esc(r[5] || "–")}</td><td class="n">${r[7] ? esc((+r[7]).toFixed(1).replace(".", ",")) : "–"}</td></tr>`;
    html += `<details class="oml"${q ? " open" : ""}><summary><b>${esc(sl)}</b><span class="sub">${trips.length} ritten · ${esc(trips[0][4] || "?")}–${esc(trips[trips.length - 1][5] || "?")} · ${km.toFixed(1).replace(".", ",")} km</span>` +
      `<a class="knop go" href="/boord/?eigen=${encodeURIComponent(id)}&omloop=${encodeURIComponent(sl)}&dag=${encodeURIComponent(day)}" onclick="event.stopPropagation()">▶ Boordcomputer</a></summary>` +
      `<div class="tw"><table><tr><th>Lijn</th><th>Rit</th><th>Vertrek</th><th>Van</th><th>Naar</th><th>Aankomst</th><th>Km</th></tr>${trips.map(row).join("")}</table></div></details>`;
  }
  $("meta").textContent = nO ? `${p.naam || "Eigen net"}: ${nO} omlopen · ${nR} ritten op ${$("dag").selectedOptions[0].textContent}.` : `Geen omlopen op deze dag${q ? " voor deze zoekterm" : ""}.`;
  $("lijst").innerHTML = html;
}

$("lijst").addEventListener("click", (e) => {
  const tr = e.target.closest("tr.ritrij"); if (!tr) return;
  const vol = tr.nextElementSibling;
  if (vol && vol.classList.contains("ritdet")) { vol.remove(); return; }
  const p = PROJ[$("net").value] || {}, rt = (p.routes || {})[tr.dataset.rk];
  let content;
  if (!rt || !Array.isArray(rt.haltes) || !rt.haltes.length) content = `<p class="muted">Geen haltes voor deze rit. Open het net in de net-bouwer en klik Bewaren.</p>`;
  else {
    let t = toMin(tr.dataset.vert) || 0;
    const li = rt.haltes.map((h, i) => { const s = `<li><span class="t">${i === rt.haltes.length - 1 && tr.dataset.aank ? esc(tr.dataset.aank) : fmtMin(t)}</span>${esc(h[0])}</li>`; t += +h[3] || 0; return s; });
    content = `<div class="ritkaart"></div><ol class="halten">${li.join("")}</ol>`;
  }
  const r = document.createElement("tr"); r.className = "ritdet"; r.innerHTML = `<td colspan="7" style="white-space:normal">${content}</td>`; tr.after(r);
  const kd = r.querySelector(".ritkaart"); if (kd) drawTripMap(kd, rt);
});

let _leaflet = null;
function loadLeaflet() {
  if (_leaflet) return _leaflet;
  _leaflet = new Promise((ok, nok) => {
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"; document.head.appendChild(css);
    const js = document.createElement("script"); js.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"; js.onload = () => ok(window.L); js.onerror = nok; document.head.appendChild(js);
  });
  return _leaflet;
}
async function drawTripMap(div, rt) {
  try {
    const L = await loadLeaflet();
    const mapView = L.map(div, { scrollWheelZoom: false, attributionControl: true });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap-bijdragers" }).addTo(mapView);
    const pts = (rt.pts || []).filter((p) => Array.isArray(p) && p[0] != null).map((p) => [p[0], p[1]]);
    const hs = rt.haltes.filter((h) => h[1] != null && h[2] != null);
    const line = pts.length > 1 ? pts : hs.map((h) => [h[1], h[2]]);
    const pl = L.polyline(line, { color: "#7c3aed", weight: 5, opacity: 0.85 }).addTo(mapView);
    hs.forEach((h, i) => L.circleMarker([h[1], h[2]], { radius: i === 0 || i === hs.length - 1 ? 7 : 5, color: "#fff", weight: 2, fillColor: i === 0 ? "#16a34a" : i === hs.length - 1 ? "#dc2626" : "#7c3aed", fillOpacity: 1 })
      .bindTooltip(esc(h[0])).addTo(mapView));
    mapView.fitBounds(pl.getBounds(), { padding: [20, 20] });
  } catch { div.remove(); }
}

$("net").onchange = () => { persist("net", $("net").value); show(); };
$("dag").onchange = show;
$("zoek").oninput = show;
$("uit").onclick = async () => { await post("/api/logout", {}); location.reload(); };

(async () => {
  const me = await fetch("/api/me", { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
  if (me.nodig && !me.ingelogd) { $("gate").hidden = false; $("lBoord").hidden = true; return; }
  if (me.nodig) { $("wie").textContent = me.voornaam ? `Ingelogd als ${me.voornaam}` : ""; $("uit").hidden = false; }
  if (me.rechten && me.rechten.bouwer) $("lBouwer").hidden = false;
  $("inhoud").hidden = false;
  fillDays();
  const r = await post("/api/net", { actie: "publiek-lijst" });
  if (r.fout) { $("meta").textContent = r.fout; return; }
  NETS = (r.nets || []).filter((n) => n.heeftProjectie);
  $("net").innerHTML = NETS.length ? NETS.map((n) => `<option value="${esc(n.id)}">${esc(n.naam || "Eigen net")}${n.lijnnrs.length ? " · lijn " + n.lijnnrs.map(esc).join(", ") : ""}</option>`).join("") : `<option value="">(nog geen netten)</option>`;
  const v = read("net"); if (v && NETS.some((n) => n.id === v)) $("net").value = v;
  show();
})();
