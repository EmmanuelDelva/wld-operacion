// node pruebas/medir-patrones.mjs index.html <velas de 5 m en JSON> <salida.json> [marcos]
// Igual que la app en vivo: en cada vela cerrada corre los detectores de patrones con las 210 velas que
// la app ve, y toma el patrón en el momento en que pasa a CONFIRMADO. Entra al cierre de esa vela,
// stop en la invalidación que muestra la app, objetivo el que muestra la app. Stop primero si una vela
// toca los dos. Compara con el azar (la probabilidad que da la pura distancia) y descuenta 0.20 %.
import { readFile, writeFile } from 'node:fs/promises';
import vm from 'node:vm';
import { agrupar } from '../motor/lectura.js';
const [html, datos, salida, soloMarcos] = process.argv.slice(2);
const lineas = (await readFile(html, 'utf8')).split('\n');
const ini = lineas.findIndex(l => l.startsWith('<script>')) + 1;
const fin = lineas.findIndex(l => l.startsWith('async function correr'));
const ctx = vm.createContext({ console, Math, Date, JSON, Number, String, Array, Object, Set, Map, isFinite, parseFloat,
  document: { querySelector: () => null, addEventListener() {} }, localStorage: { getItem: () => null, setItem() {} },
  window: {}, navigator: {}, setTimeout, clearTimeout });
vm.runInContext(lineas.slice(ini, fin).join('\n'), ctx);
vm.runInContext('TICK=0.0001; STEP=1;', ctx);
const detectar = vm.runInContext(`(w)=>{ const a=atr(w); if(!a) return [];
  return [].concat(patDobles(w,a),patTriples(w,a),patHCH(w,a),patBandera(w,a),patOBs(w,a),patFVGs(w,a)).map(x=>({...x,_a:a})); }`, ctx);
const crudo = JSON.parse(await readFile(datos, 'utf8'));
const v5 = crudo.map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], vol: r[5], tbv: r[6] }));
const CORTE = Date.UTC(2026, 0, 1);
const marcos = Object.fromEntries(Object.entries({ '5m': 5, '15m': 15, '1h': 60, '4h': 240, '1d': 1440 })
  .filter(([m]) => !soloMarcos || soloMarcos.split(',').includes(m)));
const res = {};
for (const [m, min] of Object.entries(marcos)) {
  const v = min === 5 ? v5 : agrupar(v5, 5, min);
  const vistos = new Set();
  const ev = [];
  for (let e = 210; e < v.length - 1; e++) {
    const w = v.slice(e - 210, e);
    const ult = w[w.length - 1];
    for (const x of detectar(w)) {
      // zonas (order blocks y FVG): orden límite en el borde que muestra la app, en cuanto aparece VIGENTE
      if (x.estado === 'VIGENTE' && x.zona && x.obj != null && x.stop != null) {
        const clave = `${x.tipo}|${x.dir}|${x.ini && x.ini.t}`;
        if (vistos.has(clave)) continue;
        vistos.add(clave);
        const s = x.dir === 'long' ? 1 : -1, borde = s > 0 ? x.zona[1] : x.zona[0], stop = parseFloat(x.stop);
        if ((borde - stop) * s <= 0 || (x.obj - borde) * s <= 0) continue;
        let j = e, lleno = -1;
        for (; j < Math.min(v.length, e + 60); j++) {
          const y = v[j];
          if (s > 0 ? y.h >= x.obj : y.l <= x.obj) break;            // se fue sin llenar la orden
          if (s > 0 ? y.l <= borde : y.h >= borde) { lleno = j; break; }
        }
        if (lleno < 0) continue;
        let ok = null;
        for (let k = lleno; k < v.length; k++) {
          const y = v[k];
          if (s > 0 ? y.l <= stop : y.h >= stop) { ok = false; break; }
          if (k > lleno && (s > 0 ? y.h >= x.obj : y.l <= x.obj)) { ok = true; break; }
        }
        if (ok === null) continue;
        const dInv = Math.abs(borde - stop), dObj = Math.abs(x.obj - borde);
        ev.push({ tipo: x.tipo, t: ult.t, ok, base: dInv / (dInv + dObj), R: (ok ? dObj / dInv : -1) - 0.002 * borde / dInv });
        continue;
      }
      if (x.estado !== 'CONFIRMADO' || !x.act || x.act.t !== ult.t || x.obj == null) continue;
      const clave = `${x.tipo}|${x.dir}|${x.ini && x.ini.t}`;
      if (vistos.has(clave)) continue;
      vistos.add(clave);
      const s = x.dir === 'long' ? 1 : -1;
      const entrada = ult.c;
      let stop = x.stop != null ? parseFloat(x.stop) : null;
      if (stop == null && x.zona) stop = s > 0 ? x.zona[0] - 0.3 * x._a : x.zona[1] + 0.3 * x._a;
      if (stop == null || (entrada - stop) * s <= 0 || (x.obj - entrada) * s <= 0) continue;
      const dInv = Math.abs(entrada - stop), dObj = Math.abs(x.obj - entrada);
      let ok = null;
      for (let j = e; j < v.length; j++) {
        const y = v[j];
        if (s > 0 ? y.l <= stop : y.h >= stop) { ok = false; break; }
        if (s > 0 ? y.h >= x.obj : y.l <= x.obj) { ok = true; break; }
      }
      if (ok === null) continue;
      const costoR = 0.002 * entrada / dInv;
      ev.push({ tipo: x.tipo, t: ult.t, ok, base: dInv / (dInv + dObj), R: (ok ? dObj / dInv : -1) - costoR });
    }
  }
  const c = {};
  for (const x of ev) for (const g of ['todo', x.t < CORTE ? 'hasta2025' : '2026']) {
    const y = (c[x.tipo] ??= {})[g] ??= { n: 0, w: 0, base: 0, R: 0 };
    y.n++; if (x.ok) y.w++; y.base += x.base; y.R += x.R;
  }
  res[m] = c;
  console.log(`\n${m}:`);
  for (const [tipo, g] of Object.entries(c)) {
    const f = y => y ? `${Math.round(100 * y.w / y.n)}% de ${y.n} (azar ${Math.round(100 * y.base / y.n)}%, ${(y.R / y.n >= 0 ? '+' : '') + (y.R / y.n).toFixed(2)}R)` : '—';
    console.log(`  ${tipo}: hasta 2025 ${f(g.hasta2025)} · 2026 ${f(g['2026'])}`);
  }
}
await writeFile(salida, JSON.stringify(res));
