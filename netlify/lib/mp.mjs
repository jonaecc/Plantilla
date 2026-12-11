// Cobro de la seña con Mercado Pago (Checkout Pro).
// Regla de oro: un pago NUNCA se da por bueno por lo que diga un aviso o la URL de retorno. Siempre se consulta
// a la API de Mercado Pago con nuestra clave privada y se compara estado, moneda, monto y referencia.

import { makeMp } from "../../core/mp-client.mjs";

export const GRACE_MINUTES = 10; // margen extra antes de liberar un turno sin pagar (por si el aviso de pago demora)

export { makeMp };

// La referencia une un pago con UNA reserva concreta: horario + momento de creación (así un horario reusado no se confunde).
export const makeRef = (id, created) => `${id}.${created}`;
export function parseRef(ref) {
  const m = /^(\d{4}-\d{2}-\d{2}_\d{4})\.(\d{10,15})$/.exec(String(ref || ""));
  return m ? { id: m[1], created: Number(m[2]) } : null;
}

const isoAR = (ms) => new Date(ms - 3 * 3600 * 1000).toISOString().replace("Z", "-03:00");

export function buildPreference({ cfg, rec, ref, origin, now = Date.now() }) {
  const back = (estado) => `${origin}/?pago=${estado}&ref=${encodeURIComponent(ref)}`;
  return {
    items: [{ id: ref, title: `Seña · ${rec.service}`.slice(0, 60), quantity: 1, unit_price: rec.deposit.amount, currency_id: "ARS" }],
    external_reference: ref,
    notification_url: origin + "/api/mp/webhook",
    back_urls: { success: back("ok"), pending: back("pendiente"), failure: back("error") },
    auto_return: "approved",
    expires: true,
    expiration_date_from: isoAR(now),
    expiration_date_to: isoAR(now + cfg.deposit.holdMinutes * 60000),
    // Solo medios que se acreditan al instante: un pago en efectivo tardaría más que lo que se guarda el horario
    payment_methods: { excluded_payment_types: [{ id: "ticket" }, { id: "atm" }] },
  };
}

// ---------- Pagos que no encajan con ningún turno (hay que devolverlos desde Mercado Pago) ----------
export async function listOrphans(stores) {
  const { blobs } = await stores.limites.list({ prefix: "orphan_" });
  const rows = await Promise.all(blobs.map((b) => stores.limites.get(b.key, { type: "json" })));
  return rows.filter(Boolean).sort((a, b) => b.at - a.at);
}
export const dismissOrphan = (stores, paymentId) => stores.limites.delete(`orphan_${paymentId}`);

// Anota un pago que no encaja con ningún turno, para que quien administra lo devuelva desde Mercado Pago.
export function saveOrphan(stores, pay, ref, arc, reason, now) {
  return stores.limites.setJSON(`orphan_${pay.id}`, {
    paymentId: String(pay.id),
    amount: Number(pay.transaction_amount),
    ref: String(pay.external_reference),
    name: arc?.name || null,
    service: arc?.service || null,
    date: arc?.date || ref.id.slice(0, 10),
    time: arc?.time || null,
    reason,
    at: now,
  });
}

// Estado de una reserva para la pantalla de retorno de el cliente (sin datos personales)
export async function reservationState(stores, ref, now = Date.now()) {
  const rec = await stores.turnos.get(ref.id, { type: "json" });
  if (rec && rec.created === ref.created) {
    const base = { service: rec.service, date: rec.date, time: rec.time, firstName: String(rec.name || "").split(" ")[0], amount: rec.deposit?.amount || 0 };
    if (rec.deposit?.paid) return { estado: "confirmado", ...base };
    if (rec.deposit?.review) return { estado: "revision", ...base };
    if (rec.deposit?.holdUntil && rec.deposit.holdUntil + GRACE_MINUTES * 60000 < now) return { estado: "vencido", ...base };
    return { estado: "pendiente_pago", ...base, holdUntil: rec.deposit?.holdUntil || null, payUrl: rec.deposit?.payUrl || null };
  }
  const arc = await stores.archivo.get(`${ref.id}_${ref.created}`, { type: "json" });
  if (arc?.cancelReason === "sin_pago") return { estado: "vencido", service: arc.service, date: arc.date, time: arc.time, firstName: String(arc.name || "").split(" ")[0], amount: arc.deposit?.amount || 0 };
  return { estado: "desconocido" };
}
