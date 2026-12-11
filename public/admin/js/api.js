// Todas las llamadas al servidor del panel. Si la sesión venció, vuelve al login.
async function call(method, path, body, { version } = {}) {
  let r;
  try {
    r = await fetch("/api/admin/" + path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: { "content-type": "application/json", "x-requested-with": "turnos", ...(version ? { "x-version": version } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Sin conexión. Revisá tu internet y probá de nuevo.");
  }
  if (r.status === 401) {
    location.replace("/admin/login.html");
    throw new Error("Tu sesión venció. Ingresá de nuevo.");
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Algo salió mal. Probá de nuevo.");
  return j;
}

export const api = {
  me: () => call("GET", "me"),
  logout: () => call("POST", "logout"),
  resumen: () => call("GET", "resumen"),
  agenda: () => call("GET", "agenda"),
  // t = el turno que se ve en pantalla: se manda también su marca de nacimiento (created), así nunca se toca otro turno que justo ocupó ese horario
  turno: (t, action, extra = {}) => call("POST", "turno", { id: t.id, created: t.created, action, ...extra }),
  turnoNuevo: (data) => call("POST", "turno-nuevo", data),
  clientas: () => call("GET", "clientas"),
  nota: (key, notes) => call("POST", "clienta-nota", { key, notes }),
  metricas: (dias) => call("GET", "metricas?dias=" + dias),
  getConfig: () => call("GET", "config"),
  putConfig: (config, version) => call("PUT", "config", config, { version }),
  recordatorioPrueba: () => call("POST", "recordatorio-prueba"),
  mpConectar: () => call("POST", "mp-conectar"),
  mpDesconectar: () => call("POST", "mp-desconectar"),
  descartarPago: (paymentId) => call("POST", "pago-huerfano", { paymentId }),
  dosPasos: () => call("GET", "2fa"),
  dosPasosIniciar: () => call("POST", "2fa-iniciar"),
  dosPasosActivar: (code) => call("POST", "2fa-activar", { code }),
  dosPasosDesactivar: (code) => call("POST", "2fa-desactivar", { code }),
};
