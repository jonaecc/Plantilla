// ============================================================================
//  ESTE ES EL ÚNICO ARCHIVO QUE HAY QUE EDITAR PARA PERSONALIZAR TU NEGOCIO
// ============================================================================
//  - Cambiá solo lo que está entre comillas "..." o los números.
//  - No pongas claves ni contraseñas acá: este archivo es público.
//  - Todo esto se puede cambiar después desde el panel (Ajustes), salvo
//    el nombre del negocio en los links compartidos y el color.
//  - Si le vas a pedir ayuda a una IA, pegale el archivo PROMPT-PARA-LA-IA.md.
// ============================================================================

export const NEGOCIO = {
  // Nombre que ven tus clientes (arriba de la página de reservas y en el panel).
  nombre: "Mi Negocio",

  // Frase que aparece cuando compartís el link por WhatsApp o redes.
  descripcion: "Reservá tu turno: elegí servicio, día y horario.",

  // Color principal (botones y detalles). Cualquier color en formato #RRGGBB.
  // Ideas: "#2f6fed" azul · "#d6336c" rosa · "#2f9e44" verde · "#7048e8" violeta · "#e8590c" naranja · "#212529" negro
  color: "#2f6fed",

  // Archivo del logo dentro de la carpeta "public". Si subís el tuyo (por ejemplo logo.png), cambiá el nombre acá.
  logo: "logo.svg",

  // Emoji que aparece en el evento de calendario que se agrega el cliente.
  emoji: "📅",

  // WhatsApp del negocio: con código de país, sin + ni espacios ni guiones.
  // Argentina: 549 + código de área sin 0 + número sin 15. Ej: 5491155551234
  whatsapp: "5491100000000", // <-- CAMBIAR POR EL TUYO

  // Lo que ofrecés. n = nombre, min = duración en minutos, price = precio en pesos (0 = sin precio).
  servicios: [
    { n: "Servicio 1", min: 60, price: 0 },
    { n: "Servicio 2", min: 90, price: 0 },
    { n: "Servicio 3", min: 30, price: 0 },
  ],

  // Cuántos días hacia adelante se puede reservar.
  diasAdelanto: 14,

  // Días que NO atendés: 0 = domingo, 1 = lunes, ... 6 = sábado.
  diasCerrados: [0],

  // Horarios de turno, en formato 24 hs "HH:MM".
  horariosSemana: ["09:00", "11:00", "13:00", "15:00", "17:00", "19:00"],
  horariosSabado: ["09:00", "11:00", "13:00", "15:00"],
};

// Si el WhatsApp sigue siendo el de ejemplo, el panel te avisa.
export const WHATSAPP_DE_EJEMPLO = "5491100000000";
