export function d1On(env) { return !!(env && env.DB); }
let _ownPosReady = false;
const OWN_POS_DDL =
  `CREATE TABLE IF NOT EXISTS eigenpos (
    net TEXT NOT NULL, busnr TEXT NOT NULL, type TEXT,
    lat REAL, lon REAL, hoek REAL,
    omloop TEXT, rit TEXT, lijn TEXT, bestemming TEXT, tijd INTEGER, vertraging INTEGER,
    PRIMARY KEY (net, busnr)
  ) WITHOUT ROWID`;
async function ownPosReady(env) {
  if (_ownPosReady) return;
  await env.DB.prepare(OWN_POS_DDL).run();
  try { await env.DB.prepare(`ALTER TABLE eigenpos ADD COLUMN vertraging INTEGER`).run(); } catch { }
  _ownPosReady = true;
}
export async function d1SetOwnPos(env, p) {
  if (!d1On(env)) return false;
  await ownPosReady(env);
  await env.DB.prepare(
    `INSERT OR REPLACE INTO eigenpos (net,busnr,type,lat,lon,hoek,omloop,rit,lijn,bestemming,tijd,vertraging) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(
    p.net, p.busnr, p.type || "", p.lat, p.lon, (p.hoek == null ? null : p.hoek),
    p.omloop || "", p.rit || "", p.lijn || "", p.bestemming || "", p.tijd,
    (p.vertraging == null ? null : p.vertraging)
  ).run();
  return true;
}
export async function d1ReadOwnPos(env, net, freshMs = 180000) {
  if (!d1On(env)) return [];
  await ownPosReady(env);
  const limit = Date.now() - freshMs;
  const r = await env.DB.prepare(
    `SELECT busnr,type,lat,lon,hoek,omloop,rit,lijn,bestemming,tijd,vertraging FROM eigenpos WHERE net=? AND tijd>? ORDER BY busnr`
  ).bind(net, limit).all();
  return (r && r.results) || [];
}
