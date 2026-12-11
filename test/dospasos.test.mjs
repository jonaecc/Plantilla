// Segundo paso al ingresar al panel (app autenticadora): todo contra el código real, con almacenes en memoria.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAdminHandler } from "../netlify/lib/admin-handler.mjs";
import { codeFor, stepAt } from "../core/totp.mjs";
import { DEFAULT_CONFIG } from "./fixture.mjs";
import { fakeStores } from "./helpers.mjs";

const PASS = "clave-super-larga-1234";

const H = { "x-requested-with": "turnos" };

async function setup(opts = {}) {
  const stores = fakeStores();
  await stores.config.setJSON("settings", { ...DEFAULT_CONFIG });
  const admin = createAdminHandler(stores, { adminToken: PASS, ...opts });
  const call = async (method, route, { body, cookie, ip = "1.1.1.1" } = {}) => {
    const r = await admin(new Request("http://x/api/admin/" + route, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(cookie ? { cookie } : {}), ...H },
    }), { ip });
    return { status: r.status, headers: r.headers, body: await r.json() };
  };
  const ck = (r) => r.headers.get("set-cookie")?.split(";")[0];
  const login = (extra = {}, ip) => call("POST", "login", { body: { password: PASS, ...extra }, ip });
  const sesion = ck(await login());
  return { stores, call, login, sesion, ck, as: (m, r, o = {}) => call(m, r, { cookie: sesion, ...o }) };
}

async function conDosPasos(opts) {
  const t = await setup(opts);
  const ini = await t.as("POST", "2fa-iniciar");
  assert.equal(ini.status, 200);
  assert.match(ini.body.secret, /^[A-Z2-7]{32}$/);
  assert.match(ini.body.uri, /^otpauth:\/\/totp\//);
  const act = await t.as("POST", "2fa-activar", { body: { code: codeFor(ini.body.secret, stepAt()) } });
  assert.equal(act.status, 200);
  // para reusar códigos de la ventana actual en las pruebas, se "olvida" el último usado
  const reiniciarUso = async () => { const r = await t.stores.config.get("twofa", { type: "json" }); await t.stores.config.setJSON("twofa", { ...r, lastStep: -1 }); };
  await reiniciarUso();
  return { ...t, secret: ini.body.secret, reiniciarUso, codigo: (d = 0) => codeFor(ini.body.secret, stepAt() + d) };
}

test("las rutas del segundo paso devuelven 401 sin sesión", async () => {
  const { call } = await setup();
  for (const r of ["2fa", "2fa-iniciar", "2fa-activar", "2fa-desactivar"]) for (const m of ["GET", "POST", "PUT", "DELETE"]) {
    assert.equal((await call(m, r, { body: m === "GET" ? undefined : {} })).status, 401, `${m} ${r}`);
  }
});

test("2FA: activarlo exige un código bueno y cierra las otras sesiones abiertas", async () => {
  const t = await setup();
  assert.equal((await t.as("GET", "2fa")).body.activo, false);
  const ini = await t.as("POST", "2fa-iniciar");
  assert.equal((await t.as("POST", "2fa-activar", { body: { code: "000000" } })).status, 400);
  assert.equal((await t.as("POST", "2fa-activar", { body: { code: codeFor(ini.body.secret, stepAt()) } })).status, 200);
  assert.equal((await t.as("GET", "config")).status, 401, "la sesión vieja deja de valer");
  assert.equal((await t.call("GET", "2fa", { cookie: t.ck(await t.login({ code: codeFor(ini.body.secret, stepAt() + 1) })) })).body.activo, true);
});

test("2FA: sin pedir activar antes no se puede confirmar; y vence a los 10 minutos", async () => {
  const t = await setup();
  assert.equal((await t.as("POST", "2fa-activar", { body: { code: "123456" } })).status, 400);
  const ini = await t.as("POST", "2fa-iniciar");
  const p = await t.stores.limites.get("twofa_pending", { type: "json" });
  await t.stores.limites.setJSON("twofa_pending", { ...p, exp: Date.now() - 1 });
  const r = await t.as("POST", "2fa-activar", { body: { code: codeFor(ini.body.secret, stepAt()) } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /10 minutos/);
});

test("2FA: con la clave sola no se entra; con clave y código correcto sí", async () => {
  const t = await conDosPasos();
  const sola = await t.login();
  assert.equal(sola.status, 401);
  assert.equal(sola.body.need2fa, true);
  assert.equal(sola.headers.get("set-cookie"), null, "no entrega sesión");
  const mal = await t.login({ code: "000000" });
  assert.equal(mal.status, 401);
  assert.equal(mal.headers.get("set-cookie"), null);
  const bien = await t.login({ code: t.codigo() });
  assert.equal(bien.status, 200);
  assert.equal((await t.call("GET", "config", { cookie: t.ck(bien) })).status, 200);
});

test("2FA: el código correcto con la clave equivocada tampoco entra y no revela nada", async () => {
  const t = await conDosPasos();
  const r = await t.call("POST", "login", { body: { password: "clave-equivocada-1234", code: t.codigo() } });
  assert.equal(r.status, 401);
  assert.equal(r.body.need2fa, undefined);
});

test("2FA: un código usado no sirve otra vez", async () => {
  const t = await conDosPasos();
  const c = t.codigo();
  assert.equal((await t.login({ code: c })).status, 200);
  const otra = await t.login({ code: c });
  assert.equal(otra.status, 401);
  assert.equal(otra.headers.get("set-cookie"), null);
});

test("2FA: códigos mal escritos bloquean (por conexión y en total)", async () => {
  const t = await conDosPasos();
  const estados = [];
  for (let i = 0; i < 6; i++) estados.push((await t.login({ code: "00000" + i }, "7.7.7.7")).status);
  assert.deepEqual(estados, [401, 401, 401, 401, 401, 429]);
  const t2 = await conDosPasos();
  for (let i = 0; i < 5; i++) await t2.login({ code: "11111" + i }, "10.0.0." + i);
  assert.equal((await t2.login({ code: t2.codigo() }, "10.9.9.9")).status, 429, "aunque el código sea bueno, hay un bloqueo general");
});

test("2FA: desactivar exige un código bueno; después se entra solo con la clave", async () => {
  const t = await conDosPasos();
  const sesion = t.ck(await t.login({ code: t.codigo() }));
  await t.reiniciarUso();
  assert.equal((await t.call("POST", "2fa-desactivar", { cookie: sesion, body: { code: "000000" } })).status, 400);
  assert.equal((await t.call("POST", "2fa-desactivar", { cookie: sesion })).status, 400, "sin código no se puede");
  assert.equal((await t.call("POST", "2fa-desactivar", { cookie: sesion, body: { code: t.codigo() } })).status, 200);
  assert.equal((await t.login()).status, 200);
});

test("2FA: el interruptor de emergencia (ADMIN_2FA=off) permite entrar solo con la clave", async () => {
  const t = await conDosPasos();
  const apagado = createAdminHandler(t.stores, { adminToken: PASS, twoFactorOff: true });
  const r = await apagado(new Request("http://x/api/admin/login", { method: "POST", body: JSON.stringify({ password: PASS }), headers: H }), { ip: "3.3.3.3" });
  assert.equal(r.status, 200);
  const cookie = r.headers.get("set-cookie").split(";")[0];
  const st = await apagado(new Request("http://x/api/admin/2fa", { headers: { cookie } }), {});
  assert.deepEqual(await st.json(), { activo: true, apagado: true });
});

test("2FA: la clave del segundo paso no aparece en la configuración", async () => {
  const t = await conDosPasos();
  const cookie = t.ck(await t.login({ code: t.codigo() }));
  const r = await t.call("GET", "config", { cookie });
  assert.ok(!JSON.stringify(r.body).includes(t.secret));
});
