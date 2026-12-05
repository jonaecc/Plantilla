# Ejemplos listos para copiar en `negocio.mjs`

Copiá solo el bloque que te sirva y reemplazá `servicios`, `color` y los horarios. Los precios son de ejemplo: poné los tuyos.

## Barbería
```js
color: "#e8590c",
emoji: "💈",
servicios: [
  { n: "Corte clásico", min: 30, price: 9000 },
  { n: "Corte + barba", min: 60, price: 14000 },
  { n: "Perfilado de barba", min: 30, price: 6000 },
],
```

## Peluquería
```js
color: "#d6336c",
emoji: "✂️",
servicios: [
  { n: "Corte", min: 45, price: 12000 },
  { n: "Color", min: 120, price: 35000 },
  { n: "Brushing", min: 45, price: 10000 },
  { n: "Tratamiento", min: 60, price: 18000 },
],
```

## Uñas
```js
color: "#7048e8",
emoji: "💅",
servicios: [
  { n: "Semi permanente", min: 60, price: 15000 },
  { n: "Esculpidas", min: 120, price: 30000 },
  { n: "Service", min: 90, price: 18000 },
],
```

## Consultorio (psicología, nutrición, kinesiología)
```js
color: "#2f9e44",
emoji: "🩺",
servicios: [
  { n: "Primera consulta", min: 60, price: 25000 },
  { n: "Sesión de seguimiento", min: 45, price: 20000 },
],
diasCerrados: [0, 6],
horariosSemana: ["09:00", "10:00", "11:00", "14:00", "15:00", "16:00", "17:00"],
```

## Tatuajes y piercing
```js
color: "#212529",
emoji: "🖋️",
servicios: [
  { n: "Diseño chico", min: 90, price: 40000 },
  { n: "Diseño mediano", min: 180, price: 90000 },
  { n: "Piercing", min: 30, price: 15000 },
],
```

## Clases particulares / entrenamiento
```js
color: "#1c7ed6",
emoji: "📚",
servicios: [
  { n: "Clase individual", min: 60, price: 12000 },
  { n: "Clase de a dos", min: 60, price: 18000 },
],
```

> Tip: si trabajás con **seña**, ponele precio a cada servicio: el sistema calcula la seña como un porcentaje del precio. Un servicio con precio `0` no pide seña.
