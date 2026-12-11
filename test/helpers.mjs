// Store falso con la misma interfaz que Netlify Blobs: escrituras condicionales (onlyIfNew / onlyIfMatch con etag)
// atómicas como las reales, datos binarios con metadatos y list por prefijo.
export function fakeStore() {
  const m = new Map(); // clave → { v, etag, bin, metadata }
  let n = 0;
  const etag = () => `"e${++n}"`;
  return {
    m: { get: (k) => m.get(k)?.v, has: (k) => m.has(k), keys: () => m.keys(), values: () => [...m.values()].map((r) => r.v)[Symbol.iterator](), get size() { return m.size; } },
    async get(k, o = {}) {
      const r = m.get(k);
      if (!r) return null;
      if (r.bin) return o.type === "arrayBuffer" ? r.v.slice(0) : new TextDecoder().decode(r.v);
      return o.type === "json" ? structuredClone(r.v) : JSON.stringify(r.v);
    },
    async getWithMetadata(k, o = {}) {
      const r = m.get(k);
      if (!r) return null;
      return { data: await this.get(k, o), etag: r.etag, metadata: structuredClone(r.metadata || {}) };
    },
    async setJSON(k, v, o = {}) {
      if (o.onlyIfNew && m.has(k)) return { modified: false };
      if (o.onlyIfMatch && m.get(k)?.etag !== o.onlyIfMatch) return { modified: false };
      const e = etag();
      m.set(k, { v: structuredClone(v), etag: e });
      return { modified: true, etag: e };
    },
    async set(k, data, o = {}) {
      const buf = data instanceof ArrayBuffer ? data.slice(0) : new TextEncoder().encode(String(data)).buffer;
      const e = etag();
      m.set(k, { v: buf, bin: true, etag: e, metadata: o.metadata || {} });
      return { modified: true, etag: e };
    },
    async list(o = {}) { return { blobs: [...m.keys()].filter((k) => !o.prefix || k.startsWith(o.prefix)).map((key) => ({ key, etag: m.get(key).etag })) }; },
    async delete(k) { m.delete(k); },
  };
}
export const fakeStores = () => ({
  turnos: fakeStore(), archivo: fakeStore(), limites: fakeStore(), config: fakeStore(), clientas: fakeStore(),
});
