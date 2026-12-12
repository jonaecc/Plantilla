// Reintentos: la misma reserva que llega dos veces (se cortó internet, doble toque) se reconoce como propia.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHandler, MAX_PER_IP_PER_DAY } from "../netlify/lib/handler.mjs";
import { cancelTurno } from "../netlify/lib/turno.mjs";
import { bookableDays, dowOf } from "../public/shared/rules.mjs";
import { DEFAULT_CONFIG } from "./fixture.mjs";
import { fakeStores } from "./helpers.mjs";

const DAY = bookableDays().filter((d) => dowOf(d) !== 6 && dowOf(d) !== 0).at(-1);
const ID = "0123456789abcdef0123456789abcdef";

async function setup({ deposit = {}, mp = null } = {}) {
  const stores = fakeStores();
  await stores.config.setJSON("settings", {
    ...DEFAULT_CONFIG,
    services: [{ n: "Kapping", min: 90, price: 20000 }],
    deposit: { ...DEFAULT_CONFIG.deposit, ...deposit },
  });
  const h = createHandler(stores, { mp });
  const post = async (extra = {}) => {
    const body = { service: "Kapping", name: "Ana Pérez", phone: "2944123456", date: DAY, time: "09:00", intento: ID, ...extra };
    const r = await h(new Request("http://x/api/turnos", { method: "POST", body: JSON.stringify(body) }), { ip: "1.1.1.1" });
    return { status: r.status, body: await r.json() };
  };
  return { stores, post };
}
const cuantos = async (stores) => (await stores.turnos.list()).blobs.length;

test("reintentar la misma reserva la reconoce como propia", async () => {
  const { stores, post } = await setup();
  const a = await post(), b = await post();
  assert.equal(a.status, 201);
  assert.deepEqual(b, a);
  assert.equal(await cuantos(stores), 1);
});

test("dos envíos a la vez: un solo turno y ninguno ve 'horario ocupado'", async () => {
  const { stores, post } = await setup();
  const rs = await Promise.all([post(), post()]);
  assert.deepEqual(rs.map((r) => r.status), [201, 201]);
  assert.equal(await cuantos(stores), 1);
});

test("otra persona u otro dato sigue viendo el horario ocupado", async () => {
  const { post } = await setup();
  await post();
  assert.equal((await post({ intento: "f".repeat(32) })).status, 409);
  assert.equal((await post({ name: "Otra Persona" })).status, 409);
  assert.equal((await post({ intento: undefined })).status, 409);
});

test("los reintentos no gastan el tope diario", async () => {
  const { post } = await setup();
  for (let i = 0; i < MAX_PER_IP_PER_DAY + 2; i++) assert.equal((await post()).status, 201);
});

test("si el turno se canceló, el mismo intento reserva de nuevo", async () => {
  const { stores, post } = await setup();
  const a = await post();
  await cancelTurno(stores, a.body.id);
  assert.equal((await post()).status, 201);
  assert.equal(await cuantos(stores), 1);
});

test("con Mercado Pago, el reintento devuelve el mismo link de pago", async () => {
  let cobros = 0;
  const mp = { configured: true, async createPreference() { cobros++; return { id: "p", url: "https://www.mercadopago.com.ar/x" }; }, async getPayment() { return null; } };
  const { post } = await setup({ deposit: { enabled: true, method: "mercadopago" }, mp });
  const a = await post(), b = await post();
  assert.equal(a.status, 201);
  assert.deepEqual(b.body.pay, a.body.pay);
  assert.equal(cobros, 1);
});
