// Duración: un trabajo ocupa la agenda desde que empieza hasta que termina, y no se puede pisar con otro.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../netlify/lib/handler.mjs";
import { applyPayment, createTurno, releaseExpired, rescheduleTurno } from "../netlify/lib/turno.mjs";
import { loadConfig } from "../netlify/lib/data.mjs";
import { makeRef } from "../netlify/lib/mp.mjs";
import { bookableDays, dowOf, isFree, slotId } from "../public/shared/rules.mjs";
import { DEFAULT_CONFIG } from "./fixture.mjs";
import { fakeStores } from "./helpers.mjs";

const DAY = bookableDays().filter((d) => dowOf(d) !== 6 && dowOf(d) !== 0).at(-1); // semana: 09, 11, 14, 16...

async function setup({ deposit = {}, mp = null } = {}) {
  const stores = fakeStores();
  await stores.config.setJSON("settings", {
    ...DEFAULT_CONFIG,
    hoursWeek: ["09:00", "11:00", "14:00", "16:00"],
    services: [{ n: "Largo", min: 240, price: 20000 }, { n: "Corto", min: 60, price: 10000 }],
    deposit: { ...DEFAULT_CONFIG.deposit, ...deposit },
  });
  const h = createHandler(stores, { mp });
  let ip = 0;
  const post = async (service, time) => {
    const body = { service, time, date: DAY, name: "Ana Pérez", phone: "2944123456" };
    const r = await h(new Request("http://x/api/turnos", { method: "POST", body: JSON.stringify(body) }), { ip: "10.0.0." + ++ip });
    return { status: r.status, body: await r.json() };
  };
  const get = async () => (await h(new Request("http://x/api/turnos"))).json();
  return { stores, post, get };
}

test("un trabajo de 4 horas bloquea los horarios que pisa", async () => {
  const { post, get } = await setup();
  assert.equal((await post("Largo", "09:00")).status, 201);
  const r = await post("Corto", "11:00");
  assert.equal(r.status, 409);
  assert.match(r.body.error, /se superpone/);
  assert.equal((await post("Corto", "14:00")).status, 201);
  const { busy } = await get();
  assert.equal(isFree(busy, DAY, "11:00", 1), false);
  assert.equal(isFree(busy, DAY, "16:00", 60), true);
});

test("un trabajo largo tampoco puede pisar un turno que empieza después", async () => {
  const { post } = await setup();
  assert.equal((await post("Corto", "11:00")).status, 201);
  assert.equal((await post("Largo", "09:00")).status, 409);
  assert.equal((await post("Corto", "09:00")).status, 201);
});

test("dos reservas a la vez que se pisan: entra una sola", async () => {
  for (let i = 0; i < 10; i++) {
    const { post } = await setup();
    const rs = await Promise.all([post("Largo", "09:00"), post("Corto", "11:00")]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409]);
  }
});

test("mover un turno respeta la duración, sin chocar consigo mismo", async () => {
  const { stores, post } = await setup();
  await post("Largo", "09:00");
  await post("Corto", "16:00");
  const cfg = await loadConfig(stores);
  const mover = (time) => rescheduleTurno(stores, cfg, slotId(DAY, "09:00"), { date: DAY, time });
  assert.equal((await mover("14:00")).status, 409); // 14 a 18 pisa el de las 16
  assert.equal((await mover("11:00")).id, slotId(DAY, "11:00")); // 11 a 15: solo pisaba su propio horario
});

test("un horario bloqueado en el medio no deja entrar un trabajo largo", async () => {
  const { stores, post } = await setup();
  await createTurno(stores, slotId(DAY, "11:00"), { name: "Horario bloqueado", service: "—", date: DAY, time: "11:00", created: 1, status: "bloqueado" });
  assert.equal((await post("Largo", "09:00")).status, 409);
  assert.equal((await post("Corto", "09:00")).status, 201);
  assert.equal((await post("Corto", "14:00")).status, 201);
});

test("un pago que llega tarde no revive un turno si el tiempo ya se ocupó", async () => {
  const mp = { configured: true, async createPreference() { return { id: "p", url: "https://www.mercadopago.com.ar/x" }; }, async getPayment() { return null; } };
  const { stores, post } = await setup({ deposit: { enabled: true, method: "mercadopago" }, mp });
  const a = await post("Largo", "09:00");
  const viejo = await stores.turnos.get(a.body.id, { type: "json" });
  await releaseExpired(stores, Date.now() + 86400000);
  assert.equal((await post("Corto", "11:00")).status, 201);
  const r = await applyPayment(stores, { id: 555, status: "approved", currency_id: "ARS", transaction_amount: viejo.deposit.amount, external_reference: makeRef(a.body.id, viejo.created) });
  assert.equal(r.outcome, "orphan");
  assert.equal(await stores.turnos.get(a.body.id, { type: "json" }), null);
});
