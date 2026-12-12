// API del panel: /api/admin/*  (solo con sesión iniciada, salvo login).
import {
  addDays, isSlotOpen, normalizeConfig, slotId, todayAR, validateBooking,
} from "../../public/shared/rules.mjs";
import { json, readJson } from "../../core/http.mjs";
import { newSecret, otpauthUrl, verifyCode } from "../../core/totp.mjs";
import {
  GLOBAL_2FA, checkPassword, claimStep, clearCookie, clearFails, deletePending, deleteTwoFa, hasSession, loadPending, loadTwoFa, lockState, makeCookie,
  MAX_FAILS, panelEnabled, refundAttempt, reserveAttempt, savePending, saveTwoFa,
} from "../../core/auth.mjs";
import {
  buildClients, configVersion, loadConfig, newRecord, readRange, saveClientNote, saveConfig, CLIENT_WINDOW_DAYS,
} from "./data.mjs";
import { computeMetrics, pendingDeposits } from "./metrics.mjs";
import { dismissOrphan, listOrphans } from "./mp.mjs";
import { cancelTurno, changeStatus, createTurno, recordDeposit, releaseExpired, rescheduleTurno, updateTurno } from "./turno.mjs";
import { CALLBACK_PATH, deleteConnection, startConnect } from "../../core/mp-oauth.mjs";
import { MAIL_ERRORS } from "../../core/mail.mjs";
import { buildReminderEmail, confirmadosDe } from "./reminders.mjs";

const ID_RE = /^\d{4}-\d{2}-\d{2}_\d{4}$/;

export function createAdminHandler(stores, { adminToken = "", sessionSecret = "", mp = null, oauth = null, mailer = null, siteUrl = "", twoFactorOff = false } = {}) {
  const { limites } = stores;

  return async (req, context = {}) => {
    const route = new URL(req.url).pathname.replace(/^\/api\/admin\/?/, "").replace(/\/$/, "");
    const m = req.method;
    const now = new Date();
    // Segundo paso: ADMIN_2FA=off en Netlify lo apaga (para no quedarse afuera si se pierde el celular)
    const guardado = await loadTwoFa(stores);
    const twofa = twoFactorOff ? null : guardado;
    const epoch = twofa ? String(twofa.since || 1) : "";

    // ---------- Login (único endpoint sin sesión) ----------
    if (route === "login" && m === "POST") {
      if (req.headers.get("x-requested-with") !== "turnos") return json({ error: "Pedido no permitido." }, 403);
      const lock = await lockState(limites, context.ip);
      if (lock.locked) {
        return json({ error: "Demasiados intentos. Probá de nuevo más tarde.", retryAfter: lock.retryAfter }, 429, { "retry-after": String(lock.retryAfter) });
      }
      const { body, error: bad } = await readJson(req, 500);
      if (bad) return bad;
      // El intento se reserva ANTES de mirar la clave y en un solo paso: si llegan cientos de pedidos juntos, solo se evalúan los permitidos
      const intento = await reserveAttempt(limites, context.ip);
      if (intento.locked) {
        return json({ error: "Demasiados intentos. Probá de nuevo más tarde.", retryAfter: intento.retryAfter }, 429, { "retry-after": String(intento.retryAfter) });
      }
      const aviso = () => {
        const left = MAX_FAILS - (intento.fails % MAX_FAILS);
        return left <= 2 ? { warn: `Te quedan ${left} intentos antes de un bloqueo temporal.` } : {};
      };
      if (!checkPassword(adminToken, typeof body?.password === "string" ? body.password : "")) {
        return json({ error: "Clave incorrecta.", ...aviso() }, 401);
      }
      if (twofa) {
        // Clave bien, falta el código de la app: ese paso no es un error, no cuenta como intento fallido
        const code = typeof body?.code === "string" ? body.code : "";
        if (!code.trim()) {
          await refundAttempt(limites, context.ip, intento);
          return json({ need2fa: true, error: "Ingresá el código de tu app autenticadora." }, 401);
        }
        const global = await reserveAttempt(limites, GLOBAL_2FA);
        if (global.locked) {
          await refundAttempt(limites, context.ip, intento);
          return json({ error: "Demasiados códigos incorrectos. Probá de nuevo más tarde.", retryAfter: global.retryAfter }, 429, { "retry-after": String(global.retryAfter) });
        }
        const step = verifyCode(twofa.secret, code, { now: now.getTime(), lastStep: twofa.lastStep ?? -1 });
        if (step === null) return json({ need2fa: true, error: "Código incorrecto.", ...aviso() }, 401);
        // Cada código sirve una sola vez, también si llegan dos ingresos a la vez con el mismo
        if (!(await claimStep(stores, step))) return json({ need2fa: true, error: "Ese código ya se usó. Esperá a que la app muestre el siguiente." }, 401);
        await clearFails(limites, GLOBAL_2FA);
      }
      await clearFails(limites, context.ip);
      return json({ ok: true }, 200, { "set-cookie": makeCookie(adminToken, sessionSecret, now.getTime(), epoch) });
    }

    if (route === "logout" && m === "POST") return json({ ok: true }, 200, { "set-cookie": clearCookie() });

    // ---------- Todo lo demás exige sesión ----------
    if (!panelEnabled(adminToken) || !hasSession(req, adminToken, sessionSecret, now.getTime(), epoch)) return json({ error: "No autorizado." }, 401);
    // Los cambios exigen un encabezado propio: bloquea pedidos armados desde otros sitios (CSRF)
    if (m !== "GET" && req.headers.get("x-requested-with") !== "turnos") return json({ error: "Pedido no permitido." }, 403);

    // ---------- Segundo paso (app autenticadora) ----------
    if (route.startsWith("2fa")) {
      // Algunos pedidos (como "iniciar") viajan sin cuerpo: se acepta vacío, pero nunca un JSON roto ni uno grande
      let b = {};
      if (m !== "GET") {
        const raw = await req.text();
        if (raw.length > 300) return json({ error: "Datos inválidos." }, 413);
        if (raw.trim()) { try { b = JSON.parse(raw); } catch { return json({ error: "Datos inválidos." }, 400); } }
      }
      if (route === "2fa" && m === "GET") return json({ activo: !!guardado, apagado: !!(guardado && twoFactorOff) });
      if (m !== "POST") return json({ error: "No encontrado." }, 404);
      const salon = (await loadConfig(stores)).salon;
      // Pedir o confirmar un código vale solo con la sesión; sacarlo exige además un código bueno y cuenta como intento
      if (route === "2fa-iniciar") {
        if (guardado) return json({ error: "El segundo paso ya está activado." }, 400);
        const secret = newSecret();
        await savePending(stores, secret, now.getTime());
        return json({ ok: true, secret, uri: otpauthUrl(secret, "panel", salon || "Turnos") });
      }
      const code = typeof b?.code === "string" ? b.code : "";
      if (route === "2fa-activar") {
        if (guardado) return json({ error: "El segundo paso ya está activado." }, 400);
        const pend = await loadPending(stores, now.getTime());
        if (!pend) return json({ error: "Pasaron más de 10 minutos. Empezá de nuevo." }, 400);
        const step = verifyCode(pend.secret, code, { now: now.getTime() });
        if (step === null) return json({ error: "Ese código no coincide. Revisá que la app muestre el de este negocio y probá con el siguiente." }, 400);
        const nuevo = { secret: pend.secret, lastStep: step, since: now.getTime() };
        await saveTwoFa(stores, nuevo);
        await deletePending(stores);
        // Las sesiones abiertas antes dejan de valer; esta sigue abierta con una cookie nueva
        return json({ ok: true }, 200, { "set-cookie": makeCookie(adminToken, sessionSecret, now.getTime(), String(nuevo.since)) });
      }
      if (route === "2fa-desactivar") {
        if (!guardado) return json({ error: "El segundo paso no está activado." }, 400);
        const porIp = await reserveAttempt(limites, context.ip);
        if (porIp.locked) return json({ error: "Demasiados intentos. Probá de nuevo más tarde." }, 429);
        const global = await reserveAttempt(limites, GLOBAL_2FA);
        if (global.locked) {
          await refundAttempt(limites, context.ip, porIp);
          return json({ error: "Demasiados intentos. Probá de nuevo más tarde." }, 429);
        }
        const step = verifyCode(guardado.secret, code, { now: now.getTime(), lastStep: guardado.lastStep ?? -1 });
        if (step === null) return json({ error: "Código incorrecto." }, 400); // los dos intentos quedan contados
        await deleteTwoFa(stores);
        await clearFails(limites, GLOBAL_2FA);
        await clearFails(limites, context.ip);
        return json({ ok: true }, 200, { "set-cookie": makeCookie(adminToken, sessionSecret, now.getTime(), "") });
      }
      return json({ error: "No encontrado." }, 404);
    }


    const cfg = await loadConfig(stores);
    const hoy = todayAR(now);

    if (route === "me" && m === "GET") return json({ ok: true, salon: cfg.salon });

    // ---------- Resumen de inicio ----------
    if (route === "resumen" && m === "GET") {
      await releaseExpired(stores);
      const records = await readRange(stores, cfg, addDays(hoy, -CLIENT_WINDOW_DAYS));
      const futuros = records.filter((r) => !r.archived && r.date >= hoy && r.status !== "bloqueado");
      const clientas = await buildClients(stores, cfg, now);
      return json({
        hoy,
        salon: cfg.salon,
        turnosHoy: records.filter((r) => !r.archived && r.date === hoy),
        proximos7: futuros.filter((r) => r.date <= addDays(hoy, 7)).length,
        porConfirmar: futuros.filter((r) => r.status === "pendiente").length,
        sena: cfg.deposit.enabled ? pendingDeposits(records, now) : null,
        metricas: computeMetrics(records, cfg, 30, now),
        recontactar: clientas.filter((c) => c.recontact).slice(0, 6),
        pagosSinTurno: await listOrphans(stores), // pagos de seña que no encajan con ningún turno
        manana: { date: addDays(hoy, 1), turnos: confirmadosDe(records, addDays(hoy, 1)) }, // para mandar los recordatorios
      });
    }

    // ---------- Agenda ----------
    if (route === "agenda" && m === "GET") {
      await releaseExpired(stores);
      const hasta = addDays(hoy, cfg.daysAhead);
      const rows = (await readRange(stores, cfg, hoy, hasta)).filter((r) => !r.archived);
      return json({ hoy, hasta, config: cfg, turnos: rows });
    }

    // ---------- Acciones sobre un turno ----------
    if (route === "turno" && m === "POST") {
      const { body, error: bad } = await readJson(req, 1000);
      if (bad) return bad;
      const id = String(body?.id || "");
      if (!ID_RE.test(id)) return json({ error: "Id inválido." }, 400);
      // La pantalla puede mandar también la marca de nacimiento del turno que tiene a la vista (created): si el horario ya lo ocupa
      // otro turno (por ejemplo, se canceló y alguien reservó ahí), no se toca el equivocado.
      const created = Number.isFinite(body.created) ? body.created : null;
      // Estas acciones releen el turno y no pisan lo que haya entrado en el medio (por ejemplo, un pago de Mercado Pago)
      const responder = (r) => r.error ? json({ error: r.error }, r.status) : json({ ok: true, turno: { id: r.id, ...r.rec } });

      switch (body.action) {
        case "estado":
          return responder(await changeStatus(stores, cfg, id, { estado: body.estado }, { now: now.getTime(), created }));
        case "sena":
          return responder(await recordDeposit(stores, cfg, id, { paid: body.paid }, { now: now.getTime(), created }));
        case "recordado": {
          // Quien atiende mandó (o desmarca) el recordatorio por WhatsApp: se guarda para no repetirlo
          return responder(await updateTurno(stores, cfg, id, (rec) => {
            if (rec.status === "bloqueado") return { error: "Un horario bloqueado no tiene recordatorio.", status: 400 };
            rec.reminderAt = body.done === false ? null : now.getTime();
          }, { created }));
        }
        case "cancelar": {
          const c = await cancelTurno(stores, id, { now: now.getTime(), created });
          return c.error ? json({ error: c.error }, c.status) : json({ ok: true });
        }
        case "reprogramar":
          return responder(await rescheduleTurno(stores, cfg, id, { date: String(body.date || ""), time: String(body.time || "") }, { now, created }));
        default:
          return json({ error: "Acción inválida." }, 400);
      }
    }

    // ---------- Turno cargado a mano / horario bloqueado ----------
    if (route === "turno-nuevo" && m === "POST") {
      const { body, error: bad } = await readJson(req, 1000);
      if (bad) return bad;
      const id = slotId(String(body?.date || ""), String(body?.time || ""));
      if (body?.bloquear === true) {
        if (!isSlotOpen(cfg, body.date, body.time, now)) return json({ error: "Ese horario no está disponible." }, 400);
        const rec = { name: "Horario bloqueado", phone: "", service: "—", price: 0, date: body.date, time: body.time, created: Date.now(), status: "bloqueado", source: "manual" };
        const r = await createTurno(stores, id, rec);
        if (r.error) return json({ error: r.status === 409 && !r.pisado ? "Ese horario ya está ocupado." : r.error }, r.status);
        return json({ ok: true, id }, 201);
      }
      const { error, value } = validateBooking({ ...body, website: "" }, cfg, now);
      if (error) return json({ error }, 400);
      const rec = newRecord(value, cfg, "manual");
      const r = await createTurno(stores, slotId(value.date, value.time), rec);
      if (r.error) return json({ error: r.status === 409 && !r.pisado ? "Ese horario ya está ocupado." : r.error }, r.status);
      return json({ ok: true, id: slotId(value.date, value.time) }, 201);
    }

    // ---------- Clientes ----------
    if (route === "clientas" && m === "GET") return json({ clientas: await buildClients(stores, cfg, now) });
    if (route === "clienta-nota" && m === "POST") {
      const { body, error: bad } = await readJson(req, 1000);
      if (bad) return bad;
      const key = String(body?.key || "");
      if (!/^\+?\d{6,20}$/.test(key)) return json({ error: "Clienta inválida." }, 400);
      const note = String(body?.notes ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 500);
      if (!(await saveClientNote(stores, key, note))) return json({ error: "Hay mucha actividad en este momento. Probá de nuevo en unos segundos." }, 409);
      return json({ ok: true });
    }

    // ---------- Métricas ----------
    if (route === "metricas" && m === "GET") {
      const days = new URL(req.url).searchParams.get("dias") === "90" ? 90 : 30;
      const records = await readRange(stores, cfg, addDays(hoy, -CLIENT_WINDOW_DAYS));
      return json({ metricas: computeMetrics(records, cfg, days, now) });
    }

    // ---------- Ajustes ----------
    const origin = (siteUrl || new URL(req.url).origin).replace(/\/$/, "");
    const mpInfo = {
      configured: !!mp?.configured,
      source: mp?.source ?? (mp?.configured ? "token" : null), // "oauth" = cuenta conectada · "token" = clave cargada en Netlify
      userId: mp?.userId || "",
      needsReconnect: !!mp?.needsReconnect,
      webhookUrl: origin + "/api/mp/webhook",
      oauth: { available: !!oauth?.configured, redirectUri: origin + CALLBACK_PATH },
    };
    if (route === "mp-conectar" && m === "POST") {
      if (!oauth?.configured) return json({ error: "Falta cargar MP_CLIENT_ID y MP_CLIENT_SECRET en Netlify." }, 400);
      return json({ url: await startConnect(stores, oauth, origin + CALLBACK_PATH) });
    }
    if (route === "mp-desconectar" && m === "POST") {
      await deleteConnection(stores);
      return json({ ok: true });
    }
    const mailInfo = { configured: !!mailer?.configured };
    if (route === "config" && m === "GET") return json({ config: cfg, mp: mpInfo, mail: mailInfo, version: await configVersion(stores) });
    if (route === "recordatorio-prueba" && m === "POST") {
      if (!mailer?.configured) return json({ error: MAIL_ERRORS.sin_clave }, 400);
      if (!cfg.reminders.email) return json({ error: "Guardá primero el correo del aviso diario." }, 400);
      const date = addDays(hoy, 1);
      const turnos = confirmadosDe(await readRange(stores, cfg, date, date), date);
      try {
        await mailer.send({ to: cfg.reminders.email, ...buildReminderEmail({ cfg, date, turnos, panelUrl: origin + "/admin/#/inicio", prueba: true }) });
      } catch (e) {
        return json({ error: MAIL_ERRORS[e.code] || MAIL_ERRORS.envio }, 502);
      }
      return json({ ok: true, to: cfg.reminders.email });
    }
    if (route === "pago-huerfano" && m === "POST") {
      const { body, error: bad } = await readJson(req, 300);
      if (bad) return bad;
      if (!/^\d{3,20}$/.test(String(body?.paymentId ?? ""))) return json({ error: "Pago inválido." }, 400);
      await dismissOrphan(stores, String(body.paymentId));
      return json({ ok: true });
    }
    if (route === "config" && m === "PUT") {
      const { body, error: bad } = await readJson(req, 12000);
      if (bad) return bad;
      const { config, errors } = normalizeConfig(body, { strict: true });
      if (errors.length) return json({ error: errors[0], errors }, 400);
      if (config.deposit.enabled && config.deposit.method === "mercadopago" && !mp?.configured) {
        return json({ error: "Mercado Pago todavía no está conectado: conectá tu cuenta desde Ajustes." }, 400);
      }
      // La pantalla manda la "versión" que tenía al abrir los Ajustes: si alguien guardó otra cosa en el medio, no se pisa en silencio
      const version = req.headers.get("x-version");
      const r = await saveConfig(stores, config, version ? { version } : {});
      if (!r.ok) return json({ error: "Los Ajustes cambiaron desde que abriste esta pantalla (los guardó otra persona o desde otra pestaña). Recargá la página y volvé a hacer tu cambio." }, 409);
      return json({ ok: true, config, mp: mpInfo, mail: mailInfo, version: r.version });
    }

    return json({ error: "No encontrado." }, 404);
  };
}
