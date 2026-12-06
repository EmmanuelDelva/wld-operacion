// Arma motor/medido.js con lo que dejan medir-impulsos.mjs y medir-patrones.mjs.
//   node pruebas/armar-medido.mjs <impulsos.json> <patrones.json>
import { readFile, writeFile } from 'node:fs/promises';
const [fi, fp] = process.argv.slice(2);
const imp = JSON.parse(await readFile(fi, 'utf8'));
const pat = JSON.parse(await readFile(fp, 'utf8'));
const IMPULSOS = {};
for (const [m, g] of Object.entries(imp.marcos)) {
  IMPULSOS[m] = {};
  for (const [k, x] of Object.entries(g.todo || {})) IMPULSOS[m][k] = { n: x.n, sigue: x.sigue, azar: +(x.azar / x.n).toFixed(3) };
}
const PATRONES = {};
for (const [m, g] of Object.entries(pat)) {
  PATRONES[m] = {};
  for (const [t, y] of Object.entries(g)) if (y.todo) PATRONES[m][t] = { n: y.todo.n, w: y.todo.w, azar: +(y.todo.base / y.todo.n).toFixed(3), R: +(y.todo.R / y.todo.n).toFixed(3) };
}
const hoy = new Date().toISOString().slice(0, 10);
await writeFile(new URL('../motor/medido.js', import.meta.url), `// Lo medido con toda la historia de WLD en Binance (24-jul-2023 al 30-nov-2026, velas de 5 m del archivo público).
// Lo generan pruebas/medir-impulsos.mjs, pruebas/medir-patrones.mjs y pruebas/armar-medido.mjs; no se edita a mano.
// IMPULSOS: por temporalidad y tramo devuelto (0: menos de 23.6 %, 1: 23.6-38.2, 2: 38.2-50, 3: 50-61.8, 4: 61.8-78.6, 5: más),
//   cuántas veces el precio volvió al extremo del impulso antes de romper su origen («sigue») y lo que da la pura distancia («azar»).
// PATRONES: medidos como los ve la app en vivo: entrada al cierre de la vela que confirma (o en el borde de la zona para
//   order blocks y FVG), stop en la invalidación y objetivo que muestra la app; «w» llegaron al objetivo, «azar» lo que da la
//   distancia, «R» resultado medio por operación con costo de 0.20 %.
// SESGO: el sesgo de Perp WLD v2.7 (sin el voto de 1 m) pasado por la historia con una lectura cada 2 horas.
export const MEDIDO_FECHA = '${hoy}';
export const IMPULSOS = ${JSON.stringify(IMPULSOS)};
export const PATRONES = ${JSON.stringify(PATRONES)};
export const SESGO = { tendencia: { lecturas: 6370, acierta4h: 50.3, acierta24h: 49.8 } };
`);
console.log('motor/medido.js listo');
