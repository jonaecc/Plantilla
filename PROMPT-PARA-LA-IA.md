# Prompts para la IA (Parte 6 de la guía)

Copiá el contenido de cada recuadro, pegalo en Claude (o la IA que uses) y completá lo que está entre `[corchetes]`. En casi todos hay que **adjuntar un archivo**; abajo está la tabla de cuál.

> **Nunca** le pegues a la IA tu `ADMIN_TOKEN`, el `Client Secret`, el `Access Token` ni contraseñas. Para personalizar la web no hacen falta, y `negocio.mjs` es un archivo público.

## PROMPT 1 · Completar los datos de tu negocio (adjuntá negocio.mjs)

```text
Necesito personalizar la plantilla de una web de reserva de turnos. Todo se configura en UN solo archivo: negocio.mjs (te lo adjunto).

DATOS DE MI NEGOCIO
- Nombre: [por ejemplo, Barbería Don Marcos]
- Rubro: [barbería / peluquería / uñas / consultorio / clases / tatuajes / otro]
- WhatsApp, con código de país y sin + ni espacios: [por ejemplo, 5491155551234]
- Frase corta para cuando comparto mi link (opcional): [ ]
- Servicios, con duración en minutos y precio en pesos: [por ejemplo, Corte clásico, 30 min, $9000 / Corte + barba, 60 min, $14000]
- Cuántos días hacia adelante se puede reservar: [14]
- Días que NO atiendo: [por ejemplo, domingo y lunes]
- Horarios de turno de lunes a viernes: [por ejemplo, 9, 11, 13, 15, 17 y 19 hs]
- Horarios de turno del sábado: [por ejemplo, 9, 11 y 13 hs]
- Color que me gusta (o: elegí vos uno que combine): [ ]
- Emoji para el calendario del cliente (opcional): [ ]
- Nombre del archivo de mi logo (opcional): [por ejemplo, mi-logo.png]

QUÉ QUIERO QUE HAGAS
1. Modificá SOLO los valores de negocio.mjs. No cambies los nombres de los campos, la estructura ni los comentarios.
2. Horarios en formato 24 hs "HH:MM" (por ejemplo "09:00"). Días cerrados como números: 0 = domingo, 1 = lunes ... 6 = sábado.
3. El color debe ser "#" + 6 caracteres (por ejemplo "#e8590c"). Si no elegí uno, proponé uno acorde al rubro.
4. No inventes datos. Si falta algo importante (WhatsApp, precios), preguntámelo antes de seguir. Si no tengo precio, dejá price: 0.
5. Devolveme el archivo COMPLETO en un único bloque de código, listo para copiar y pegar.
6. Al final, explicame en 3 líneas simples cómo reemplazarlo en GitHub.
```

## PROMPT 2 · Revisar el archivo antes de pegarlo (opcional, recomendado)

```text
Revisá este archivo negocio.mjs como si fueras un corrector. Fijate si el código está bien escrito (comillas, comas, corchetes y llaves), si los horarios están en formato "HH:MM", si el color empieza con # y tiene 6 caracteres, y si el WhatsApp tiene solo números. Avisame también si ves algo que parezca una clave o una contraseña. Respondeme con una lista corta de problemas o con "Todo en orden". No cambies nada.
```

## PROMPT 3 · Cambios rápidos (adjuntá el negocio.mjs que ya completaste)

**Cambiar el color**

```text
Te adjunto negocio.mjs. Cambiá SOLO el color por uno más [oscuro / claro / vibrante / sobrio]. Devolveme el archivo completo en un único bloque de código.
```

**Agregar un servicio**

```text
Te adjunto negocio.mjs. Agregá este servicio: [nombre], [X] minutos, $[precio]. No cambies nada más. Devolveme el archivo completo en un único bloque de código.
```

**Cambiar los horarios**

```text
Te adjunto negocio.mjs. Cambiá los horarios: de lunes a viernes [...]; sábados [...]; no atiendo [...]. Devolveme el archivo completo en un único bloque de código.
```

## PROMPT 4 · Cambiar textos que ven tus clientes (adjuntá el archivo que corresponda)

```text
Te adjunto el archivo [nombre del archivo]. Cambiá SOLO estos textos: [de: "texto actual" a: "texto nuevo"]. No cambies nada más: ni nombres de variables, ni código, ni la estructura. Si un texto aparece en varios lugares, avisame antes. Devolveme el archivo completo en un único bloque de código.
```

## ¿Qué archivo adjuntar según lo que querés cambiar?

| Quiero cambiar... | Adjuntá este archivo |
|---|---|
| Nombre, color, logo, frase al compartir, WhatsApp, servicios, precios, horarios, días cerrados, emoji | `public/shared/negocio.mjs` |
| Textos de la página de reservas (títulos, pasos 1 a 4, botones, pantalla de turno reservado) | `public/index.html` |
| Mensajes y avisos que ve el cliente al reservar (errores, confirmaciones) | `public/js/booking.js` |
| Mensajes de WhatsApp que el panel te arma (recordatorio, confirmación, seña) | `public/admin/js/messages.js` |
| Textos del panel: Inicio, Agenda, Clientes, Métricas, Ajustes | `public/admin/js/views/ (inicio.js, agenda.js, clientas.js, metricas.js, ajustes.js)` |
| Tipografías, tamaños y bordes de la página de reservas / del panel | `public/css/booking.css / public/css/admin.css` |
| Cuántos turnos puede reservar una misma persona por día (hoy: 4) | `netlify/lib/handler.mjs (MAX_PER_IP_PER_DAY)` |

Pedile a la IA **un cambio por vez** y probá el resultado antes de seguir. El color solo se cambia en `negocio.mjs` (`css/tokens.css` se genera solo).

## PROMPT 5 · Si el deploy falla en Netlify

```text
Mi web en Netlify no se publicó. Te pego abajo el mensaje de error del deploy (sin claves ni contraseñas) y te adjunto el archivo que creo que lo causa. Explicame en palabras simples qué pasó y devolveme el archivo corregido, completo, en un único bloque de código.
[pegá acá el error]
```

## PROMPT 6 · Cambiar el diseño o agregar una función sin romper nada (para Claude conectado a tu repositorio)

```text
Quiero [describí el cambio: por ejemplo "que los botones sean más redondeados" o "agregar un campo de aclaraciones al formulario"].
Antes de tocar nada: leé docs/MAPA-DEL-PROYECTO.md y decime en 3 líneas qué archivos vas a tocar y por qué.
Si el cambio es grande o toca cobros, estados o lugares ocupados, usá primero la skill codebase-design y contame qué riesgos ves.
Después hacelo en una rama nueva, corré npm test, y dejame un pull request para mirar la vista previa de Netlify. Un solo cambio por vez.
```
