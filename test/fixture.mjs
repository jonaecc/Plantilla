// Configuración fija para las pruebas: así los tests no dependen de lo que cada negocio escriba en negocio.mjs.
export const DEFAULT_CONFIG = {
  salon: "Negocio de prueba",
  waNumber: "5491155551234",
  daysAhead: 14,
  closedDays: [0],
  hoursWeek: ["09:00", "11:00", "13:00", "15:00", "17:30", "19:30"],
  hoursSat: ["09:00", "11:30", "13:00", "15:00", "17:30", "19:30"],
  services: [
    { n: "Esculpidas en acrílico", min: 120, price: 0 },
    { n: "Semi permanente", min: 60, price: 0 },
    { n: "Kapping", min: 90, price: 0 },
    { n: "Service", min: 90, price: 0 },
  ],
  deposit: { enabled: false, method: "transferencia", percent: 30, holdMinutes: 30, alias: "", cbu: "", holder: "", note: "" },
  reminders: { enabled: false, email: "", hour: 20 },
};
