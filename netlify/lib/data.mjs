// Capa de datos: configuración, turnos (activos y archivados) y clientes.
// stores = { turnos, archivo, limites, config, clientas } (Netlify Blobs, o un reemplazo igual en los tests).
import { DEFAULT_CONFIG, normalizeConfig, depositAmount, addDays, todayAR, waDigits } from "../../public/shared/rules.mjs";

export async function loadConfig(stores) {
  const raw = await stores.config.get("settings", { type: "json" });
  return normalizeConfig(raw ?? DEFAULT_CONFIG).config;
}
// "Versión" de los ajustes guardados (el etag): la pantalla de Ajustes la manda al guardar, y si otra persona (u otra pestaña)
// guardó en el medio, el servidor avisa en vez de pisar sus cambios. "0" = todavía no hay ajustes guardados.
export async function configVersion(stores) {
  const cur = await stores.config.getWithMetadata("settings", { type: "json" });
  return cur?.etag ?? "0";
}
// Con version: guarda solo si los ajustes siguen en esa versión (devuelve { ok: false } si cambiaron). Sin version: guarda siempre.
export async function saveConfig(stores, cfg, { version } = {}) {
  if (version == null) {
    await stores.config.setJSON("settings", cfg);
    return { ok: true, version: await configVersion(stores) };
  }
  const res = version === "0"
    ? await stores.config.setJSON("settings", cfg, { onlyIfNew: true })
    : await stores.config.setJSON("settings", cfg, { onlyIfMatch: version });
  return res.modified ? { ok: true, version: res.etag ?? (await configVersion(stores)) } : { ok: false };
}

export const OCUPADO = "Hay mucha actividad en este momento. Probá de nuevo en unos segundos.";
export const pausa = (i) => new Promise((ok) => setTimeout(ok, 15 + Math.random() * 40 * (i + 1))); // espera antes de reintentar

// El turno que ocupa un horario, tal cual está guardado, con su "versión" (etag): sirve para guardar solo si nadie lo cambió
// mientras tanto (onlyIfMatch). Devuelve { rec, etag } o null.
export async function findTurno(stores, id) {
  const cur = await stores.turnos.getWithMetadata(id, { type: "json" });
  return cur?.data ? { rec: cur.data, etag: cur.etag } : null;
}

// Los turnos viejos (de antes del panel nuevo) no tienen estado ni precio: se completan al leerlos.
export function hydrate(id, v, cfg, archived = false) {
  const price = Number.isFinite(v.price) ? v.price : cfg.services.find((s) => s.n === v.service)?.price ?? 0;
  return {
    id,
    ...v,
    price,
    status: v.status || "pendiente",
    deposit: v.deposit || { required: false, amount: 0, paid: false },
    ...(archived ? { archived: true } : {}),
  };
}

// Lee de a tandas para no abrir cientos de conexiones juntas.
async function mapChunks(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

// Todos los turnos (activos + archivados) con fecha dentro de [from, to]. Las claves empiezan con la fecha,
// así se filtra por clave antes de leer cada turno.
export async function readRange(stores, cfg, from, to = "9999-12-31") {
  const inRange = ({ key }) => key.slice(0, 10) >= from && key.slice(0, 10) <= to;
  const [act, arc] = await Promise.all([stores.turnos.list(), stores.archivo.list()]);
  const rows = await mapChunks(
    [
      ...act.blobs.filter(inRange).map((b) => ({ key: b.key, store: stores.turnos, archived: false })),
      ...arc.blobs.filter(inRange).map((b) => ({ key: b.key, store: stores.archivo, archived: true })),
    ],
    25,
    async ({ key, store, archived }) => {
      const v = await store.get(key, { type: "json" });
      return v ? hydrate(key, v, cfg, archived) : null;
    }
  );
  return rows.filter(Boolean).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

// Clientes: se arman a partir de los últimos 180 días + turnos futuros, más las notas guardadas.
export const CLIENT_WINDOW_DAYS = 180;
export const RECONTACT_AFTER_DAYS = 21; // un servicio de mantenimiento suele repetirse cada 3 a 4 semanas

export async function buildClients(stores, cfg, now = new Date()) {
  const hoy = todayAR(now);
  const records = await readRange(stores, cfg, addDays(hoy, -CLIENT_WINDOW_DAYS));
  const notes = await stores.clientas.get("notas", { type: "json" });
  const map = new Map();
  for (const r of records) {
    if (r.status === "bloqueado" || !r.phone) continue;
    const key = waDigits(r.phone) || r.phone;
    const c = map.get(key) || {
      key, name: r.name, phone: r.phone, visits: 0, noShows: 0, cancelled: 0, upcoming: null, last: null, history: [],
    };
    c.name = r.name; // el nombre más reciente
    c.phone = r.phone;
    c.history.push({ id: r.id, date: r.date, time: r.time, service: r.service, status: r.status, price: r.price });
    if (r.status === "asistio") { c.visits++; c.last = { date: r.date, service: r.service }; }
    if (r.status === "no_vino") c.noShows++;
    if (r.status === "cancelado") c.cancelled++;
    if (!r.archived && r.date >= hoy && (r.status === "pendiente" || r.status === "confirmado") && !c.upcoming) {
      c.upcoming = { date: r.date, time: r.time, service: r.service };
    }
    map.set(key, c);
  }
  const limite = addDays(hoy, -RECONTACT_AFTER_DAYS);
  return [...map.values()]
    .map((c) => ({
      ...c,
      notes: notes?.[c.key] || "",
      recontact: !c.upcoming && !!c.last && c.last.date <= limite,
      history: c.history.slice(-12).reverse(),
    }))
    .sort((a, b) => (b.upcoming?.date || b.last?.date || "").localeCompare(a.upcoming?.date || a.last?.date || ""));
}

// Devuelve false si no pudo guardar porque había demasiada actividad a la vez.
export async function saveClientNote(stores, key, note) {
  for (let i = 0; i < 12; i++) {
    const cur = await stores.clientas.getWithMetadata("notas", { type: "json" });
    const all = cur?.data || {};
    if (note) all[key] = note;
    else delete all[key];
    const res = cur
      ? await stores.clientas.setJSON("notas", all, { onlyIfMatch: cur.etag })
      : await stores.clientas.setJSON("notas", all, { onlyIfNew: true });
    if (res.modified) return true;
    await pausa(i);
  }
  return false;
}

// ---------- Topes por día (turnos por red) ----------
// Se toma un lugar con escritura condicional: una ráfaga de reservas a la vez no puede pasar el tope.
// Devuelve true si había lugar y se tomó. Con demasiada gente a la vez devuelve false (frenar es más seguro que dejar pasar).
export async function takeSlot(limites, key, max) {
  for (let i = 0; i < 12; i++) {
    const cur = await limites.getWithMetadata(key, { type: "json" });
    const used = Number(cur?.data) || 0;
    if (used >= max) return false;
    const res = cur
      ? await limites.setJSON(key, used + 1, { onlyIfMatch: cur.etag })
      : await limites.setJSON(key, used + 1, { onlyIfNew: true });
    if (res.modified) return true;
    await pausa(i);
  }
  return false;
}

// Devuelve un lugar tomado (por ejemplo, si el turno no llegó a crearse): no gasta el tope de la persona.
export async function giveSlot(limites, key) {
  for (let i = 0; i < 12; i++) {
    const cur = await limites.getWithMetadata(key, { type: "json" });
    const used = Number(cur?.data) || 0;
    if (!cur || used <= 0) return;
    const res = await limites.setJSON(key, used - 1, { onlyIfMatch: cur.etag });
    if (res.modified) return;
    await pausa(i);
  }
}

// Arma el registro de un turno nuevo (lo usan la reserva pública y la carga manual del panel).
export function newRecord(value, cfg, source = "web", now = Date.now()) {
  const amount = depositAmount(cfg, value.price);
  return {
    ...value,
    created: now,
    status: "pendiente",
    source,
    // method: cómo se cobra. Lo cargado a mano desde el panel lo gestiona el negocio ("manual").
    deposit: { required: amount > 0, amount, paid: false, method: source === "web" ? cfg.deposit.method : "manual" },
  };
}
