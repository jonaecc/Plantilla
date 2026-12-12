// Ciclo de vida de un turno: nace, se cobra la seña, cambia de estado, se mueve de horario, se cancela, vence o revive.
// Todo lo que decide "en qué estado queda un turno y qué pasa con su horario" vive acá, para que la web, el panel y
// Mercado Pago no puedan contradecirse. Quien llama no toca el horario ni la espera de pago (hold): lo hace este módulo.
//
// En esta plantilla el horario ES la clave del turno (fecha_hora): si la clave existe, el horario está ocupado. Por eso liberar
// un horario es borrar esa clave, y un borrado no se puede hacer "solo si nadie lo cambió". Se resuelve así: antes de borrar,
// quien libera anota su marca ("liberando") con una escritura condicional; solo el que logra anotarla (y lo vuelve a comprobar)
// borra. Dos cancelaciones a la vez, o una cancelación y un vencimiento, nunca borran la reserva de otra persona.
// Además, un trabajo largo ocupa horarios que tienen otra clave. Por eso todo lo que ocupa tiempo (crear, mover, revivir)
// primero toma la agenda de ese día, mira que no se pise con nada y recién ahí guarda: de a uno por día.
//
// Los cambios sobre un turno vivo guardan con escritura condicional (etag), y cancelar y reprogramar son operaciones de dos
// tiempos que se pueden terminar si se cortan a la mitad.
//
//   createTurno      → turno nuevo (web o cargado a mano) o horario bloqueado. Antes libera los vencidos.
//   startPayment     → deja armada la espera de pago (Mercado Pago) y guarda el link.
//   discardTurno     → deshace un turno recién creado (no se pudo armar el cobro).
//   updateTurno      → cambio genérico de un turno vivo (recordatorio, notas) sin pisar lo que entre en el medio.
//   changeStatus     → cambio de estado desde el panel, con sus reglas.
//   recordDeposit    → quien administra marca la seña como recibida (o la desmarca).
//   cancelTurno      → cancelar desde el panel (o quitar un horario bloqueado).
//   rescheduleTurno  → mover el turno a otro horario.
//   releaseExpired   → cancela los que vencieron sin pagar.
//   applyPayment     → un pago YA consultado a Mercado Pago entra al turno.
import { durationOf, isSlotOpen, overlaps, slotId, slotMs } from "../../public/shared/rules.mjs";
import { OCUPADO, findTurno, hydrate, loadConfig, pausa } from "./data.mjs";
import { GRACE_MINUTES, parseRef, saveOrphan } from "./mp.mjs";

export const ESTADOS_PANEL = ["pendiente", "confirmado", "asistio", "no_vino"];

// ---------- Horarios guardados mientras se paga (privado: nadie más toca estas claves) ----------
const holdKey = (id, created) => `hold_${id}_${created}`;
const addHold = (stores, id, created, until) => stores.limites.setJSON(holdKey(id, created), { id, created, until });
const removeHold = (stores, id, created) => stores.limites.delete(holdKey(id, created));
const archKey = (id, created) => `${id}_${created ?? 0}`;

// Libera el horario (borra la clave) si el turno que está ahí es el que se esperaba. Solo quien logra anotar su marca
// con una escritura condicional borra; si otro la anotó después, se retira sin borrar. Devuelve true si borró.
async function freeSlot(stores, id, created) {
  const cur = await stores.turnos.getWithMetadata(id, { type: "json" });
  if (!cur?.data || cur.data.created !== created) return false;
  const marca = crypto.randomUUID();
  const res = await stores.turnos.setJSON(id, { ...cur.data, liberando: marca }, { onlyIfMatch: cur.etag });
  if (!res.modified) return false;
  const otra = await stores.turnos.get(id, { type: "json" });
  if (otra?.liberando !== marca) return false;
  await stores.turnos.delete(id);
  return true;
}

// ---------- Duración: que un trabajo no pise a otro ----------
export const PISADO = "Ese trabajo se superpone con otro turno. Elegí otro horario.";
const AGENDA_VENCE_MS = 30000; // una agenda tomada hace más que esto quedó colgada (se cortó el servidor)

// Ejecuta fn teniendo tomada la agenda del día. Devuelve lo que devuelva fn, o { error, status, conflict } si no se pudo tomar.
async function conAgenda(stores, date, fn) {
  const key = "agenda_" + date;
  const marca = crypto.randomUUID();
  for (let i = 0; i < 12; i++) {
    let res = await stores.limites.setJSON(key, { marca, at: Date.now() }, { onlyIfNew: true });
    if (!res.modified) {
      const cur = await stores.limites.getWithMetadata(key, { type: "json" });
      if (cur && Date.now() - cur.data.at > AGENDA_VENCE_MS) res = await stores.limites.setJSON(key, { marca, at: Date.now() }, { onlyIfMatch: cur.etag });
    }
    if (res.modified) {
      try {
        return await fn();
      } finally {
        if ((await stores.limites.get(key, { type: "json" }))?.marca === marca) await stores.limites.delete(key);
      }
    }
    await pausa(i);
  }
  return { error: OCUPADO, status: 503, conflict: true };
}

// ¿El turno `rec`, puesto en la clave `id`, se pisa con otro del mismo día? La misma clave no se mira acá (la cuida onlyIfNew).
// `ignorar`: la clave del turno que se está moviendo.
async function pisaOtro(stores, id, rec, ignorar = null) {
  const cfg = await loadConfig(stores);
  const hora = (key) => key.slice(11, 13) + ":" + key.slice(13);
  const { blobs } = await stores.turnos.list({ prefix: id.slice(0, 11) });
  for (const { key } of blobs) {
    if (key === id || key === ignorar) continue;
    let otro = await findTurno(stores, key);
    if (otro && (await settleTurno(stores, key, otro))) otro = await findTurno(stores, key);
    if (!otro || otro.rec.status === "cancelado") continue;
    if (overlaps(hora(id), durationOf(rec, cfg), hora(key), durationOf(otro.rec, cfg))) return true;
  }
  return false;
}

// ---------- Nacimiento ----------
// Ocupa el horario con un turno nuevo (o un bloqueo). Devuelve { ok } o { error, status, pisado? }.
// Antes libera los turnos con seña vencida: un horario que nadie pagó no puede impedir que otra persona (ni quien carga un
// turno a mano desde el panel) lo tome. onlyIfNew: si dos personas piden el mismo horario a la vez, solo una gana.
export async function createTurno(stores, id, rec) {
  await releaseExpired(stores);
  return conAgenda(stores, id.slice(0, 10), async () => {
    if (await pisaOtro(stores, id, rec)) return { error: PISADO, status: 409, pisado: true };
    for (let i = 0; i < 3; i++) {
      const res = await stores.turnos.setJSON(id, rec, { onlyIfNew: true });
      if (res.modified) return { ok: true };
      // Si el horario está ocupado por algo que se estaba cancelando o moviendo, se termina y se vuelve a intentar
      const found = await findTurno(stores, id);
      if (!found || !(await settleTurno(stores, id, found))) break;
    }
    return { error: "Ese horario ya fue reservado, elegí otro.", status: 409 };
  });
}

// Deja armada la espera de pago: guarda hasta cuándo se espera y el link de Mercado Pago.
// Primero se anota la espera y después el link: así nunca queda un turno pendiente que nadie vaya a liberar.
export async function startPayment(stores, cfg, id, rec, { prefId, payUrl }) {
  await addHold(stores, id, rec.created, rec.deposit.holdUntil);
  return updateTurno(stores, cfg, id, (r) => { r.deposit = { ...r.deposit, prefId, payUrl }; }, { created: rec.created });
}

// Deshace un turno recién creado (por ejemplo si no se pudo armar el cobro): el horario se libera enseguida.
export async function discardTurno(stores, id, rec) {
  await freeSlot(stores, id, rec.created);
  await removeHold(stores, id, rec.created);
}

// ---------- Cambios sobre un turno vivo ----------
// Cambia un turno vivo sin pisar lo que otro haya guardado en el medio (un pago que entra, otra acción del panel).
// Lee el turno, aplica fn y guarda solo si sigue igual que cuando se leyó; si no, vuelve a leer y a aplicar fn.
// fn(rec) modifica rec (ya completado con precio y estado); si devuelve { error, status } se corta sin guardar.
// `created` (opcional) es la marca de nacimiento del turno que la pantalla tenía a la vista: si el horario ya lo ocupa otro
// turno, no se toca. Devuelve { id, rec } o { error, status }.
export async function updateTurno(stores, cfg, id, fn, { created = null } = {}) {
  for (let i = 0; i < 12; i++) {
    const found = await findTurno(stores, id);
    if (!found || (created != null && found.rec.created !== created)) return { error: "Ese turno ya no existe.", status: 404 };
    if (await settleTurno(stores, id, found)) { await pausa(i); continue; }
    const rec = hydrate(id, structuredClone(found.rec), cfg);
    delete rec.id;
    const cut = fn(rec);
    if (cut?.error) return cut;
    const res = await stores.turnos.setJSON(id, rec, { onlyIfMatch: found.etag });
    if (res.modified) return { id, rec };
    await pausa(i);
  }
  return { error: OCUPADO, status: 409 };
}

// Cambio de estado desde el panel.
export async function changeStatus(stores, cfg, id, { estado }, { now = Date.now(), created = null } = {}) {
  if (!ESTADOS_PANEL.includes(estado)) return { error: "Estado inválido.", status: 400 };
  return updateTurno(stores, cfg, id, (rec) => {
    if (rec.status === "bloqueado") return { error: "Un horario bloqueado no tiene estado.", status: 400 };
    if ((estado === "asistio" || estado === "no_vino") && slotMs(rec.date, rec.time) > now) return { error: "Todavía no llegó la hora de este turno.", status: 400 };
    rec.status = estado;
  }, { created });
}

// Quien administra marca la seña como recibida (paid = true) o la desmarca.
export async function recordDeposit(stores, cfg, id, { paid }, { now = Date.now(), created = null } = {}) {
  const r = await updateTurno(stores, cfg, id, (rec) => {
    if (!rec.deposit?.required) return { error: "Este turno no tiene seña.", status: 400 };
    rec.deposit = { ...rec.deposit, paid: paid === true, paidAt: paid === true ? now : null, review: null };
    if (paid === true) rec.deposit.method = rec.deposit.paymentId ? rec.deposit.method : "manual"; // se dio por recibida desde el panel
    if (rec.deposit.paid && rec.status === "pendiente") rec.status = "confirmado"; // seña recibida = turno confirmado
  }, { created });
  if (!r.error && r.rec.deposit.paid) await removeHold(stores, id, r.rec.created); // ya no hay que liberar este horario
  return r;
}

// ---------- Cancelación, mover de horario, vencimiento y regreso ----------
// Cancela: primero se MARCA el turno como cancelado con una escritura condicional: si en el medio entró un pago, lo tocó el
// panel o ya lo canceló otro, la marca falla y no se cancela nada (devuelve false: hay que volver a mirar el turno).
// Solo quien logra la marca archiva y libera el horario. found = { rec, etag } tal como lo devuelve findTurno.
async function archiveTurno(stores, id, found, reason, now) {
  const marcado = { ...found.rec, status: "cancelado", canceledAt: now, ...(reason ? { cancelReason: reason } : {}) };
  const res = await stores.turnos.setJSON(id, marcado, { onlyIfMatch: found.etag });
  if (!res.modified) return false;
  await finishCancel(stores, id, marcado);
  return true;
}

// Segunda parte de cancelar: guarda el turno en el archivo (para no perder el historial ni las métricas) y libera el horario.
// Se puede repetir sin riesgo (por ejemplo, para terminar una cancelación que se cortó a la mitad).
async function finishCancel(stores, id, marcado) {
  const { liberando, ...limpio } = marcado;
  await stores.archivo.setJSON(archKey(id, marcado.created), limpio);
  await removeHold(stores, id, marcado.created);
  await freeSlot(stores, id, marcado.created);
}

// Si el turno quedó a medio cancelar o a medio mover (por ejemplo, porque se cortó el servidor), lo termina.
// Devuelve true si había algo que terminar: hay que volver a leer el turno.
async function settleTurno(stores, id, found) {
  if (found.rec.status === "cancelado") { await finishCancel(stores, id, found.rec); return true; }
  if (found.rec.moving) { await finishMove(stores, id, found.rec); return true; }
  return false;
}

// Cancelar desde el panel (o quitar un horario bloqueado). Devuelve { ok } o { error, status }.
export async function cancelTurno(stores, id, { now = Date.now(), created = null } = {}) {
  for (let i = 0; i < 12; i++) {
    const found = await findTurno(stores, id);
    if (!found || (created != null && found.rec.created !== created)) return { error: "Ese turno ya no existe.", status: 404 };
    if (await settleTurno(stores, id, found)) { await pausa(i); continue; }
    if (found.rec.status === "bloqueado") {
      // un bloqueo no se archiva, solo se libera
      return (await freeSlot(stores, id, found.rec.created)) ? { ok: true } : { error: "Ese turno ya no existe.", status: 404 };
    }
    if (await archiveTurno(stores, id, found, null, now)) return { ok: true };
    await pausa(i);
  }
  return { error: OCUPADO, status: 409 };
}

// Mover el turno a otro horario. Como el horario es la clave, el turno cambia de clave. Se hace en dos tiempos:
// primero se MARCA el turno viejo como "moviéndose" con una escritura condicional (si en el medio entró un pago o lo canceló
// otra pestaña, la marca falla y no se mueve nada) y después se copia al horario nuevo (solo si está libre) y se libera el viejo.
// Si el horario nuevo está ocupado, se deshace la marca. Si se corta a la mitad, lo termina el próximo que toque el turno.
export async function rescheduleTurno(stores, cfg, id, { date, time }, { now = new Date(), created = null } = {}) {
  await releaseExpired(stores);
  for (let i = 0; i < 12; i++) {
    const found = await findTurno(stores, id);
    if (!found || (created != null && found.rec.created !== created)) return { error: "Ese turno ya no existe.", status: 404 };
    if (await settleTurno(stores, id, found)) { await pausa(i); continue; }
    const rec = hydrate(id, structuredClone(found.rec), cfg);
    delete rec.id;
    if (rec.deposit?.method === "mercadopago" && rec.deposit.required && !rec.deposit.paid) {
      return { error: "Este turno está esperando el pago de la seña. Esperá el pago o cancelalo.", status: 400 };
    }
    if (!isSlotOpen(cfg, date, time, now)) return { error: "Ese horario no está disponible.", status: 400 };
    const newId = slotId(date, time);
    if (newId === id) return { error: "Elegí un horario distinto al actual.", status: 400 };
    const moved = {
      ...rec, date, time, movedFrom: id, moves: (rec.moves || 0) + 1, reminderAt: null, movedAt: now.getTime(),
      status: rec.status === "confirmado" ? "confirmado" : "pendiente",
    };
    const r = await conAgenda(stores, date, async () => {
      if (await pisaOtro(stores, newId, moved, id)) return { error: PISADO, status: 409 };
      const marca = { ...found.rec, moving: { to: newId, rec: moved } };
      const res = await stores.turnos.setJSON(id, marca, { onlyIfMatch: found.etag });
      if (!res.modified) return { again: true };
      return finishMove(stores, id, marca);
    });
    if (r.again) { await pausa(i); continue; }
    if (r.error) return r;
    if (r.taken) return { error: "Ese horario ya está ocupado.", status: 409 };
    return { id: newId, rec: moved };
  }
  return { error: OCUPADO, status: 409 };
}

// Segunda parte de mover: copia el turno al horario nuevo y libera el viejo. Se puede repetir sin riesgo: no hace nada si el
// turno ya no está "moviéndose". Devuelve { ok } o { taken: true } si el horario nuevo estaba ocupado (y deshace la marca).
async function finishMove(stores, id, marca) {
  const { to, rec: moved } = marca.moving;
  const viva = await stores.turnos.get(id, { type: "json" });
  if (viva?.moving?.rec?.movedAt !== moved.movedAt) return { ok: false };
  let nueva = await stores.turnos.setJSON(to, moved, { onlyIfNew: true });
  if (!nueva.modified) {
    let ocupante = await stores.turnos.get(to, { type: "json" });
    if (ocupante && (ocupante.status === "cancelado" || ocupante.moving)) {
      // el horario nuevo lo ocupa algo que se estaba cancelando o moviendo: se termina y se intenta de nuevo
      await settleTurno(stores, to, { rec: ocupante });
      nueva = await stores.turnos.setJSON(to, moved, { onlyIfNew: true });
      ocupante = nueva.modified ? null : await stores.turnos.get(to, { type: "json" });
    }
    const esNuestro = ocupante?.created === moved.created && ocupante?.movedAt === moved.movedAt;
    if (!nueva.modified && !esNuestro) {
      // Ocupado por otra persona: se deshace la marca (si el turno sigue como lo dejamos)
      const cur = await stores.turnos.getWithMetadata(id, { type: "json" });
      if (cur?.data?.moving?.rec?.movedAt === moved.movedAt) {
        const { moving, ...sinMarca } = cur.data;
        await stores.turnos.setJSON(id, sinMarca, { onlyIfMatch: cur.etag });
      }
      return { taken: true };
    }
  }
  await freeSlot(stores, id, marca.created);
  return { ok: true };
}

// Cancela los turnos con seña pendiente que ya vencieron y libera sus horarios. Se llama cada vez que alguien mira los horarios
// o necesita lugar.
export async function releaseExpired(stores, now = Date.now()) {
  const { blobs } = await stores.limites.list({ prefix: "hold_" });
  let released = 0;
  for (const { key } of blobs) {
    const h = await stores.limites.get(key, { type: "json" });
    if (!h) continue;
    if (h.until + GRACE_MINUTES * 60000 > now) continue;
    const found = await findTurno(stores, h.id);
    if (found && found.rec.created === h.created) {
      const { rec } = found;
      if (await settleTurno(stores, h.id, found)) {
        // una cancelación o un cambio de horario que se cortó a la mitad: se termina (y en la próxima vuelta se vuelve a mirar)
      } else if (!rec.deposit?.paid && !rec.deposit?.review && (rec.status || "pendiente") === "pendiente") {
        // Si justo entró un pago (o alguien tocó el turno), no se cancela: queda la espera y se revisa en la próxima vuelta
        if (!(await archiveTurno(stores, h.id, found, "sin_pago", now))) continue;
        released++;
      }
    }
    await stores.limites.delete(key);
  }
  return released;
}

// ---------- Pagos de Mercado Pago ----------
// Aplica un pago YA CONSULTADO a la API. Devuelve { outcome }:
// confirmed | already | review | refunded | pending | failed | revived | orphan | ignored
// Leer el turno, decidir y guardarlo no es una sola operación: dos avisos que llegan a la vez podrían leer "sin pagar" los dos
// y el segundo pisaría al primero. Por eso cada guardado es condicional (solo si el turno sigue igual que cuando se leyó);
// si otro aviso ganó, se vuelve a leer y se decide de nuevo (ahí el segundo pago pasa a "already" o a "pago_doble").
export async function applyPayment(stores, pay, now = Date.now()) {
  for (let i = 0; i < 12; i++) {
    const r = await applyPaymentOnce(stores, pay, now);
    if (!r.conflict) return r;
    await pausa(i);
  }
  // Nunca se descarta un pago en silencio: el aviso responde error y Mercado Pago lo vuelve a mandar
  throw new Error("applyPayment_conflict");
}

async function applyPaymentOnce(stores, pay, now) {
  const ref = parseRef(pay?.external_reference);
  if (!ref) return { outcome: "ignored" };
  const pid = String(pay.id);
  const approved = pay.status === "approved";
  const amountOk = (rec) => pay.currency_id === "ARS" && Math.abs(Number(pay.transaction_amount) - rec.deposit.amount) < 0.01;

  const found = await findTurno(stores, ref.id);
  // Turno a medio cancelar o a medio mover: se termina y se vuelve a mirar (si se canceló, el pago cuenta como pago tardío)
  if (found && (await settleTurno(stores, ref.id, found))) return { conflict: true };

  if (found && found.rec.created === ref.created && found.rec.deposit?.required) {
    const rec = structuredClone(found.rec);
    const dep = rec.deposit;
    // Guarda solo si el turno sigue en la versión que leímos; si no, hay que volver a empezar
    const save = async () => (await stores.turnos.setJSON(ref.id, rec, { onlyIfMatch: found.etag })).modified;
    if (dep.paid && dep.paymentId === pid && approved) return { outcome: "already", turno: rec };

    if (dep.paymentId === pid && (pay.status === "refunded" || pay.status === "charged_back")) {
      rec.deposit = { ...dep, paid: false, review: { reason: "devuelto", paymentId: pid } };
      if (!(await save())) return { conflict: true };
      return { outcome: "refunded", turno: rec };
    }
    if (approved) {
      if (dep.paid && dep.paymentId && dep.paymentId !== pid) {
        // Segundo pago aprobado para un turno ya pagado: se avisa para devolverlo
        await saveOrphan(stores, pay, ref, rec, "pago_doble", now);
        return { outcome: "orphan" };
      }
      if (!amountOk(rec)) {
        // pagó otro monto: no se confirma solo, queda marcado para que lo resuelva el negocio
        rec.deposit = { ...dep, review: { reason: "monto", paymentId: pid, paid: Number(pay.transaction_amount), expected: dep.amount } };
        if (!(await save())) return { conflict: true };
        return { outcome: "review", turno: rec };
      }
      rec.deposit = { ...dep, paid: true, paidAt: now, method: "mercadopago", paymentId: pid, review: null };
      if ((rec.status || "pendiente") === "pendiente") rec.status = "confirmado";
      if (!(await save())) return { conflict: true };
      await removeHold(stores, ref.id, ref.created);
      return { outcome: "confirmed", turno: rec };
    }
    return { outcome: ["pending", "in_process", "authorized"].includes(pay.status) ? "pending" : "failed" };
  }

  // No hay turno vivo para esta referencia
  if (!approved) return { outcome: "ignored" };
  const aKey = archKey(ref.id, ref.created);
  const arc = await stores.archivo.get(aKey, { type: "json" });
  if (arc?.cancelReason === "sin_pago" && arc.deposit?.required && amountOk(arc)) {
    // Pagó después de que se liberó el horario: si sigue libre, se lo devolvemos confirmado
    const { cancelReason, canceledAt, ...base } = arc;
    const revived = { ...base, status: "confirmado", deposit: { ...arc.deposit, paid: true, paidAt: now, method: "mercadopago", paymentId: pid, review: null } };
    const res = await conAgenda(stores, ref.id.slice(0, 10), async () =>
      (await pisaOtro(stores, ref.id, revived)) ? { modified: false } : stores.turnos.setJSON(ref.id, revived, { onlyIfNew: true }));
    if (res.conflict) return { conflict: true };
    if (res.modified) {
      await stores.archivo.delete(aKey);
      return { outcome: "revived", turno: revived };
    }
    // Si el horario ya está ocupado por este mismo turno (otro aviso lo revivió justo antes), se vuelve a mirar
    const ahora = await stores.turnos.get(ref.id, { type: "json" });
    if (ahora?.created === ref.created) return { conflict: true };
  }
  await saveOrphan(stores, pay, ref, arc, arc ? (arc.cancelReason === "sin_pago" ? "horario_ocupado" : "turno_cancelado") : "sin_turno", now);
  return { outcome: "orphan" };
}
