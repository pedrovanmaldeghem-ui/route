const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
async function api(body) {
  const r = await fetch("/api/route", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.fout || "Fout " + r.status); e.status = r.status; throw e; }
  return d;
}
const toLogin = (e) => (e.status === 401 || e.status === 403)
  ? `${esc(e.message)} <a href="/login?terug=/extra">Inloggen</a>` : esc(e.message);
function report(html, ok) { $("melding").className = ok ? "ok" : "fout"; $("melding").innerHTML = html; }
function gpxInfo(labelText) {
  const doc = new DOMParser().parseFromString(labelText, "application/xml");
  let tp = [...doc.getElementsByTagName("trkpt")]; if (tp.length < 2) tp = [...doc.getElementsByTagName("rtept")];
  if (doc.getElementsByTagName("parsererror").length || tp.length < 2) return null;
  const R = 6371000, rad = Math.PI / 180; let m = 0;
  for (let i = 1; i < tp.length; i++) {
    const a = [+tp[i - 1].getAttribute("lat"), +tp[i - 1].getAttribute("lon")], b = [+tp[i].getAttribute("lat"), +tp[i].getAttribute("lon")];
    const dl = (b[0] - a[0]) * rad, dn = (b[1] - a[1]) * rad;
    const h = Math.sin(dl / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dn / 2) ** 2;
    m += 2 * R * Math.asin(Math.sqrt(h));
  }
  return { km: m / 1000, haltes: doc.getElementsByTagName("wpt").length };
}
$("bestand").onchange = () => {
  const f = $("bestand").files[0];
  if (f) $("kiesHeen").value = "";
  if (f && !$("naam").value.trim()) $("naam").value = f.name.replace(/\.gpx$/i, "").replace(/[_]+/g, " ");
};
$("bestandTerug").onchange = () => { if ($("bestandTerug").files[0]) $("kiesTerug").value = ""; };
$("kiesHeen").onchange = () => {
  if (!$("kiesHeen").value) return;
  $("bestand").value = "";
  const o = $("kiesHeen").selectedOptions[0];
  if (!$("naam").value.trim()) $("naam").value = o.dataset.naam || "";
};
$("kiesTerug").onchange = () => { if ($("kiesTerug").value) $("bestandTerug").value = ""; };
let ROUTES = [];
function fillChoices() {
  const options = ['<option value="">—</option>'];
  for (const r of ROUTES) {
    if (r.pendel) {
      options.push(`<option value="${esc(r.id)}" data-naam="${esc(r.naam)}">${esc(r.naam)} · heenrit</option>`);
      options.push(`<option value="${esc(r.id)}|terug" data-naam="${esc(r.naam)}">${esc(r.naam)} · terugrit</option>`);
    } else options.push(`<option value="${esc(r.id)}" data-naam="${esc(r.naam)}">${esc(r.naam)}</option>`);
  }
  for (const id of ["kiesHeen", "kiesTerug"]) { const v = $(id).value; $(id).innerHTML = options.join(""); $(id).value = v; }
}
async function gpxOutChoice(value) {
  const [id, part] = value.split("|");
  const { route } = await api({ actie: "laad", id });
  return part === "terug" ? route.gpxTerug : route.gpx;
}
const isShuttle = () => document.querySelector('input[name="soort"]:checked').value === "pendel";
document.querySelectorAll('input[name="soort"]').forEach((r) => r.onchange = () => {
  $("terugblok").hidden = !isShuttle();
  $("lblHeen").textContent = isShuttle() ? "Heenrit: GPX-bestand" : 'GPX-bestand (bv. uit BRouter-web, export "GPX Track")';
});
$("bewaar").onclick = async () => {
  const f = $("bestand").files[0], ft = $("bestandTerug").files[0], nameStr = $("naam").value.trim(), shuttle = isShuttle();
  const kh = $("kiesHeen").value, kt = $("kiesTerug").value;
  if (!f && !kh) return report(shuttle ? "Kies het GPX-bestand of een opgeslagen route voor de heenrit." : "Kies eerst een GPX-bestand of een opgeslagen route.");
  if (shuttle && !ft && !kt) return report("Kies ook een GPX-bestand of opgeslagen route voor de terugrit.");
  if (!nameStr) return report("Geef de route een naam.");
  let gpx, gpxBack = "";
  try {
    gpx = f ? await f.text() : await gpxOutChoice(kh);
    if (shuttle) gpxBack = ft ? await ft.text() : await gpxOutChoice(kt);
  } catch (e) { return report(toLogin(e)); }
  const info = gpx ? gpxInfo(gpx) : null;
  if (!info) return report("In de heenrit staat geen route. Exporteer in BRouter-web als GPX Track.");
  const infoT = shuttle ? gpxInfo(gpxBack || "") : null;
  if (shuttle && !infoT) return report("In het bestand van de terugrit staat geen route.");
  $("bewaar").disabled = true;
  try {
    await api({ actie: "bewaar", naam: nameStr, gpx, km: info.km, haltes: info.haltes, pendel: shuttle, gpxTerug: gpxBack, kmTerug: infoT ? infoT.km : 0, info: $("info").value.trim() });
    report(`✓ "${esc(nameStr)}" staat in de boordcomputer.`, true);
    $("bestand").value = ""; $("bestandTerug").value = ""; $("naam").value = "";
    $("kiesHeen").value = ""; $("kiesTerug").value = ""; $("info").value = "";
    load();
  } catch (e) { report(toLogin(e)); }
  finally { $("bewaar").disabled = false; }
};
async function load() {
  try {
    const { routes } = await api({ actie: "lijst", metBerichten: true });
    ROUTES = routes; fillChoices();
    $("lijst").className = routes.length ? "" : "muted";
    $("lijst").innerHTML = routes.length ? routes.map((r) =>
      `<div class="rij"><div class="n"><b>${esc(r.naam)}</b><br><small>${r.pendel ? `Pendel · heen ${String(r.km || 0).replace(".", ",")} km, terug ${String(r.kmTerug || 0).replace(".", ",")} km` : `${String(r.km || 0).replace(".", ",")} km`}${r.haltes ? ` · ${r.haltes} haltes` : ""}</small>${r.info ? `<span class="info">ℹ️ ${esc(r.info)}</span>` : ""}${r.bericht ? `<span class="info live">📢 ${new Date(r.bericht.t).toLocaleTimeString("nl-BE", { hour: "2-digit", minute: "2-digit" })} · ${esc(r.bericht.tekst)}</span>` : ""}</div>` +
      `<button class="link" data-live="${esc(r.id)}" title="Bericht dat meteen verschijnt bij de chauffeurs die deze route nu rijden">📢 Live bericht</button>` +
      `<button class="link" data-info="${esc(r.id)}" title="Tekst die de chauffeur één keer ziet bij het openen van de route">Infobanner</button>` +
      `<button class="link" data-link="${esc(r.id)}" title="Link die deze route meteen in de boordcomputer opent">Link kopiëren</button>` +
      `<button data-id="${esc(r.id)}" data-naam="${esc(r.naam)}">Verwijderen</button></div>`).join("")
      : "Nog geen extra routes.";
  } catch (e) { $("lijst").innerHTML = toLogin(e); }
}
$("lijst").onclick = async (ev) => {
  const l = ev.target.closest("button[data-link]");
  if (l) {
    const url = `${location.origin}/boord/?route=${encodeURIComponent(l.dataset.link)}`;
    try { await navigator.clipboard.writeText(url); l.textContent = "✓ Gekopieerd"; }
    catch { prompt("Kopieer deze link:", url); }
    setTimeout(() => { l.textContent = "Link kopiëren"; }, 2500);
    return;
  }
  const lb = ev.target.closest("button[data-live]");
  if (lb) {
    const row = lb.closest(".rij"), r = ROUTES.find((x) => x.id === lb.dataset.live) || {};
    const al = row.nextElementSibling && row.nextElementSibling.classList.contains("infobewerk") ? row.nextElementSibling : null;
    if (al) al.remove();
    const box = document.createElement("div"); box.className = "infobewerk";
    box.innerHTML = `<label style="margin-top:0">Live bericht naar de chauffeurs op "${esc(r.naam || "")}"</label>` +
      `<textarea rows="3" maxlength="500" placeholder="bv. Rij na deze rit naar de stelplaats."></textarea>` +
      `<p class="muted" style="margin:4px 0 0;font-size:13px">Verschijnt binnen ongeveer een minuut als venster in de boordcomputer, met een piep.</p>` +
      `<div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap"><button type="button" class="ok">Versturen</button>` +
      (r.bericht ? `<button type="button" class="annuleer wis">Bericht wissen</button>` : "") +
      `<button type="button" class="annuleer sluit">Annuleren</button></div>`;
    row.after(box); const ta = box.querySelector("textarea"); ta.focus();
    box.querySelector(".sluit").onclick = () => box.remove();
    const send = async (labelText) => {
      try { await api({ actie: "bericht", id: r.id, tekst: labelText }); report(labelText ? "✓ Bericht verstuurd." : "✓ Bericht gewist.", true); load(); }
      catch (e) { report(toLogin(e)); }
    };
    box.querySelector(".ok").onclick = () => { const t = ta.value.trim(); if (!t) { ta.focus(); return; } send(t); };
    const w = box.querySelector(".wis"); if (w) w.onclick = () => send("");
    return;
  }
  const ib = ev.target.closest("button[data-info]");
  if (ib) {
    const row = ib.closest(".rij"), r = ROUTES.find((x) => x.id === ib.dataset.info) || {};
    if (row.nextElementSibling && row.nextElementSibling.classList.contains("infobewerk")) { row.nextElementSibling.querySelector("textarea").focus(); return; }
    const box = document.createElement("div"); box.className = "infobewerk";
    box.innerHTML = `<label style="margin-top:0">Infobanner voor "${esc(r.naam || "")}" (leeg = geen banner)</label>` +
      `<textarea rows="3" maxlength="500"></textarea>` +
      `<div style="display:flex;gap:8px;margin-top:6px"><button type="button" class="ok">OK</button><button type="button" class="annuleer">Annuleren</button></div>`;
    const ta = box.querySelector("textarea"); ta.value = r.info || "";
    row.after(box); ta.focus();
    box.querySelector(".annuleer").onclick = () => box.remove();
    box.querySelector(".ok").onclick = async () => {
      const t = ta.value.trim();
      try { await api({ actie: "info", id: r.id, info: t }); report(t ? "✓ Infobanner opgeslagen." : "✓ Infobanner verwijderd.", true); load(); }
      catch (e) { report(toLogin(e)); }
    };
    return;
  }
  const b = ev.target.closest("button[data-id]"); if (!b) return;
  if (!confirm(`"${b.dataset.naam}" verwijderen? Ze verdwijnt dan uit de boordcomputer.`)) return;
  try { await api({ actie: "verwijder", id: b.dataset.id }); load(); } catch (e) { report(toLogin(e)); }
};
load();
