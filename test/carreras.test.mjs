// Pruebas de carreras: cosas que pasan "a la vez" (dos pagos, un pago y una acción del panel, doble clic, ráfagas, cortes a la mitad).
// Cada una arma el momento justo en que dos operaciones se cruzan y comprueba que el turno y el horario quedan bien.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHandler, MAX_PER_IP_PER_DAY } from "../netlify/lib/handler.mjs";
import { createAdminHandler } from "../netlify/lib/admin-handler.mjs";
import { listOrphans, makeMp, parseRef } from "../netlify/lib/mp.mjs";
import { applyPayment, releaseExpired } from "../netlify/lib/turno.mjs";
import { saveTwoFa } from "../core/auth.mjs";
import { codeFor, newSecret, stepAt } from "../core/totp.mjs";
import { DEFAULT_CONFIG } from "./fixture.mjs";
import { bookableDays, dowOf } from "../public/shared/rules.mjs";
import { fakeStores } from "./helpers.mjs";

const PASS = "clave-super-larga-1234";
// Sin sábados: tienen otros horarios y las pruebas usan los de semana
const DAYS = bookableDays().filter((d) => dowOf(d) !== 6);
const DAY = DAYS.at(-1), DAY2 = DAYS.at(-2), DAY3 = DAYS.at(-3);
const ORIGIN = "https://negocio.example";
const MIN = 60000;
const idDe = (date, time) => `${date}_${time.replace(":", "")}`;

function fakeMp() {
  const mp = { configured: true, async createPreference() { return { id: "pref", url: "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref" }; }, async getPayment() { return null; } };
  return mp;
}

async function setup({ deposit = {} } = {}) {
  const stores = fakeStores();
  await stores.config.setJSON("settings", {
    ...DEFAULT_CONFIG,
    services: [{ n: "Kapping", min: 90, price: 20000 }],
    deposit: { enabled: true, method: "mercadopago", percent: 30, holdMinutes: 30, ...deposit },
  });
  const mp = fakeMp();
  const pub = createHandler(stores, { mp, siteUrl: ORIGIN });
  const admin = createAdminHandler(stores, { adminToken: PASS, mp, siteUrl: ORIGIN });
  const book = async (date = DAY, time = "09:00", ip = Math.random() + "") => {
    const r = await pub(new Request(ORIGIN + "/api/turnos", { method: "POST", body: JSON.stringify({ service: "Kapping", name: "Ana Pérez", phone: "2944123456", date, time }) }), { ip });
    return { status: r.status, body: await r.json() };
  };
  const call = (method, route, { body, cookie, ip = "1.1.1.1" } = {}) =>
    admin(new Request(ORIGIN + "/api/admin/" + route, { method, body: body ? JSON.stringify(body) : undefined, headers: { ...(cookie ? { cookie } : {}), "x-requested-with": "turnos" } }), { ip });
  const cookie = (await call("POST", "login", { body: { password: PASS } })).headers.get("set-cookie").split(";")[0];
  const adm = async (method, route, body) => {
    const r = await call(method, route, { body, cookie });
    return { status: r.status, body: await r.json() };
  };
  const accion = (id, action, extra = {}) => adm("POST", "turno", { id, action, ...extra });
  const pay = (ref, extra = {}) => ({ id: 100, status: "approved", transaction_amount: 6000, currency_id: "ARS", external_reference: ref, ...extra });
  const vivo = (id) => stores.turnos.get(id, { type: "json" });
  const holdDe = async (id) => (await stores.limites.list({ prefix: "hold_" + id })).blobs.length;
  return { stores, pub, admin, call, adm, book, accion, pay, vivo, holdDe };
}

test("[A] dos pagos distintos que llegan a la vez para el mismo turno: uno confirma y el otro queda para devolver", async () => {
  const { book, stores, pay } = await setup();
  const { body } = await book();
  const ref = body.pay.ref;
  const rs = await Promise.all([applyPayment(stores, pay(ref, { id: 100 })), applyPayment(stores, pay(ref, { id: 200 }))]);
  assert.deepEqual(rs.map((r) => r.outcome).sort(), ["confirmed", "orphan"]);
  const ganador = rs.find((r) => r.outcome === "confirmed").turno.deposit.paymentId;
  assert.equal((await stores.turnos.get(parseRef(ref).id, { type: "json" })).deposit.paymentId, ganador, "el segundo pago no pisa al primero");
  assert.equal((await listOrphans(stores)).length, 1);
});

test("[A] el mismo pago avisado cinco veces a la vez: se confirma una sola vez y no queda nada para devolver", async () => {
  const { book, stores, pay } = await setup();
  const { body } = await book();
  const p = pay(body.pay.ref);
  const rs = await Promise.all(Array.from({ length: 5 }, () => applyPayment(stores, p)));
  assert.equal(rs.filter((r) => r.outcome === "confirmed").length, 1);
  assert.equal(rs.filter((r) => r.outcome === "already").length, 4);
  assert.equal((await listOrphans(stores)).length, 0);
});

test("[B] dos vencimientos a la vez liberan el horario una sola vez", async () => {
  const { book, stores } = await setup();
  await book(DAY, "09:00");
  const t = Date.now() + 120 * MIN;
  const rs = await Promise.all([releaseExpired(stores, t), releaseExpired(stores, t)]);
  assert.equal(rs[0] + rs[1], 1, "solo uno de los dos cancela");
  assert.equal((await stores.archivo.list()).blobs.length, 1);
});

test("[B] un pago que entra justo antes de liberar el horario por falta de pago: el turno no se cancela", async () => {
  const { book, stores, pay, vivo } = await setup();
  const { body } = await book();
  const id = parseRef(body.pay.ref).id;
  const orig = stores.turnos.setJSON.bind(stores.turnos);
  let primero = true;
  stores.turnos.setJSON = async (k, ...a) => { // el pago entra justo antes de que el vencimiento marque el turno como cancelado
    if (primero && k === id) { primero = false; await applyPayment(stores, pay(body.pay.ref)); }
    return orig(k, ...a);
  };
  await releaseExpired(stores, Date.now() + 120 * MIN);
  const rec = await vivo(id);
  assert.ok(rec, "un turno pagado no puede quedar liberado");
  assert.equal(rec?.status, "confirmado");
  assert.equal((await listOrphans(stores)).length, 0);
});

test("[C] una acción del panel no pisa un pago que entra justo en ese momento", async () => {
  const { book, stores, pay, accion, vivo } = await setup();
  const { body } = await book();
  const id = parseRef(body.pay.ref).id;
  const orig = stores.turnos.setJSON.bind(stores.turnos);
  let enCurso = false, listo = false;
  stores.turnos.setJSON = async (...a) => {
    if (!listo && !enCurso) { enCurso = true; await applyPayment(stores, pay(body.pay.ref, { id: 555 })); listo = true; }
    return orig(...a);
  };
  assert.equal((await accion(id, "recordado")).status, 200);
  const rec = await vivo(id);
  assert.equal(rec.deposit.paid, true, "el pago no se perdió");
  assert.equal(rec.status, "confirmado");
  assert.ok(rec.reminderAt, "la marca del panel tampoco se perdió");
});

test("[C] dos acciones del panel a la vez sobre el mismo turno: las dos quedan guardadas", async () => {
  const { book, accion, vivo } = await setup();
  const { body } = await book();
  const id = parseRef(body.pay.ref).id;
  const rs = await Promise.all([accion(id, "recordado"), accion(id, "estado", { estado: "confirmado" })]);
  assert.deepEqual(rs.map((r) => r.status), [200, 200]);
  const rec = await vivo(id);
  assert.ok(rec.reminderAt, "se perdió la marca de recordatorio");
  assert.equal(rec.status, "confirmado", "se perdió el cambio de estado");
});

test("[D] cancelar dos veces a la vez archiva una sola vez y el segundo aviso dice que ya no existe", async () => {
  const { book, accion, stores } = await setup();
  const { body } = await book();
  const id = parseRef(body.pay.ref).id;
  const rs = await Promise.all([accion(id, "cancelar"), accion(id, "cancelar")]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 404]);
  assert.equal((await stores.archivo.list()).blobs.length, 1);
});

test("[D] una cancelación que se cortó a la mitad se termina al repetirla y deja una sola copia archivada", async () => {
  const { book, accion, stores, vivo } = await setup();
  const { body } = await book();
  const id = parseRef(body.pay.ref).id;
  const orig = stores.turnos.delete.bind(stores.turnos);
  let corto = true;
  stores.turnos.delete = async (...a) => { if (corto) { corto = false; throw new Error("corte"); } return orig(...a); };
  await accion(id, "cancelar").catch(() => {});
  const r = await accion(id, "cancelar");
  assert.equal(r.status, 404, "ya estaba cancelado: el segundo intento termina de limpiar y avisa que ya no existe");
  assert.equal(await vivo(id), null);
  assert.equal((await stores.archivo.list()).blobs.length, 1);
});

test("[E] reprogramar a dos horarios a la vez (doble clic): queda una sola copia", async () => {
  const { adm, accion, stores, book } = await setup({ deposit: { enabled: false } });
  const r0 = await adm("POST", "turno-nuevo", { service: "Kapping", name: "Ana", phone: "2944123456", date: DAY, time: "09:00" });
  assert.equal(r0.status, 201, JSON.stringify(r0.body));
  const id = idDe(DAY, "09:00");
  const rs = await Promise.all([
    accion(id, "reprogramar", { date: DAY2, time: "11:00" }),
    accion(id, "reprogramar", { date: DAY3, time: "11:00" }),
  ]);
  // El turno se mueve una sola vez: el segundo clic llega a un horario que ya no tiene ese turno
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 404], "respuestas " + rs.map((r) => r.status));
  const vivos = (await stores.turnos.list()).blobs;
  assert.equal(vivos.length, 1, "el mismo turno quedó en " + vivos.length + " horarios: " + vivos.map((b) => b.key).join(", "));
});

test("[E] reprogramar mientras otra pestaña cancela: el turno cancelado no revive", async () => {
  const { adm, accion, stores } = await setup({ deposit: { enabled: false } });
  await adm("POST", "turno-nuevo", { service: "Kapping", name: "Ana", phone: "2944123456", date: DAY, time: "09:00" });
  const id = idDe(DAY, "09:00");
  const orig = stores.turnos.setJSON.bind(stores.turnos);
  let hecho = false;
  stores.turnos.setJSON = async (k, ...a) => {
    if (!hecho && k === id) { hecho = true; await accion(id, "cancelar"); } // la cancelación entra justo antes de que se marque el movimiento
    return orig(k, ...a);
  };
  await accion(id, "reprogramar", { date: DAY2, time: "11:00" });
  assert.equal((await stores.turnos.list()).blobs.length, 0, "el turno cancelado reapareció en el horario nuevo");
});

test("[E] una reprogramación que se cortó a la mitad se termina al repetirla: queda una sola copia", async () => {
  const { adm, accion, stores } = await setup({ deposit: { enabled: false } });
  await adm("POST", "turno-nuevo", { service: "Kapping", name: "Ana", phone: "2944123456", date: DAY, time: "09:00" });
  const id = idDe(DAY, "09:00");
  const orig = stores.turnos.delete.bind(stores.turnos);
  let corto = true;
  stores.turnos.delete = async (...a) => { if (corto) { corto = false; throw new Error("corte"); } return orig(...a); };
  await accion(id, "reprogramar", { date: DAY2, time: "11:00" }).catch(() => {});
  await accion(id, "reprogramar", { date: DAY2, time: "11:00" }).catch(() => {});
  const vivos = (await stores.turnos.list()).blobs;
  assert.equal(vivos.length, 1, "quedó en " + vivos.length + " horarios: " + vivos.map((b) => b.key).join(", "));
});

test("[F] ráfaga de reservas desde la misma red: el tope diario se respeta aunque lleguen a la vez", async () => {
  const { book } = await setup({ deposit: { enabled: false } });
  const horas = ["09:00", "11:00", "13:00", "15:00", "17:30", "19:30"];
  const pedidos = [...DAYS.slice(-3).flatMap((d) => horas.map((h) => [d, h]))].slice(0, MAX_PER_IP_PER_DAY * 3);
  const rs = await Promise.all(pedidos.map(([d, h]) => book(d, h, "8.8.8.8")));
  assert.equal(rs.filter((r) => r.status === 201).length, MAX_PER_IP_PER_DAY);
  assert.equal(rs.filter((r) => r.status === 429).length, MAX_PER_IP_PER_DAY * 2);
});

test("[F] las reservas rechazadas por horario ocupado no gastan el tope diario de la red", async () => {
  const { book } = await setup({ deposit: { enabled: false } });
  const rs = await Promise.all(Array.from({ length: 4 }, () => book(DAY, "09:00", "6.6.6.6")));
  assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409, 409, 409]);
  for (const h of ["11:00", "13:00", "15:00"]) assert.equal((await book(DAY, h, "6.6.6.6")).status, 201, h);
  assert.equal((await book(DAY, "17:30", "6.6.6.6")).status, 429);
});

test("[G] notas de dos clientas guardadas a la vez: quedan las dos", async () => {
  const { adm, stores } = await setup();
  const rs = await Promise.all([
    adm("POST", "clienta-nota", { key: "2944111111", notes: "prefiere la mañana" }),
    adm("POST", "clienta-nota", { key: "2944222222", notes: "alérgica al acrílico" }),
  ]);
  assert.deepEqual(rs.map((r) => r.status), [200, 200]);
  assert.deepEqual(await stores.clientas.get("notas", { type: "json" }), { 2944111111: "prefiere la mañana", 2944222222: "alérgica al acrílico" });
});

test("[G] Ajustes guardado con una versión vieja avisa en vez de pisar lo que otro guardó", async () => {
  const { adm } = await setup();
  const cfg = (await adm("GET", "config")).body;
  assert.ok(cfg.version, "la pantalla no recibe una versión de lo guardado para detectar cambios de otra persona");
});

test("[H] ráfaga de claves incorrectas a la vez: solo se evalúan los intentos permitidos", async () => {
  const { call } = await setup();
  const rs = await Promise.all(Array.from({ length: 40 }, () => call("POST", "login", { body: { password: "incorrecta-" + Math.random() }, ip: "9.9.9.9" })));
  const evaluados = rs.filter((r) => r.status === 401).length;
  assert.ok(evaluados <= 5, "se evaluaron " + evaluados + " claves antes de bloquear (el límite es 5)");
});

test("[H] el mismo código del segundo paso usado en dos ingresos a la vez entra una sola vez", async () => {
  const { call, stores } = await setup();
  const secret = newSecret();
  await saveTwoFa(stores, { secret, lastStep: -1, since: 1 });
  const code = codeFor(secret, stepAt());
  const rs = await Promise.all([
    call("POST", "login", { body: { password: PASS, code }, ip: "4.4.4.4" }),
    call("POST", "login", { body: { password: PASS, code }, ip: "4.4.4.5" }),
  ]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 401], "el mismo código entró dos veces");
});

test("[I] dos personas reservando el mismo horario a la vez: solo una se queda con él", async () => {
  const { book } = await setup({ deposit: { enabled: false } });
  const rs = await Promise.all([book(DAY, "13:00"), book(DAY, "13:00"), book(DAY, "13:00")]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409, 409]);
});

test("[J] si se corta justo después de guardar la reserva y antes de anotar la espera de pago, no queda un horario trabado para siempre", async () => {
  const { book, stores, pub } = await setup();
  const orig = stores.limites.setJSON.bind(stores.limites);
  let corto = true;
  stores.limites.setJSON = async (k, ...a) => { if (corto && k.startsWith("hold_")) { corto = false; throw new Error("corte"); } return orig(k, ...a); };
  await book(DAY, "09:00").catch(() => {});
  const vivos = (await stores.turnos.list()).blobs;
  const holds = (await stores.limites.list({ prefix: "hold_" })).blobs;
  const trabado = vivos.length > 0 && holds.length === 0;
  assert.ok(!trabado, "quedó una reserva pendiente de pago sin vencimiento: nadie la va a liberar");
});

test("[K] un horario vencido sin pagar no impide cargar un turno a mano en ese horario", async () => {
  const { book, stores, adm } = await setup();
  await book(DAY, "09:00");
  for (const { key } of (await stores.limites.list({ prefix: "hold_" })).blobs) {
    const h = await stores.limites.get(key, { type: "json" });
    await stores.limites.setJSON(key, { ...h, until: Date.now() - 120 * MIN }); // la espera ya venció
  }
  const r = await adm("POST", "turno-nuevo", { service: "Kapping", name: "Lu", phone: "2944000000", date: DAY, time: "09:00" });
  assert.equal(r.status, 201, "el panel dice: " + (r.body.error || r.status));
});

test("[K] un horario vencido sin pagar no impide reprogramar otro turno a ese horario", async () => {
  const { book, stores, adm, accion } = await setup();
  await book(DAY, "09:00");
  for (const { key } of (await stores.limites.list({ prefix: "hold_" })).blobs) {
    const h = await stores.limites.get(key, { type: "json" });
    await stores.limites.setJSON(key, { ...h, until: Date.now() - 120 * MIN });
  }
  await adm("POST", "turno-nuevo", { service: "Kapping", name: "Lu", phone: "2944000000", date: DAY2, time: "11:00" });
  const r = await accion(idDe(DAY2, "11:00"), "reprogramar", { date: DAY, time: "09:00" });
  assert.equal(r.status, 200, "el panel dice: " + (r.body.error || r.status));
});

test("[D] una pantalla vieja no puede cancelar el turno de otra persona que ahora ocupa ese horario", async () => {
  const { adm, accion, vivo, stores } = await setup({ deposit: { enabled: false } });
  await adm("POST", "turno-nuevo", { service: "Kapping", name: "Ana", phone: "2944123456", date: DAY, time: "09:00" });
  const id = idDe(DAY, "09:00");
  const vieja = (await vivo(id)).created; // lo que la pantalla de Ana tiene a la vista
  assert.equal((await accion(id, "cancelar")).status, 200);
  await new Promise((ok) => setTimeout(ok, 5));
  await adm("POST", "turno-nuevo", { service: "Kapping", name: "Beto", phone: "2944999999", date: DAY, time: "09:00" });
  const r = await accion(id, "cancelar", { created: vieja });
  assert.equal(r.status, 404, "la pantalla vieja no puede tocar el turno nuevo");
  assert.equal((await vivo(id))?.name, "Beto");
  assert.equal((await stores.archivo.list()).blobs.length, 1);
});

test("[D] una cancelación que termina tarde no borra la reserva de quien ya tomó el horario", async () => {
  const { adm, accion, stores, vivo } = await setup({ deposit: { enabled: false } });
  await adm("POST", "turno-nuevo", { service: "Kapping", name: "Ana", phone: "2944123456", date: DAY, time: "09:00" });
  const id = idDe(DAY, "09:00");
  // El primer intento se corta justo antes de borrar el horario
  const orig = stores.turnos.delete.bind(stores.turnos);
  let corto = true;
  stores.turnos.delete = async (...a) => { if (corto) { corto = false; throw new Error("corte"); } return orig(...a); };
  await accion(id, "cancelar").catch(() => {});
  // Otra persona termina la cancelación y alguien más reserva ese horario...
  assert.equal((await accion(id, "cancelar")).status, 404);
  const r = await adm("POST", "turno-nuevo", { service: "Kapping", name: "Beto", phone: "2944999999", date: DAY, time: "09:00" });
  assert.equal(r.status, 201);
  // ...y un tercer intento de cancelar "el turno viejo" no toca el nuevo
  assert.equal((await accion(id, "cancelar", { created: 1 })).status, 404);
  assert.equal((await vivo(id))?.name, "Beto");
});
