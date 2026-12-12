# 🗺️ Mapa del proyecto · Turnos con seña

Para qué sirve: antes de cambiar el diseño o agregar una función, mirá acá **qué hace cada archivo, qué tocar para cada tipo de cambio y qué zonas son delicadas**. Está pensado para vos y para la IA que te ayude (Claude lee este archivo antes de tocar código).

> La parte de abajo (**Mapa de funciones**) la arma sola el script `docs/generar-mapa.mjs` leyendo los comentarios del código. Si agregás, renombrás o borrás una función, corré `node docs/generar-mapa.mjs`. Si te olvidás, `npm test` te avisa.

## 1. Qué hay en cada carpeta

```
public/
  index.html                    la página del cliente
  css/                          tokens.css (se genera solo, no se edita), base.css, booking.css (web), admin.css (panel)
  js/booking.js                 todo lo que hace la web del cliente
  shared/negocio.mjs            los datos iniciales del negocio (único archivo que se edita para arrancar)
  shared/rules.mjs              reglas que comparten la web y el servidor: validación, totales, fechas, ajustes
  core/                         ingreso al panel y ayudas para armar pantallas (común a todas las plantillas)
  admin/index.html, login.html  el panel y su pantalla de ingreso
  admin/js/                     main (las pestañas), api (las llamadas al servidor), ui (piezas), messages (WhatsApp)
  admin/js/views/               una pantalla del panel por archivo
netlify/
  functions/                    las puertas de entrada: cada archivo atiende una ruta o corre solo
  lib/turno.mjs                 EL CICLO DE VIDA DE EL TURNO: crear, cobrar la seña, cambiar de estado, reprogramar, cancelar y vencer
  lib/handler.mjs               atiende a la web del cliente
  lib/admin-handler.mjs         atiende al panel
  lib/data.mjs, stores.mjs      cómo se leen y guardan los datos
  lib/metrics.mjs, reminders.mjs  números del inicio y aviso diario por correo
core/                           código común a todas las plantillas: NO se toca (ver core/LEEME.md)
test/                           pruebas automáticas (npm test)
docs/                           esta guía, la documentación técnica y el generador del mapa
```

## 2. El recorrido de un turno

1. El cliente elige servicio, día y horario en `public/js/booking.js` y manda el turno a `/api/turnos`.
2. `netlify/lib/handler.mjs` revisa los datos con `validateBooking` (de `rules.mjs`) y llama a `createTurno` de `netlify/lib/turno.mjs`.
3. `turno.mjs` reserva el horario con una escritura condicional (dos personas no pueden quedarse con el mismo horario) y guarda el turno. Con seña online, `startPayment` abre el cobro de Mercado Pago.
4. Mercado Pago avisa a `netlify/functions/mp-webhook.mjs`, que verifica el pago por la API y llama a `applyPayment`.
5. El dueño mueve el turno desde el panel con `changeStatus`, `rescheduleTurno`, `cancelTurno` o `recordDeposit` (siempre del mismo módulo).
6. Los turnos con seña sin pagar a tiempo se liberan solos con `releaseExpired`.

**Regla de oro:** cualquier cambio de estado, de cobro o de lugar ocupado pasa por `netlify/lib/turno.mjs`. Ni las pantallas ni los handlers guardan datos por su cuenta.

## 3. Quiero cambiar… → tocá…

| Quiero cambiar… | Tocá… |
|---|---|
| El **color** de toda la web | `color` en `public/shared/negocio.mjs` (el resto de los colores salen de ese). No edites `tokens.css`. |
| **Tipografías, tamaños, espacios, bordes y botones** de la web del cliente | `public/css/booking.css` |
| Lo mismo, pero del panel | `public/css/admin.css` |
| **Logo, nombre o frase** | `public/shared/negocio.mjs` (y el archivo del logo en `public/`) |
| El **encabezado o la estructura** de la página del cliente | `public/index.html` |
| **Textos** de la web del cliente | `public/js/booking.js` |
| **Textos y pantallas** del panel | `public/admin/js/views/` (un archivo por pantalla; el mapa de abajo dice cuál es cuál) |
| Los **mensajes de WhatsApp** que arma el panel | `public/admin/js/messages.js` |
| Un **campo nuevo en el formulario** del cliente | 1) `validateBooking` en `public/shared/rules.mjs` (validarlo) · 2) `public/js/booking.js` (dibujarlo y mandarlo) · 3) `netlify/lib/turno.mjs` (guardarlo al crear) · 4) `public/admin/js/views/turno-dialog.js` (mostrarlo en el panel) · 5) un test |
| Un **ajuste nuevo editable desde el panel** | `normalizeConfig` en `public/shared/rules.mjs` (validar y guardar) · `public/admin/js/views/ajustes.js` (el campo) · `publicConfig` en `netlify/lib/handler.mjs` si la web lo necesita ver |
| Una **pantalla nueva en el panel** | Un archivo nuevo en `public/admin/js/views/` con una función `render(root, ctx)` y sumarlo a `RUTAS` en `public/admin/js/main.js` |
| Un **estado nuevo** | La lista de estados en `public/shared/rules.mjs` · `changeStatus` en `netlify/lib/turno.mjs` · el color de la etiqueta en `public/css/admin.css` · un test |
| Los **números del Inicio** del panel | `netlify/lib/metrics.mjs` |
| El **aviso diario por correo** | `netlify/lib/reminders.mjs` |
| Cuántos turnos puede hacer una misma persona por día | `MAX_PER_IP_PER_DAY` en `netlify/lib/handler.mjs` |
| Cambiar cómo se cobra con Mercado Pago (conexión, seña, avisos de pago) | `netlify/lib/mp.mjs` y `netlify/lib/handler.mjs`. **Zona delicada**: toca plata. Preguntá antes. |
| **Cualquier cosa de `core/`** (ingreso, 2FA, correo, fotos) | No se toca dentro de un negocio: leé `core/LEEME.md`. |

## 4. Agregar una función nueva: paso a paso

1. **Pensá dónde vive.** ¿Es una regla (cómo se calcula o se valida algo)? → `public/shared/rules.mjs`. ¿Cambia el estado, el cobro o los datos guardados de el turno? → `netlify/lib/turno.mjs`. ¿Es solo mostrar algo? → una pantalla del panel o `public/js/booking.js`.
2. **Una sola puerta.** Si el cambio toca datos, creá o ampliá una función de `netlify/lib/turno.mjs` y llamala desde el handler. No guardes datos desde una pantalla ni desde el handler directamente.
3. **Guardá con condición.** Usá las funciones que ya existen para leer y guardar (relen y guardan solo si nadie cambió en el medio). No inventes una lectura-modificación-escritura nueva.
4. **Escribí el test primero o junto con el cambio.** Mirá cómo se prueba algo parecido (`test/carreras.test.mjs`, `test/handler.test.mjs`, `test/admin.test.mjs`) y copiá el estilo. Probá también el caso "dos personas a la vez".
5. **Corré todo:** `npm test` y `node core/personalizar.mjs`. Si agregaste funciones: `node docs/generar-mapa.mjs`.
6. **Un cambio por vez**, en una rama nueva y con pull request. Mirá la vista previa de Netlify antes de aprobar.

**Si el cambio es grande** (una función nueva, tocar cómo se guarda, se cobra o se cambia de estado algo, o mover archivos de lugar), antes de escribir código pedile a Claude que use la skill **`codebase-design`** (del plugin *mattpocock-skills*). Es la que usamos para la revisión de arquitectura de estas plantillas: mira qué módulos concentran el trabajo, dónde están los puntos de entrada y qué lógica se está escapando fuera de su módulo, y propone dónde conviene poner lo nuevo para no repetir ni dispersar nada. Si no la tenés instalada, pedile a Claude que la busque entre los plugins.

## 5. Zonas delicadas (no las esquives)

- **Horarios ocupados**: se toman y se liberan con escrituras condicionales, siempre desde `turno.mjs`. Dos turnos nunca pueden quedar en el mismo horario.
- **Estado y cobro del turno**: solo por las funciones de `turno.mjs`. Al reprogramar, el horario viejo se libera y el nuevo se toma sin dejar un hueco en el medio.
- **Mercado Pago**: un pago nunca se da por bueno por lo que diga la URL de vuelta. Se consulta a Mercado Pago (monto, moneda y referencia) antes de marcar algo como pagado, y el aviso de pago repetido no puede aplicarse dos veces. Si cambiás algo de `netlify/lib/mp.mjs` o de `applyPayment`, correr las pruebas de pagos y pensar qué pasa si el aviso llega dos veces o tarde.
- **Datos viejos**: si cambiás la forma de un turno, los que ya están guardados tienen que seguir funcionando (campos nuevos siempre opcionales).
- **Texto del cliente = texto**: todo lo que escribe un cliente se muestra con `textContent`, nunca como HTML. La web tiene una política de seguridad estricta (CSP) que no deja scripts ni estilos escritos dentro del HTML.
- **Hora de Argentina**: usá las funciones de fecha de `public/shared/rules.mjs`, nunca la zona horaria del navegador ni del servidor.
- **Claves**: nunca en archivos (solo en Netlify → Keys and secrets).

## 6. Mapa de funciones (se arma solo)

<!-- AUTO:INICIO (no editar a mano: lo arma docs/generar-mapa.mjs) -->

### Puertas de entrada del servidor

- `netlify/functions/admin.mjs` — atiende `/api/admin/*`.
- `netlify/functions/mp-oauth.mjs` — atiende `/api/mp/oauth/callback`.
- `netlify/functions/mp-webhook.mjs` — atiende `/api/mp/webhook`.
- `netlify/functions/recordatorio-diario.mjs` — se ejecuta sola (programada: `0 * * * *`).
- `netlify/functions/turnos.mjs` — atiende `/api/turnos`.

### Datos que guarda la app (Netlify Blobs)

- `turnos` — turnos activos (clave = horario, garantiza no duplicar)
- `archivo` — turnos cancelados (historial)
- `limites` — topes por dispositivo e intentos de login
- `config` — ajustes editables desde el panel
- `clientas` — notas por clienta

### Servidor: la lógica del negocio

#### `netlify/lib/admin-handler.mjs`

API del panel: /api/admin/* (solo con sesión iniciada, salvo login).

- `createAdminHandler(stores, { adminToken = "", sessionSecret = "", mp = null, oauth = null, mailer = null, siteUrl = "", twoFactorOff = false } = {})`

#### `netlify/lib/data.mjs`

Capa de datos: configuración, turnos (activos y archivados) y clientes. stores = { turnos, archivo, limites, config, clientas } (Netlify Blobs, o un reemplazo igual en los tests).

- `loadConfig(stores)`
- `configVersion(stores)` — "Versión" de los ajustes guardados (el etag): la pantalla de Ajustes la manda al guardar, y si otra persona (u otra pestaña) guardó en el medio, el servidor avisa en vez de pisar sus cambios. "0" = todavía no hay ajustes guardados.
- `saveConfig(stores, cfg, { version } = {})` — Con version: guarda solo si los ajustes siguen en esa versión (devuelve { ok: false } si cambiaron). Sin version: guarda siempre.
- `pausa(i)`
- `findTurno(stores, id)` — El turno que ocupa un horario, tal cual está guardado, con su "versión" (etag): sirve para guardar solo si nadie lo cambió mientras tanto (onlyIfMatch). Devuelve { rec, etag } o null.
- `hydrate(id, v, cfg, archived = false)` — Los turnos viejos (de antes del panel nuevo) no tienen estado ni precio: se completan al leerlos.
- `readRange(stores, cfg, from, to = "9999-12-31")` — Todos los turnos (activos + archivados) con fecha dentro de [from, to]. Las claves empiezan con la fecha, así se filtra por clave antes de leer cada turno.
- `buildClients(stores, cfg, now = new Date())`
- `saveClientNote(stores, key, note)` — Devuelve false si no pudo guardar porque había demasiada actividad a la vez.
- `takeSlot(limites, key, max)` — Se toma un lugar con escritura condicional: una ráfaga de reservas a la vez no puede pasar el tope. Devuelve true si había lugar y se tomó. Con demasiada gente a la vez devuelve false (frenar es más seguro que dejar pasar).
- `giveSlot(limites, key)` — Devuelve un lugar tomado (por ejemplo, si el turno no llegó a crearse): no gasta el tope de la persona.
- `newRecord(value, cfg, source = "web", now = Date.now())` — Arma el registro de un turno nuevo (lo usan la reserva pública y la carga manual del panel).
- `CLIENT_WINDOW_DAYS` — Clientes: se arman a partir de los últimos 180 días + turnos futuros, más las notas guardadas.
- También exporta: `OCUPADO`, `RECONTACT_AFTER_DAYS`.

#### `netlify/lib/handler.mjs`

API pública: /api/turnos (reservas de los clientes). Nunca devuelve nombres ni teléfonos.

- `publicConfig(cfg, mp)` — Lo que el navegador necesita para dibujar la reserva. El alias/CBU NO se publica acá: se entrega recién al reservar.
- `depositInfo(cfg, rec)` — Datos para señar por transferencia (solo si ese es el método de cobro)
- `createHandler(stores, { mp = null, siteUrl = "" } = {})`
- `MAX_PER_IP_PER_DAY` — Máximo de turnos que se pueden sacar por dispositivo/red en un mismo día (frena a quien quiera llenar la agenda)

#### `netlify/lib/metrics.mjs`

Métricas del panel, calculadas a partir de los turnos. Todo en hora de Argentina.

- `computeMetrics(records, cfg, days = 30, now = new Date())` — records: lo leído con readRange desde (hoy - ventana). days: 30 o 90.
- `pendingDeposits(records, now = new Date())` — Seña pendiente: turnos futuros con seña exigida que todavía no se marcó como recibida.

#### `netlify/lib/mp.mjs`

Cobro de la seña con Mercado Pago (Checkout Pro). Regla de oro: un pago NUNCA se da por bueno por lo que diga un aviso o la URL de retorno. Siempre se consulta a la API de Mercado Pago con nuestra clave privada y se compara estado, moneda, monto y referencia.

- `makeRef(id, created)` — La referencia une un pago con UNA reserva concreta: horario + momento de creación (así un horario reusado no se confunde).
- `parseRef(ref)`
- `buildPreference({ cfg, rec, ref, origin, now = Date.now() })`
- `listOrphans(stores)`
- `dismissOrphan(stores, paymentId)`
- `saveOrphan(stores, pay, ref, arc, reason, now)` — Anota un pago que no encaja con ningún turno, para que quien administra lo devuelva desde Mercado Pago.
- `reservationState(stores, ref, now = Date.now())` — Estado de una reserva para la pantalla de retorno de el cliente (sin datos personales)
- También exporta: `GRACE_MINUTES`, `makeMp`.

#### `netlify/lib/reminders.mjs`

Aviso diario por correo: "estos son los turnos confirmados de mañana". Los recordatorios por WhatsApp los manda quien administra el negocio desde el panel con un toque; el sistema no escribe a los clientes por su cuenta.

- `arHour(now = new Date())`
- `confirmadosDe(rows, date)` — Turnos confirmados de un día (sin bloqueos, cancelados ni pendientes de pago), por horario
- `buildReminderEmail({ cfg, date, turnos, panelUrl = "", prueba = false })`
- `runDailyReminder(stores, { mailer, siteUrl = "", now = new Date() } = {})` — Corre cada hora (tarea programada). Manda como mucho un correo por día, pasada la hora elegida en Ajustes.

#### `netlify/lib/stores.mjs`

Los almacenes de Netlify Blobs que usa la app.

- `makeStores(getStore)` — Los almacenes de Netlify Blobs que usa la app.

#### `netlify/lib/turno.mjs`

Ciclo de vida de un turno: nace, se cobra la seña, cambia de estado, se mueve de horario, se cancela, vence o revive. Todo lo que decide "en qué estado queda un turno y qué pasa con su horario" vive acá, para que la web, el panel y Mercado Pago no puedan contradecirse. Quien llama no toca el horario ni la espera de pag

- `createTurno(stores, id, rec)` — Ocupa el horario con un turno nuevo (o un bloqueo). Devuelve { ok } o { error, status, pisado? }. Antes libera los turnos con seña vencida: un horario que nadie pagó no puede impedir que otra persona (ni quien carga un turno a mano desde el panel) lo tome. onl
- `startPayment(stores, cfg, id, rec, { prefId, payUrl })` — Deja armada la espera de pago: guarda hasta cuándo se espera y el link de Mercado Pago. Primero se anota la espera y después el link: así nunca queda un turno pendiente que nadie vaya a liberar.
- `discardTurno(stores, id, rec)` — Deshace un turno recién creado (por ejemplo si no se pudo armar el cobro): el horario se libera enseguida.
- `updateTurno(stores, cfg, id, fn, { created = null } = {})` — Cambia un turno vivo sin pisar lo que otro haya guardado en el medio (un pago que entra, otra acción del panel). Lee el turno, aplica fn y guarda solo si sigue igual que cuando se leyó; si no, vuelve a leer y a aplicar fn. fn(rec) modifica rec (ya completado c
- `changeStatus(stores, cfg, id, { estado }, { now = Date.now(), created = null } = {})` — Cambio de estado desde el panel.
- `recordDeposit(stores, cfg, id, { paid }, { now = Date.now(), created = null } = {})` — Quien administra marca la seña como recibida (paid = true) o la desmarca.
- `cancelTurno(stores, id, { now = Date.now(), created = null } = {})` — Cancelar desde el panel (o quitar un horario bloqueado). Devuelve { ok } o { error, status }.
- `rescheduleTurno(stores, cfg, id, { date, time }, { now = new Date(), created = null } = {})` — Mover el turno a otro horario. Como el horario es la clave, el turno cambia de clave. Se hace en dos tiempos: primero se MARCA el turno viejo como "moviéndose" con una escritura condicional (si en el medio entró un pago o lo canceló otra pestaña, la marca fall
- `releaseExpired(stores, now = Date.now())` — Cancela los turnos con seña pendiente que ya vencieron y libera sus horarios. Se llama cada vez que alguien mira los horarios o necesita lugar.
- `applyPayment(stores, pay, now = Date.now())` — Aplica un pago YA CONSULTADO a la API. Devuelve { outcome }: confirmed | already | review | refunded | pending | failed | revived | orphan | ignored Leer el turno, decidir y guardarlo no es una sola operación: dos avisos que llegan a la vez podrían leer "sin p
- También exporta: `ESTADOS_PANEL`, `PISADO`.

### Reglas que comparten la web y el servidor

#### `public/shared/negocio.mjs`

ESTE ES EL ÚNICO ARCHIVO QUE HAY QUE EDITAR PARA PERSONALIZAR TU NEGOCIO - Cambiá solo lo que está entre comillas "..." o los números. - No pongas claves ni contraseñas acá: este archivo es público. - Todo esto se puede cambiar después desde el panel (Ajustes), salvo el nombre del negocio en los links compartidos y el 

- `WHATSAPP_DE_EJEMPLO` — Si el WhatsApp sigue siendo el de ejemplo, el panel te avisa.
- También exporta: `NEGOCIO`.

#### `public/shared/rules.mjs`

Reglas del negocio compartidas entre el navegador y el servidor (funciones de Netlify). Los valores editables (servicios, precios, seña, horarios) viven en DEFAULT_CONFIG y se cambian desde el panel (Ajustes). Lo que se guarda en el panel pisa estos valores.

- `normalizeConfig(raw, { strict = false } = {})` — Devuelve { config, errors }. Con `strict` los datos inválidos generan errores en vez de corregirse en silencio.
- `depositAmount(cfg, price)` — Monto sugerido: porcentaje del precio del servicio, redondeado a los $100 más cercanos (mínimo $100).
- `money(n)`
- `pad(n)`
- `todayAR(now = new Date())`
- `parseKey(k)`
- `addDays(key, n)`
- `dowOf(key)`
- `slotMs(key, time)`
- `slotId(key, time)`
- `timesForDow(cfg, dow)`
- `bookableDays(cfg = DEFAULT_CONFIG, now = new Date())`
- `isSlotOpen(cfg, key, time, now = new Date())`
- `durationOf(t, cfg)` — Los minutos que se guardaron al reservar; los turnos viejos toman los del trabajo. Un horario bloqueado ocupa solo su horario.
- `overlaps(aTime, aMin, bTime, bMin)`
- `isFree(busy, date, time, min = 1)` — busy: [{ id: "fecha_hhmm", min }]. ¿Entra en ese horario un trabajo de `min` minutos sin pisar a otro?
- `waDigits(phone)` — Devuelve los dígitos listos para wa.me (Argentina: celulares con 549).
- `validateBooking(b, cfg = DEFAULT_CONFIG, now = new Date())`
- También exporta: `TZ`, `TZ_OFFSET`, `STATUSES`, `STATUS_LABEL`, `DEFAULT_CONFIG`.

### Web del cliente

#### `public/js/booking.js`


### Panel: base

#### `public/admin/js/api.js`

Todas las llamadas al servidor del panel. Si la sesión venció, vuelve al login.

- También exporta: `api`.

#### `public/admin/js/main.js`


#### `public/admin/js/messages.js`

Mensajes de WhatsApp listos para enviar. Quien atiende los ve armados y toca "Enviar": no escribe nada a mano.

- `waUrl(phone, text)`
- También exporta: `mensajes`.

#### `public/admin/js/ui.js`

Piezas de interfaz compartidas. Todo el texto entra como textContent (nunca innerHTML): los datos de los clientes no pueden inyectar código.

- `h(tag, props = {}, ...kids)`
- `fechaCorta(key)`
- `fechaLarga(key)`
- `chip(status)`
- `senaChip(t)`
- `toast(msg, error = false)`
- `openDialog(title, build)` — Ventana modal con <dialog>: el foco queda adentro y Esc cierra.
- `emptyState(text, action)`
- `freeTimes(cfg, turnos, day, min = 1)` — Horarios en los que entra un trabajo de `min` minutos sin pisar a otro (min = 1: los que están libres en ese momento)
- `pesos(n)`
- `pctText(n)`
- También exporta: `DN`, `MN`.

### Panel: pantallas

#### `public/admin/js/views/agenda.js`

- `render(root, ctx)`

#### `public/admin/js/views/ajustes.js`

- `render(root, ctx)`

#### `public/admin/js/views/clientas.js`

- `render(root, ctx)`

#### `public/admin/js/views/inicio.js`

- `render(root, ctx)`

#### `public/admin/js/views/metricas.js`

- `render(root, ctx)`

#### `public/admin/js/views/turno-dialog.js`

Ventana de un turno: seña, estado, avisos por WhatsApp, reprogramar y cancelar.

- `openTurno(t, { cfg, onChange })`

#### `public/admin/js/views/turno-item.js`

- `turnoItem(t, onOpen, { showDay = false } = {})` — Una fila de turno (se toca para abrir la ventana del turno)

<!-- AUTO:FIN -->
