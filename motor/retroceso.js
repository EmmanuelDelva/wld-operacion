// Señal de WLD en 1 hora: retroceso a la EMA 20, a favor de la tendencia de 4 horas y con el interés abierto subiendo.
// Es la misma regla del indicador “Señal WLD 1 hora” de TradingView y de marcador/calcula.py. A prueba, sin dinero.
// Corre igual en el teléfono y en Node (pruebas/retroceso.mjs la compara con Python).

export const HORA = 3600e3;
export const REGLA = { stop: 3, s1: 1.5, s2: 6, mitad: 0.5, horas: 72, costo: 0.0014, margen: 40, desde: Date.UTC(2026, 11, 23) };

function ema(x, n) {
  const k = 2 / (n + 1), y = new Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = i ? x[i] * k + y[i - 1] * (1 - k) : x[0];
  return y;
}

// v: velas de 1 hora {t, o, h, l, c}, ya cerradas y sin huecos.
export function indicadores(v) {
  const c = v.map(x => x.c), eR = ema(c, 20), eL = ema(c, 50), mov = new Array(v.length).fill(null), t4 = new Array(v.length).fill(0);
  let suma = 0, f = null, s = null, lado = 0;
  for (let i = 0; i < v.length; i++) {
    const tr = i ? Math.max(v[i].h - v[i].l, Math.abs(v[i].h - c[i - 1]), Math.abs(v[i].l - c[i - 1])) : v[i].h - v[i].l;
    if (i < 14) { suma += tr; if (i === 13) mov[i] = suma / 14; } else mov[i] = mov[i - 1] + (tr - mov[i - 1]) / 14;
    if ((v[i].t + HORA) % (4 * HORA) === 0) {                       // cierra una vela de 4 horas
      f = f === null ? c[i] : f + (c[i] - f) * 2 / 21; s = s === null ? c[i] : s + (c[i] - s) * 2 / 51;
      lado = Math.sign(f - s);
    }
    t4[i] = lado;
  }
  return { eR, eL, mov, t4 };
}

// Cambio del interés abierto en las 4 horas que terminan al cierre de la vela que abrió en t. null si falta el dato.
export function cambioOI(oi, t) {
  const a = oi.get(t + HORA), b = oi.get(t - 3 * HORA);
  return a && b ? a / b - 1 : null;
}

function retroceso(v, I, i) {
  if (i < 3) return 0;
  const lejos = s => [1, 2, 3].every(k => s === 1 ? v[i - k].l > I.eR[i - k] : v[i - k].h < I.eR[i - k]);
  if (I.eR[i] > I.eL[i] && lejos(1) && v[i].l <= I.eR[i] && v[i].c > I.eL[i]) return 1;
  if (I.eR[i] < I.eL[i] && lejos(-1) && v[i].h >= I.eR[i] && v[i].c < I.eL[i]) return -1;
  return 0;
}

// Sigue una operación vela por vela. `viva` es la vela que todavía no cierra (o null).
export function sigue(op, v, desde, viva = null) {
  const s = op.lado, R = REGLA, r = R.stop * op.mov;
  Object.assign(op, { stop: op.ent - s * r, stopHoy: op.ent - s * r, s1: op.ent + s * R.s1 * op.mov, s2: op.ent + s * R.s2 * op.mov, mitad: false, fin: null, r: 0 });
  let q = 1, g = 0;
  const velas = viva ? [...v.slice(desde), viva] : v.slice(desde);
  const cierra = (fin, px, t) => { op.fin = fin; op.t1 = t; op.sale = px; op.r = g - R.costo * op.ent / r; return op; };
  for (let j = 0; j < velas.length; j++) {
    const x = velas[j], cerrada = x !== viva;
    if (s === 1 ? x.l <= op.stopHoy : x.h >= op.stopHoy) { g += q * s * (op.stopHoy - op.ent) / r; return cierra(op.mitad ? 'entrada' : 'stop', op.stopHoy, x.t + HORA); }
    if (!op.mitad && (s === 1 ? x.h >= op.s1 : x.l <= op.s1)) { op.mitad = true; g += R.mitad * R.s1 / R.stop; q -= R.mitad; op.stopHoy = op.ent; }
    if (op.mitad && (s === 1 ? x.h >= op.s2 : x.l <= op.s2)) { g += q * R.s2 / R.stop; return cierra('final', op.s2, x.t + HORA); }
    if (cerrada && j + 1 >= R.horas) { g += q * s * (x.c - op.ent) / r; return cierra('tiempo', x.c, x.t + HORA); }
  }
  const px = velas.length ? velas[velas.length - 1].c : op.ent;
  op.r = g + q * s * (px - op.ent) / r - R.costo * op.ent / r;       // cómo iría si se cerrara ahora
  return op;
}

// Lee todo de una vez: qué operación está viva, qué falta para la siguiente y qué ha cerrado.
// `oiVivo` es el interés abierto de este momento (opcional): se compara como lo hará la vela al cerrar, contra 4 horas antes de su cierre.
export function lee(velas, oi, ahora, oiVivo = null) {
  const v = velas.filter(x => x.t + HORA <= ahora), viva = velas.find(x => x.t <= ahora && x.t + HORA > ahora) || null;
  const I = indicadores(v), n = v.length - 1, ops = [];
  let sinOI = false;
  for (let i = 250; i <= n; i++) {
    const s = retroceso(v, I, i);
    if (!s || s !== I.t4[i]) continue;
    const d = cambioOI(oi, v[i].t);
    if (d === null) { if (i === n) sinOI = true; continue; }
    if (d <= 0) continue;
    ops.push(sigue({ lado: s, t0: v[i].t + HORA, ent: v[i].c, mov: I.mov[i], oi: d }, v, i + 1, viva));
  }
  const px = viva ? viva.c : v[n].c, lado = I.t4[n], eR = I.eR[n], eL = I.eL[n], mov = I.mov[n];
  const eRviva = viva ? eR + (viva.c - eR) * 2 / 21 : eR, eLviva = viva ? eL + (viva.c - eL) * 2 / 51 : eL;
  const separada = [0, 1, 2].every(k => lado === 1 ? v[n - k].l > I.eR[n - k] : v[n - k].h < I.eR[n - k]);
  const toca = !!viva && (lado === 1 ? viva.l <= eRviva : viva.h >= eRviva);
  const antes = viva && oi.get(viva.t - 3 * HORA);
  let dOI = oiVivo && antes ? oiVivo / antes - 1 : null;
  for (let k = 0; k < 3 && dOI === null; k++) dOI = cambioOI(oi, v[n - k].t);
  return {
    px, lado, eR: eRviva, eL: eLviva, mov, dOI, sinOI,
    alineada: Math.sign(eR - eL) === lado, separada, toca, cierre: v[n].t + 2 * HORA,
    vivas: ops.filter(o => !o.fin), cerradas: ops.filter(o => o.fin).sort((a, b) => b.t1 - a.t1),
    siguiente: { ent: eRviva, stop: eRviva - lado * REGLA.stop * mov, s1: eRviva + lado * REGLA.s1 * mov, s2: eRviva + lado * REGLA.s2 * mov }
  };
}

// Lo que quita el stop del capital, ya con comisiones, con el margen de siempre.
export function riesgo(ent, stop, apalancamiento) {
  return REGLA.margen / 100 * apalancamiento * (Math.abs(ent - stop) / ent * 100 + 0.2);
}
