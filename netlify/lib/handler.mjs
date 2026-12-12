// API pública: /api/turnos  (reservas de los clientes). Nunca devuelve nombres ni teléfonos.
import { createHash } from "node:crypto";
import { bookableDays, durationOf, slotId, todayAR, validateBooking } from "../../public/shared/rules.mjs";
import { json, readJson } from "../../core/http.mjs";
import { giveSlot, loadConfig, newRecord, takeSlot } from "./data.mjs";
import { buildPreference, makeRef, parseRef, reservationState } from "./mp.mjs";
import { applyPayment, createTurno, discardTurno, releaseExpired, startPayment } from "./turno.mjs";

// Máximo de turnos que se pueden sacar por dispositivo/red en un mismo día (frena a quien quiera llenar la agenda)
export const MAX_PER_IP_PER_DAY = 4;

// Lo que el navegador necesita para dibujar la reserva. El alias/CBU NO se publica acá: se entrega recién al reservar.
export const publicConfig = (cfg, mp) => ({
  salon: cfg.salon,
  waNumber: cfg.waNumber,
  daysAhead: cfg.daysAhead,
  closedDays: cfg.closedDays,
  hoursWeek: cfg.hoursWeek,
  hoursSat: cfg.hoursSat,
  services: cfg.services,
  deposit: {
    enabled: cfg.deposit.enabled,
    percent: cfg.deposit.percent,
    method: cfg.deposit.method === "mercadopago" && mp?.configured ? "mercadopago" : "transferencia",
    holdMinutes: cfg.deposit.holdMinutes,
  },
});

// Datos para señar por transferencia (solo si ese es el método de cobro)
export const depositInfo = (cfg, rec) =>
  rec.deposit?.required && rec.deposit.method !== "mercadopago"
    ? { amount: rec.deposit.amount, alias: cfg.deposit.alias, cbu: cfg.deposit.cbu, holder: cfg.deposit.holder, note: cfg.deposit.note }
    : null;

// La web manda una clave por cada intento de reserva. Si la misma reserva llega otra vez (se cortó internet, doble toque),
// se reconoce como propia en lugar de contestar que el horario está ocupado. Si cambia algún dato, es otra reserva.
const INTENTO_RE = /^[a-f0-9]{32}$/;
const huellaDe = (body) =>
  INTENTO_RE.test(String(body?.intento ?? "")) ? createHash("sha256").update(JSON.stringify(body)).digest("hex") : null;

export function createHandler(stores, { mp = null, siteUrl = "" } = {}) {
  const { turnos, limites } = stores;

  // La respuesta a un reintento, o null si ese horario no lo tiene este mismo intento
  const repetirTurno = async (cfg, id, huella) => {
    const rec = await turnos.get(id, { type: "json" });
    if (!rec || rec.intento !== huella || rec.status === "cancelado") return null;
    const d = rec.deposit;
    let pay = null;
    if (d.required && d.method === "mercadopago" && !d.paid) {
      if (!d.payUrl) return json({ error: "Tu reserva se está procesando. Esperá unos segundos y volvé a tocar el botón." }, 503);
      pay = { url: d.payUrl, ref: makeRef(id, rec.created), amount: d.amount, minutes: cfg.deposit.holdMinutes };
    }
    return json({ ok: true, id, deposit: depositInfo(cfg, rec), pay }, 201);
  };

  return async (req, context = {}) => {
    const url = new URL(req.url);

    if (req.method === "GET") {
      const cfg = await loadConfig(stores);
      if (url.searchParams.has("config")) return json(publicConfig(cfg, mp));

      await releaseExpired(stores); // libera los horarios cuyo pago no llegó

      // Estado de una reserva con pago (pantalla a la que vuelve el cliente desde Mercado Pago)
      if (url.searchParams.has("ref")) {
        const ref = parseRef(url.searchParams.get("ref"));
        if (!ref) return json({ estado: "desconocido" }, 404);
        const paymentId = url.searchParams.get("payment_id") || url.searchParams.get("collection_id");
        if (paymentId && /^\d{3,20}$/.test(paymentId) && mp?.configured) {
          try {
            // Se verifica el pago contra Mercado Pago; nada de lo que venga en la URL se toma como cierto
            const pay = await mp.getPayment(paymentId);
            if (pay && pay.external_reference === url.searchParams.get("ref")) await applyPayment(stores, pay);
          } catch { /* si Mercado Pago no responde, se muestra el estado guardado */ }
        }
        return json(await reservationState(stores, ref));
      }

      // Público: SOLO los ids de horarios ocupados y cuánto dura cada uno (sin nombres ni teléfonos)
      const dias = new Set(bookableDays(cfg));
      const { blobs } = await turnos.list();
      const taken = blobs.map((b) => b.key).filter((k) => dias.has(k.slice(0, 10)));
      const busy = await Promise.all(taken.map(async (id) => {
        const rec = await turnos.get(id, { type: "json" });
        return rec && rec.status !== "cancelado" ? { id, min: durationOf(rec, cfg) } : null;
      }));
      return json({ taken, busy: busy.filter(Boolean) });
    }

    if (req.method === "POST") {
      const { body, error: bad } = await readJson(req, 2000);
      if (bad) return bad;
      const cfg = await loadConfig(stores);

      // Antes que nada: si es un reintento de una reserva ya hecha, no se vuelve a validar ni gasta el tope diario
      const huella = huellaDe(body);
      if (huella) {
        await releaseExpired(stores);
        const repetido = await repetirTurno(cfg, slotId(String(body.date), String(body.time)), huella);
        if (repetido) return repetido;
      }

      const { error, value } = validateBooking(body, cfg);
      if (error) return json({ error }, 400);

      // Tope diario por dispositivo/red (no se guarda la IP, solo un hash)
      // Se toma el lugar con escritura condicional: una ráfaga a la vez no puede pasar el tope
      let limKey = null;
      if (context.ip) {
        limKey = "reserva_" + todayAR() + "_" + createHash("sha256").update(String(context.ip)).digest("hex").slice(0, 32);
        if (!(await takeSlot(limites, limKey, MAX_PER_IP_PER_DAY))) {
          return json({ error: "Ya sacaste varios turnos hoy desde este dispositivo. Escribinos por WhatsApp." }, 429);
        }
      }

      const id = slotId(value.date, value.time);
      const rec = newRecord(value, cfg, "web");
      if (huella) rec.intento = huella;
      const withMp = rec.deposit.required && rec.deposit.method === "mercadopago" && !!mp?.configured;
      if (rec.deposit.method === "mercadopago" && !withMp) rec.deposit.method = "manual"; // Mercado Pago sin conectar: el negocio cobra a mano
      if (withMp) rec.deposit.holdUntil = Date.now() + cfg.deposit.holdMinutes * 60000;

      // El horario se ocupa con escritura atómica: si dos personas reservan a la vez, solo una gana.
      const taken = await createTurno(stores, id, rec);
      if (taken.error) {
        if (limKey) await giveSlot(limites, limKey); // una reserva rechazada no gasta el tope
        // Dos envíos a la vez: el horario puede haberlo tomado el otro envío de este mismo intento
        return (huella && (await repetirTurno(cfg, id, huella))) || json({ error: taken.error }, taken.status);
      }

      let pay = null;
      if (withMp) {
        const ref = makeRef(id, rec.created);
        try {
          const origin = siteUrl || url.origin;
          const pref = await mp.createPreference(buildPreference({ cfg, rec, ref, origin }));
          const started = await startPayment(stores, cfg, id, rec, { prefId: pref.id, payUrl: pref.url });
          if (started.error) throw new Error(started.error);
          rec.deposit = started.rec.deposit;
          pay = { url: pref.url, ref, amount: rec.deposit.amount, minutes: cfg.deposit.holdMinutes };
        } catch {
          await discardTurno(stores, id, rec); // si no se pudo armar el cobro, el horario se libera enseguida
          if (limKey) await giveSlot(limites, limKey);
          return json({ error: "No pudimos iniciar el pago. Probá de nuevo en un momento o escribinos por WhatsApp." }, 502);
        }
      }
      return json({ ok: true, id, deposit: depositInfo(cfg, rec), pay }, 201);
    }

    return json({ error: "Método no permitido." }, 405);
  };
}
