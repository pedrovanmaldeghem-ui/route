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
