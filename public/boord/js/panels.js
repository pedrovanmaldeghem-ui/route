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
$("ovzTerug").onclick = () => { stopGps(); clearInterval(window._rt); clearInterval(window._pt); _rwHide(); show("setup"); };
$("menu").addEventListener("click", e => {
  const tr = e.target.closest("button[data-tref]"); if (tr) { startBlock(_hits[+tr.dataset.tref]); return; }
  const ri = e.target.closest("button[data-riti]"); if (ri) { menuClose(); goToTrip(+ri.dataset.riti, true); }
});
$("menuSluit").onclick = menuClose;
$("menuOverzicht").onclick = () => { menuClose(); showOverview(); };
$("menuTerug").onclick = () => { menuClose(); stopGps(); clearInterval(window._rt); clearInterval(window._pt); _rwHide(); show("setup"); };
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
$("weergaveKeuze").value = _weergave;
$("weergaveKeuze").onchange = () => setWeergave($("weergaveKeuze").value);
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
  // Een filter op de bewegende kaarttegels kost elk beeld GPU-werk: enkel zetten als de helderheid echt is aangepast.
  document.documentElement.classList.toggle("kaartgedimd", !dark && +v !== 0);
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
$("routeLinkList").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-route]"); if (!b) return;
  $("routeLinkError").textContent = ""; b.disabled = true;
  try { await freeStartSaved(b.dataset.route); }
  catch (er) { $("routeLinkError").textContent = er.message || "Kon deze route niet laden."; }
  finally { b.disabled = false; }
});
try {
  const rid = new URLSearchParams(location.search).get("route");
  if (rid) { $("menuTerug").style.display = "none"; $("ovzTerug").style.display = "none"; }
  if (rid) setTimeout(() => freeStartSaved(rid).catch(er => { document.documentElement.classList.remove("linkstart"); $("routeLinkError").textContent = er.message; $("routeLinkCard").hidden = false; $("routeLinkCard").scrollIntoView(); }), 0);
} catch {}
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
      const rid = new URLSearchParams(location.search).get("route");
      if (rid) {
        $("routeLinkList").innerHTML = `<button class="knop" data-route="${esc(rid)}" style="width:100%">${IC.start} Route opnieuw starten</button>`;
        $("routeLinkCard").hidden = false;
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
