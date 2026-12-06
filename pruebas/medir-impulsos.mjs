// Mide con toda la historia qué pasa con el impulso que lee la app según cuánto ha devuelto:
// ¿vuelve a su extremo antes de romper su origen? Usa el mismo archivo que la app (motor/lectura.js).
//   node pruebas/medir-impulsos.mjs <velas de 5 m en JSON> <salida.json>
import { readFile, writeFile } from 'node:fs/promises';
import { agrupar, atrSerie, nuevoZigzag, pasoZigzag, leerImpulso, TRAMOS } from '../motor/lectura.js';

const [archivo, salida] = process.argv.slice(2);
const crudo = JSON.parse(await readFile(archivo, 'utf8'));
const v5 = crudo.map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], vol: r[5], tbv: r[6] }));
const CORTE = Date.UTC(2026, 0, 1);
const marcos = { '15m': 15, '1h': 60, '4h': 240, '1d': 1440 };
const res = { k: 3, corte: '2026-01-01', marcos: {} };
for (const [m, min] of Object.entries(marcos)) {
  const v = agrupar(v5, 5, min);
  const a = atrSerie(v);
  const z = nuevoZigzag(3);
  const vistos = new Set();
  const eventos = [];
  for (let i = 0; i < v.length; i++) {
    pasoZigzag(z, v[i], a[i], i);
    const imp = leerImpulso(z, v[i].c);
    if (!imp) continue;
    const clave = `${imp.origen.t}|${imp.extremo.t}|${imp.tramo}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    eventos.push({ i, t: v[i].t, ...imp });
  }
  // desenlace: ¿toca primero el extremo del impulso (sigue) o su origen (se rompe)?
  const cuenta = {};
  for (const e of eventos) {
    let ok = null;
    for (let j = e.i + 1; j < v.length; j++) {
      const x = v[j];
      const rompe = e.dir > 0 ? x.l <= e.origen.px : x.h >= e.origen.px;
      const sigue = e.dir > 0 ? x.h > e.extremo.px : x.l < e.extremo.px;
      if (rompe) { ok = false; break; }
      if (sigue) { ok = true; break; }
    }
    if (ok === null) continue;
    const tramo = e.t < CORTE ? 'hasta2025' : '2026';
    for (const g of [tramo, 'todo']) {
      const c = cuenta[g] ??= {};
      const k = `${e.tramo}`;
      const x = c[k] ??= { n: 0, sigue: 0, nBaja: 0, sigueBaja: 0, azar: 0 };
      x.n++; if (ok) x.sigue++; x.azar += 1 - e.devuelto / 100;
      if (e.dir < 0) { x.nBaja++; if (ok) x.sigueBaja++; }
    }
  }
  res.marcos[m] = cuenta;
  console.log(`\n${m}: ${v.length} velas, ${eventos.length} lecturas`);
  for (const g of ['hasta2025', '2026', 'todo']) {
    const c = cuenta[g] || {};
    console.log(' ', g, TRAMOS.map((t, k) => { const x = c[k]; return x ? `${t[0]}-${t[1]}%: ${Math.round(100 * x.sigue / x.n)}% (azar ${Math.round(100 * x.azar / x.n)}) de ${x.n}` : `${t[0]}-${t[1]}%: —`; }).join(' · '));
  }
}
await writeFile(salida, JSON.stringify(res));
