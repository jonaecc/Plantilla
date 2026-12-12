# 📅 Tu agenda de turnos online — empezá acá

Esta plantilla es una web para que tus clientes reserven turno solos (elijen servicio, día y horario), más un **panel privado** para vos con la agenda, tus clientes, métricas, seña por Mercado Pago y avisos por WhatsApp.

No hace falta saber programar. Vas a tocar **un solo archivo**.

---

## Lo que vas a hacer (4 pasos)

### 1. Contale tu negocio a la IA
Abrí Claude (o ChatGPT) y pegale el prompt de **`PROMPT-PARA-LA-IA.md`** (es el mismo de la **Parte 6 de la guía**), completando tus datos.
Te devuelve el contenido nuevo del archivo `public/shared/negocio.mjs`.

### 2. Subí la plantilla a GitHub
Seguí la **Parte 1 de la guía** (subir el proyecto desde el navegador).
Después abrí `public/shared/negocio.mjs` en GitHub, tocá el lápiz ✏️, **borrá todo, pegá lo que te dio la IA** y tocá *Commit changes*.

### 3. Publicala en Netlify
Seguí la **Parte 2 de la guía** para publicarla y anotá la dirección de tu sitio. Si vas a cobrar la seña con Mercado Pago, seguí las **Partes 3 y 4** (Claude crea la app por vos). Después, en la **Parte 5**, cargás estas variables:

| Variable | Para qué | ¿Obligatoria? |
|---|---|---|
| `ADMIN_TOKEN` | La clave de tu panel (mínimo 16 caracteres, inventá una larga) | **Sí** |
| `MP_CLIENT_ID` y `MP_CLIENT_SECRET` | Cobrar la seña automáticamente con Mercado Pago (Partes 3 y 4 de la guía; después conectás tu cuenta desde el panel, Parte 5) | Solo si querés seña con Mercado Pago |

> ¿No querés Mercado Pago? Con solo `ADMIN_TOKEN` funciona todo. La seña se puede pedir por transferencia (alias/CBU).

### 4. Entrá a tu panel y terminá de ajustar
- Tu web de reservas: `https://TU-SITIO.netlify.app`
- Tu panel: `https://TU-SITIO.netlify.app/admin/` (entrás con tu `ADMIN_TOKEN`)
- En **Ajustes** podés cambiar servicios, precios, horarios, días cerrados, WhatsApp y seña **sin tocar código ni volver a publicar**.
- **Opcional, más seguridad:** en **Ajustes → Seguridad al ingresar** podés activar un segundo paso: además de la clave, el panel pide un código de 6 números de una app en tu celular (Google Authenticator). Aunque alguien consiga tu clave, no entra.

Probá una reserva de punta a punta antes de pasarle el link a tus clientes. 

---

## Qué se cambia dónde

| Quiero cambiar… | Dónde |
|---|---|
| Nombre, color, logo, frase al compartir el link | `public/shared/negocio.mjs` (y volver a publicar) |
| Servicios, precios, horarios, días cerrados, WhatsApp | Panel → **Ajustes** (al instante) o `negocio.mjs` para los valores iniciales |
| Seña (porcentaje, Mercado Pago o transferencia) | Panel → **Ajustes → Seña** |
| Aviso diario por correo | Panel → **Ajustes** (necesita `RESEND_API_KEY`, ver `docs/DOCUMENTACION-TECNICA.md`) |

> Ojo: el nombre y el WhatsApp que guardes en **Ajustes** pisan a los de `negocio.mjs`. Para el nombre que aparece al compartir el link por redes, el que vale es el de `negocio.mjs`.

## Poner tu propio logo
1. En GitHub entrá a la carpeta `public`, tocá *Add file → Upload files* y subí tu logo (por ejemplo `mi-logo.png`, cuadrado, de unos 512 px).
2. En `negocio.mjs` cambiá `logo: "logo.svg"` por `logo: "mi-logo.png"`.









## Quiero cambiar el diseño o agregar una función

Casi todo lo visual y de funcionamiento se puede cambiar, pero conviene hacerlo con orden para no romper lo que ya anda:

1. **Pedile los cambios a Claude conectado a tu repositorio** (o a otra IA), **de a uno por vez**, en palabras simples. Ejemplos: *"hacé los botones más redondeados"*, *"agregá un campo de observaciones al formulario"*.
2. **Mandale a leer `docs/MAPA-DEL-PROYECTO.md`**: es el mapa del proyecto. Dice qué archivo toca cada tipo de cambio y cuáles son las zonas delicadas. Claude lo lee solo, pero si usás otra IA, adjuntáselo.
3. **Si el cambio es grande** (una función nueva, algo que toque cobros, estados o lugares, o reorganizar archivos), pedile primero que use la skill **`codebase-design`** (plugin *mattpocock-skills*), la misma que usamos para la revisión de arquitectura de estas plantillas. Frase para pedirlo: *"Antes de programar, usá la skill codebase-design para decirme dónde conviene poner esto sin romper nada y qué riesgos ves."*
4. **Mirá siempre la vista previa de Netlify** antes de aprobar. Los cambios llegan como *pull request*: no se publican hasta que vos los apruebes.
5. Si algo sale mal, no pasa nada: volvés a la versión anterior desde GitHub (*Revert*) y probás de nuevo.

> Las pruebas automáticas (`npm test`) corren solas y avisan si un cambio rompe algo. El mapa también se controla solo: si cambian las funciones, las pruebas avisan que hay que actualizarlo.

## Si algo no funciona
| Pasa esto | Hacé esto |
|---|---|
| El deploy en Netlify falla y dice "El color … no es válido" | En `negocio.mjs` el color tiene que ser `#` + 6 letras/números, por ejemplo `#2f6fed`. |
| El deploy falla y dice "No encuentro el logo" | El nombre del logo en `negocio.mjs` tiene que ser igual al del archivo que subiste a `public`. |
| El panel no me deja entrar | Revisá que `ADMIN_TOKEN` tenga 16 caracteres o más y que hayas hecho un deploy nuevo después de cargarlo. |
| Perdí el celular con el código del segundo paso | En Netlify → Environment variables cargá `ADMIN_2FA` con el valor `off`, volvé a publicar y entrás solo con la clave. Después lo activás de nuevo en Ajustes. |
| En el panel aparece "Falta cargar tu WhatsApp" | Cargalo en Ajustes (o en `negocio.mjs`). Es el número al que van a escribir tus clientes. |
| Los horarios o servicios no cambian en la web | Guardaste en el panel y en `negocio.mjs` valores distintos: **manda el panel**. |

## Límites a tener en cuenta
- Está pensada para **Argentina** (horario de Argentina, pesos, Mercado Pago, alias/CBU).
- Una sola persona usa el panel (una clave).
- Los mensajes de WhatsApp los mandás vos tocando un botón (se abre WhatsApp con el texto ya armado). La web no escribe sola a tus clientes.
- No pongas claves ni contraseñas dentro de los archivos: van **solo** en Netlify (*Keys and secrets*).
