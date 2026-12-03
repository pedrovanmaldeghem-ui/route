export function maakStore(kv, naam = "lijnkijker") {
  const p = (k) => `${naam}:${k}`;
  const af = (volledig) => volledig.slice(naam.length + 1);
  return {
    async get(key, opt) {
      return kv.get(p(key), opt && opt.type === "json" ? "json" : "text");
    },
    async getJSONveilig(key, fallback = null) {
      const tekst = await kv.get(p(key), "text");
      if (tekst == null) return fallback;
      try { return JSON.parse(tekst); } catch { }
      const i = tekst.lastIndexOf("],");
      if (i > 0) { try { return JSON.parse(tekst.slice(0, i + 1) + "}"); } catch { } }
      return fallback;
    },
    async setJSON(key, val) {
      return kv.put(p(key), JSON.stringify(val));
    },
    async set(key, val) {
      return kv.put(p(key), typeof val === "string" ? val : JSON.stringify(val));
    },
    async list(opt) {
      const prefix = p((opt && opt.prefix) || "");
      let cursor, keys = [];
      do {
        const r = await kv.list({ prefix, cursor });
        keys.push(...r.keys);
        cursor = r.list_complete ? null : r.cursor;
      } while (cursor);
      return { blobs: keys.map((x) => ({ key: af(x.name) })) };
    },
    async delete(key) {
      return kv.delete(p(key));
    },
  };
}
