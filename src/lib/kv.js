export function makeStore(kv, nameStr = "lijnkijker") {
  const p = (k) => `${nameStr}:${k}`;
  const off = (full) => full.slice(nameStr.length + 1);
  return {
    async get(key, opt) {
      return kv.get(p(key), opt && opt.type === "json" ? "json" : "text");
    },
    async getJSONveilig(key, fallback = null) {
      const labelText = await kv.get(p(key), "text");
      if (labelText == null) return fallback;
      try { return JSON.parse(labelText); } catch { }
      const i = labelText.lastIndexOf("],");
      if (i > 0) { try { return JSON.parse(labelText.slice(0, i + 1) + "}"); } catch { } }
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
      return { blobs: keys.map((x) => ({ key: off(x.name) })) };
    },
    async delete(key) {
      return kv.delete(p(key));
    },
  };
}
