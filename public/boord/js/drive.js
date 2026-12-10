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
let navOn = true;   // routebegeleiding staat standaard aan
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
  _blockReady = false; _endBusy = false; _stillSince = null;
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
    else if (endMin != null && nowT() >= endMin + 2 && s >= total - 150 && standingStillFor() >= 20) endTrip(false);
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
let _stillSince = null;
function standingStillFor() {
  if (_speed == null || _speed >= 3) { _stillSince = null; return 0; }
  const t = performance.now();
  if (_stillSince == null) _stillSince = t;
  return (t - _stillSince) / 1000;
}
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
