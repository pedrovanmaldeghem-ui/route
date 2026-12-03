const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const P = new URLSearchParams(location.search);
const NET_ID = (P.get("net") || "").trim();
$("terug").href = "/haltebord.html?net=" + encodeURIComponent(NET_ID);
let mapView = null, markers = {}, firstFit = true;
function initMap() {
  mapView = L.map("kaart", { scrollWheelZoom: true }).setView([51, 4.3], 9);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap-bijdragers" }).addTo(mapView);
}
function busIcon(b) {
  return L.divIcon({ className: "", html: `<div class="busicon">${esc(b.busnr)}</div>`, iconSize: null });
}
async function refresh() {
  if (!NET_ID) { $("meta").textContent = "Geen net opgegeven."; return; }
  let r;
  try { r = await (await fetch("/api/eigenpos", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actie: "lees", net: NET_ID }) })).json(); }
  catch { $("meta").textContent = "Kon de live posities niet laden."; return; }
  if (r.fout) { $("meta").textContent = r.fout; return; }
  document.title = `Live · ${r.naam || ""}`.trim();
  $("titel").textContent = `Live bussen - ${r.naam || ""}`;
  const buses = r.buses || [];
  const see = new Set();
  const coords = [];
  for (const b of buses) {
    if (b.lat == null || b.lon == null) continue;
    see.add(b.busnr);
    coords.push([b.lat, b.lon]);
    const pop = `<b>Bus ${esc(b.busnr)}</b>${b.type ? "<br>" + esc(b.type) : ""}${b.lijn ? `<br>lijn ${esc(b.lijn)}` : ""}${b.bestemming ? ` → ${esc(b.bestemming)}` : ""}<br><span style="color:#888">bijgewerkt ${new Date(b.tijd).toLocaleTimeString("nl-BE")}</span>`;
    if (markers[b.busnr]) { markers[b.busnr].setLatLng([b.lat, b.lon]).setPopupContent(pop); }
    else { markers[b.busnr] = L.marker([b.lat, b.lon], { icon: busIcon(b) }).bindPopup(pop).addTo(mapView); }
  }
  for (const no of Object.keys(markers)) if (!see.has(no)) { try { mapView.removeLayer(markers[no]); } catch {} delete markers[no]; }
  $("meta").textContent = buses.length ? `${buses.length} bus(sen) live · bijgewerkt ${new Date().toLocaleTimeString("nl-BE")}` : "Geen bussen live op dit moment.";
  $("leeg").hidden = buses.length > 0;
  $("leeg").textContent = buses.length ? "" : "Geen bus is momenteel live. Zodra een chauffeur een omloop rijdt in de boordcomputer (met busnummer), verschijnt die hier.";
  if (firstFit && coords.length) { try { mapView.fitBounds(L.latLngBounds(coords), { padding: [40, 40], maxZoom: 15 }); } catch {} firstFit = false; }
}
async function loadRoutes() {
  if (!NET_ID) return;
  let r;
  try { r = await (await fetch("/api/net", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actie: "publiek-halte", net: NET_ID }) })).json(); }
  catch { return; }
  if (!r || r.fout || !r.net || !r.net.projectie || !r.net.projectie.routes) return;
  const routes = r.net.projectie.routes;
  const everything = [];
  const stopSeen = new Set();
  for (const rt of Object.values(routes)) {
    const pts = (rt.pts || []).filter(p => Array.isArray(p) && p[0] != null).map(p => [p[0], p[1]]);
    if (pts.length >= 2) { L.polyline(pts, { color: "#1f5f8b", weight: 4, opacity: .65 }).addTo(mapView); everything.push(...pts); }
    for (const h of (rt.haltes || [])) {
      if (h[1] == null || h[2] == null) continue;
      const k = h[1].toFixed(5) + "," + h[2].toFixed(5); if (stopSeen.has(k)) continue; stopSeen.add(k);
      L.circleMarker([h[1], h[2]], { radius: 4, color: "#1d2326", weight: 1.5, fillColor: "#fff", fillOpacity: 1 }).bindPopup(`<b>${esc(h[0])}</b>`).addTo(mapView);
      everything.push([h[1], h[2]]);
    }
  }
  if (firstFit && everything.length) { try { mapView.fitBounds(L.latLngBounds(everything), { padding: [40, 40] }); } catch {} firstFit = false; }
}
initMap();
(async () => { await loadRoutes(); refresh(); })();
setInterval(() => { if (!document.hidden) refresh(); }, 15000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
