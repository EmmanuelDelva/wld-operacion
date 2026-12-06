// Pruebas de motor/lectura.js con datos fabricados (no necesita red).
//   node pruebas/lectura.mjs
import assert from 'node:assert/strict';
import * as L from '../motor/lectura.js';

const H = 3600e3, T0 = Date.UTC(2026, 10, 1);
let ok = 0;
const prueba = (nom, fn) => { fn(); ok++; console.log('✓', nom); };

prueba('agruparVivo arma 3 h desde 1 h y deja la última vela incompleta como viva', () => {
  const v = []; for (let i = 0; i < 10; i++) v.push({ t: T0 + i * H, o: 1, h: 1 + i, l: 1 - i / 100, c: 1, vol: 1, tbv: 0.5 });
  const g = L.agruparVivo(v, 60, 180);
  assert.equal(g.length, 4);
  assert.equal(g[0].h, 3); assert.equal(g[3].h, 10); assert.equal(g[0].vol, 3);
});

prueba('el impulso que manda es el tramo anterior mientras la corrección no pasa de 61.8 %', () => {
  // bajada de 2.0 a 1.0 en 50 velas y rebote a 1.3
  const v = []; let t = T0;
  for (let i = 0; i <= 50; i++) { const p = 2 - i / 50; v.push({ t: t += H, o: p + 0.005, h: p + 0.01, l: p - 0.01, c: p }); }
  for (let i = 1; i <= 15; i++) { const p = 1 + 0.02 * i; v.push({ t: t += H, o: p - 0.005, h: p + 0.01, l: p - 0.01, c: p }); }
  const imp = L.impulsoDe(v, 3);
  assert.equal(imp.dir, -1);
  assert.ok(Math.abs(imp.origen.px - 2.01) < 0.03, 'origen ' + imp.origen.px);
  assert.ok(Math.abs(imp.extremo.px - 0.99) < 0.03, 'extremo ' + imp.extremo.px);
  assert.ok(imp.devuelto > 25 && imp.devuelto < 35, 'devuelto ' + imp.devuelto);
  assert.equal(imp.estado, 'sano');
});

prueba('alcance mide típico y amplio del bloque y del día con 90 días', () => {
  const v = []; let t = Date.UTC(2026, 7, 1);
  for (let d = 0; d < 100; d++) for (let h = 0; h < 24; h++) { const o = 1; v.push({ t: t + (d * 24 + h) * H, o, h: o * 1.004, l: o * 0.996, c: o }); }
  const ahora = t + (99 * 24 + 7) * H + 1000;
  const a = L.alcance(v, 1, ahora);
  assert.equal(a.bloque.casos, 90);
  assert.ok(Math.abs(a.bloque.tipicoArriba - 1.004) < 1e-9);
  assert.equal(L.ubicarEnAlcance(1.002, a.bloque).nivel, 'ya tocado');
  assert.equal(L.ubicarEnAlcance(1.01, a.bloque).nivel, 'lejos');
});

prueba('seguirIdea cuenta el stop primero y sube el stop a la entrada tras TP1', () => {
  const idea = { ts: 0, dir: 'long', entrada: 1, stop: 0.99, tps: [1.01, 1.02, 1.03], tipo: 'mercado' };
  assert.deepEqual(L.seguirIdea(idea, [{ t: 1, o: 1, h: 1.011, l: 0.995, c: 1.01 }, { t: 2, o: 1.01, h: 1.015, l: 0.999, c: 1 }]),
    { estado: 'cerrada', motivo: 'break-even tras TP1', tps: 1, R: 0.4, t: 2 });
  assert.equal(L.seguirIdea(idea, [{ t: 1, o: 1, h: 1.04, l: 0.98, c: 1.03 }]).motivo, 'stop');
  assert.equal(L.seguirIdea(idea, [{ t: 1, o: 1, h: 1.031, l: 0.999, c: 1.03 }]).R, 1.85);
});

prueba('leerVeredictoIA lee la línea final y rechaza niveles del lado equivocado', () => {
  const r = L.leerVeredictoIA('texto\nVEREDICTO IA: SHORT · entrada 0.1934 · stop 0.1968 · TP1 0.1910 · TP2 0.1896 · TP3 0.1870');
  assert.equal(r.dir, 'short'); assert.deepEqual(r.tps, [0.191, 0.1896, 0.187]);
  assert.ok(L.leerVeredictoIA('VEREDICTO IA: SHORT · entrada 0.19 · stop 0.18 · TP1 0.17').incoherente);
  assert.ok(L.leerVeredictoIA('VEREDICTO IA: ESPERAR').esperar);
  assert.equal(L.leerVeredictoIA('sin línea'), null);
});

prueba('cuadranteOI distingue largos nuevos de cierre de cortos', () => {
  const v5 = []; for (let i = 0; i < 13; i++) v5.push({ t: T0 + i * 3e5, o: 1 + i / 1000, h: 1, l: 1, c: 1 + (i + 1) / 1000 });
  const oi = k => [{ timestamp: T0, sumOpenInterest: '100' }, { timestamp: T0 + 36e5, sumOpenInterest: String(100 * k) }];
  assert.ok(L.cuadranteOI(oi(1.01), v5).largosNuevos);
  assert.match(L.cuadranteOI(oi(0.99), v5).texto, /cierran cortos/);
});
prueba('la mira aleja el stop del ruido, ancla los TP al alcance y da la probabilidad de cada uno', () => {
  const A = { bloque: { apertura: 0.5, tipicoArriba: 0.51, amplioArriba: 0.52, tipicoAbajo: 0.49, amplioAbajo: 0.48, maximo: 0.505, minimo: 0.497 },
    dia: { apertura: 0.5, tipicoArriba: 0.525, amplioArriba: 0.54, tipicoAbajo: 0.475, amplioAbajo: 0.46, maximo: 0.505, minimo: 0.497 } };
  const m = L.armarMira({ lado: 1, entrada: 0.5, precio: 0.502, estructura: 0.497, atr15: 0.002, alcance: A, equity: 1500, riesgoPct: 1, paso: 1, minNocional: 5 });
  assert.ok(Math.abs(m.stopPct - 1.5) < 1e-9 && m.porMinimo, 'stop mínimo de 1.5 %');
  assert.deepEqual(m.tps.map(t => t.px), [0.51, 0.52, 0.525]);
  assert.equal(m.tipo, 'limite');
  assert.ok(Math.abs(m.tps[0].prob - 0.0075 / (0.0075 + 0.01)) < 1e-12);
  // si el precio se mueve al azar, la escalera vale cero antes de costos
  const [a, b, c] = m.tps;
  const ev = a.prob * 0.4 * a.R + b.prob * 0.35 * b.R + c.prob * 0.25 * c.R - (1 - a.prob);
  assert.ok(Math.abs(ev) < 1e-9, 'valor al azar ' + ev);
  assert.ok(m.costoLimite < m.costoMercado && Math.abs(m.valorAzar + m.costoLimite) < 1e-12);
  assert.equal(m.qty, 2000);
  // corto con estructura lejana: stop detrás de ella más medio ATR, TP de relleno más allá del alcance
  const k = L.armarMira({ lado: -1, entrada: 0.47, precio: 0.47, estructura: 0.482, atr15: 0.002, alcance: A, equity: 1500, riesgoPct: 1 });
  assert.ok(Math.abs(k.stop - 0.483) < 1e-12);
  assert.equal(k.tps[0].px, 0.46);
  assert.equal(k.tipo, 'precio');
  assert.ok(k.tps.every((t, i) => i === 0 || t.px < k.tps[i - 1].px), 'TP en orden');
  assert.ok(k.tps.some(t => t.donde === 'más allá de lo normal hoy'));
});

prueba('la estructura detrás de la entrada es el swing más cercano', () => {
  const v = []; let t = T0;
  const ls = [1.0, 0.99, 0.98, 0.95, 0.98, 0.99, 1.0, 1.01, 1.0, 0.97, 1.0, 1.02, 1.03, 1.04];
  for (const l of ls) v.push({ t: t += 9e5, o: l + 0.01, h: l + 0.02, l, c: l + 0.01 });
  assert.equal(L.estructuraDetras(v, 1, 1.05, 2), 0.97);
  assert.equal(L.estructuraDetras(v, 1, 0.96, 2), 0.95);
});

prueba('el semáforo solo da verde cuando le gana al azar con muestra y costos', () => {
  assert.equal(L.semaforo({ n: 6370, exitos: Math.round(0.503 * 6370), azar: 0.5 }).nivel, 'gris');
  assert.equal(L.semaforo({ n: 2678, exitos: Math.round(0.65 * 2678), azar: 0.63, R: -0.12 }).nivel, 'ambar');
  assert.equal(L.semaforo({ n: 5496, exitos: Math.round(0.36 * 5496), azar: 0.44, R: -0.7 }).nivel, 'rojo');
  assert.equal(L.semaforo({ n: 400, exitos: 260, azar: 0.5, R: 0.2 }).nivel, 'verde');
  assert.equal(L.semaforo({ n: 120, exitos: 90, azar: 0.5, R: 0.2 }).nivel, 'ambar');
  assert.equal(L.semaforo({ n: 10, exitos: 9, azar: 0.5 }).nivel, 'muestra');
  assert.equal(L.semaforo({ n: 861, exitos: 474, azar: 0.5, R: 0.008 }).nivel, 'ambar', 'gana tan poco que no llega a verde');
  assert.equal(L.semaforoR(Array(200).fill(0).map((_, i) => (i % 2 ? 1.4 : -1))).nivel, 'verde');
  assert.equal(L.semaforoR(Array(60).fill(0).map((_, i) => (i % 2 ? 1 : -1))).nivel, 'gris');
});
console.log(`\n${ok} pruebas bien`);
