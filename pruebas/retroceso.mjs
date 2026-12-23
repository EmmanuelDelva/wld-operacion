// Compara la señal de la app con la misma cuenta hecha en Python sobre la historia.
// node pruebas/retroceso.mjs <referencia.json>   (velas de 1 h, interés abierto por hora y operaciones de Python)
// Sin archivo, corre solo las pruebas fabricadas.
import assert from 'node:assert';
import fs from 'node:fs';
import { lee, sigue, riesgo, indicadores, HORA, REGLA } from '../motor/retroceso.js';

const vela = (t, o, h, l, c) => ({ t, o, h, l, c });
// salidas, una por una
const op = () => ({ lado: 1, t0: 0, ent: 100, mov: 1 });
let x = sigue(op(), [vela(0, 100, 101, 96.9, 98)], 0); assert.equal(x.fin, 'stop'); assert.ok(Math.abs(x.r - (-1 - REGLA.costo * 100 / 3)) < 1e-9);
x = sigue(op(), [vela(0, 100, 101.6, 99, 101), vela(HORA, 101, 101, 99.9, 100)], 0); assert.equal(x.fin, 'entrada'); assert.ok(x.mitad && x.r > 0.2 && x.r < 0.25);
x = sigue(op(), [vela(0, 100, 101.6, 99, 101), vela(HORA, 101, 106.1, 100.5, 106)], 0); assert.equal(x.fin, 'final'); assert.ok(x.r > 1.2 && x.r < 1.25);
x = sigue(op(), [vela(0, 100, 101.6, 96.9, 101)], 0); assert.equal(x.fin, 'stop');                       // toca los dos: cuenta el stop
x = sigue(op(), Array.from({ length: 72 }, (_, k) => vela(k * HORA, 100, 101, 99, 100.6)), 0); assert.equal(x.fin, 'tiempo');
x = sigue(op(), [vela(0, 100, 101, 99, 100.6)], 0, vela(HORA, 100.6, 101.7, 100, 101.2)); assert.equal(x.fin, null); assert.ok(x.mitad && x.stopHoy === 100);
x = sigue({ lado: -1, t0: 0, ent: 100, mov: 1 }, [vela(0, 100, 100.5, 98.4, 99), vela(HORA, 99, 99.5, 93.9, 94)], 0); assert.equal(x.fin, 'final');
assert.equal(riesgo(0.25, 0.23, 10).toFixed(0), '33');

const f = process.argv[2];
if (f) {
  const d = JSON.parse(fs.readFileSync(f)), v = d.velas.map(q => vela(...q)), oi = new Map(d.oi), fin = v.at(-1).t + HORA;
  const r = lee(v, oi, fin), mias = new Map(r.cerradas.map(o => [o.t0, o]));
  let malos = 0;
  const de = v[250].t, a72 = fin - 72 * HORA;                        // la app calienta 250 velas y Python descarta las que no completan 72 h
  const ref = d.ref.filter(q => q[0] > de && q[0] <= a72), cerr = r.cerradas.filter(o => o.t0 <= a72);
  assert.equal(ref.length, cerr.length);
  for (const [t0, lado, ent, mov, res] of ref) {
    const o = mias.get(t0);
    if (!o || o.lado !== lado || Math.abs(o.ent - ent) > 1e-9 || Math.abs(o.mov - mov) > 1e-6 || Math.abs(o.r - res) > 1e-3) { malos++; if (malos < 6) console.log('distinta', new Date(t0).toISOString(), lado, ent, mov, res, o && [o.lado, o.ent, o.mov, o.r]); }
  }
  console.log(`Python ${ref.length} operaciones, app ${cerr.length}, distintas ${malos}`);
  assert.equal(malos, 0);
  const u = lee([...v, { ...v.at(-1), t: fin }], oi, fin + 60e3, 1.02 * oi.get(fin - 3 * HORA)); assert.ok(Math.abs(u.dOI - 0.02) < 1e-9);
  // con las 1,500 velas que pide la app debe salir lo mismo que con toda la historia
  const c = v.slice(-1500), k = lee(c, oi, fin), a = r.cerradas.filter(o => o.t0 > c[300].t).map(o => o.t0 + ':' + o.lado + ':' + o.fin), b = k.cerradas.filter(o => o.t0 > c[300].t).map(o => o.t0 + ':' + o.lado + ':' + o.fin);
  assert.deepEqual(a, b); console.log('con 1,500 velas:', b.length, 'operaciones iguales; tendencia', r.lado, k.lado, 'EMA', r.eR.toFixed(5), k.eR.toFixed(5));
}
console.log('todo bien');
