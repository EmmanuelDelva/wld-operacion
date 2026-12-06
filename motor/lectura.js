// Lectura de la app unificada: impulsos, alcance, flujo, bitácora y respuestas de las IA.
// Cálculo puro, sin pantalla: corre igual en el teléfono y en Node (las mediciones con la historia
// usan este mismo archivo, así lo que se mide es exactamente lo que la app muestra).

const MIN = 60_000;
const DIA = 1440 * MIN;
const BLOQUE = 360 * MIN;

// ---------- Velas ----------

// Arma velas más grandes desde una serie base, alineadas al inicio del día UTC (como TradingView y Binance).
// Solo devuelve grupos completos. Acepta velas con vol/tbv (formato de la app) o v/tb (formato del motor).
export function agrupar(velas, minutosBase, minutosDestino) {
  const esperadas = minutosDestino / minutosBase;
  const paso = minutosDestino * MIN;
  const grupos = new Map();
  for (const x of velas) {
    const dia = Math.floor(x.t / DIA) * DIA;
    const inicio = dia + Math.floor((x.t - dia) / paso) * paso;
    let g = grupos.get(inicio);
    if (!g) grupos.set(inicio, g = { t: inicio, o: x.o, h: x.h, l: x.l, c: x.c, vol: 0, tbv: 0, n: 0 });
    g.h = Math.max(g.h, x.h);
    g.l = Math.min(g.l, x.l);
    g.c = x.c;
    g.vol += x.vol ?? x.v ?? 0;
    g.tbv += x.tbv ?? x.tb ?? 0;
    g.n++;
  }
  return [...grupos.values()].filter(g => g.n === esperadas).sort((a, b) => a.t - b.t)
    .map(({ n, ...g }) => g);
}

// Igual que agrupar, pero conserva el último grupo aunque esté incompleto: es la vela viva.
// La app trata la última vela de cada serie como viva y la quita al leer; así las series armadas
// (45 m y 3 h) se comportan igual que las que da Binance.
export function agruparVivo(velas, minutosBase, minutosDestino) {
  if (!velas || !velas.length) return [];
  const esperadas = minutosDestino / minutosBase;
  const paso = minutosDestino * MIN;
  const grupos = [];
  let g = null;
  for (const x of velas) {
    const dia = Math.floor(x.t / DIA) * DIA;
    const inicio = dia + Math.floor((x.t - dia) / paso) * paso;
    if (!g || g.t !== inicio) {
      if (g && g.n !== esperadas) grupos.pop();
      g = { t: inicio, o: x.o, h: x.h, l: x.l, c: x.c, vol: 0, tbv: 0, n: 0 };
      grupos.push(g);
    }
    g.h = Math.max(g.h, x.h);
    g.l = Math.min(g.l, x.l);
    g.c = x.c;
    g.vol += x.vol ?? x.v ?? 0;
    g.tbv += x.tbv ?? x.tb ?? 0;
    g.n++;
  }
  return grupos.map(({ n, ...y }) => y);
}

function rangoVerdadero(v, i) {
  if (i === 0) return v[0].h - v[0].l;
  return Math.max(v[i].h - v[i].l, Math.abs(v[i].h - v[i - 1].c), Math.abs(v[i].l - v[i - 1].c));
}

// ATR simple de n velas en cada punto (null mientras no hay n velas).
export function atrSerie(v, n = 14) {
  const out = new Array(v.length).fill(null);
  let suma = 0;
  for (let i = 0; i < v.length; i++) {
    suma += rangoVerdadero(v, i);
    if (i >= n) suma -= rangoVerdadero(v, i - n);
    if (i >= n - 1) out[i] = suma / n;
  }
  return out;
}

// ---------- Impulsos ----------

// Zigzag causal: un giro se confirma cuando el precio se aleja del extremo al menos k ATR.
// Devuelve un objeto que se alimenta vela por vela (para la medición) y sirve igual para la app.
export function nuevoZigzag(k = 3) {
  return { k, dir: 0, piv: [], ext: null, ini: null, i: -1 };
}

export function pasoZigzag(z, x, a, i) {
  z.i = i;
  // Los extremos se siguen desde la primera vela; el umbral de giro solo se aplica cuando ya hay ATR.
  const umbral = a == null ? Infinity : z.k * a;
  if (z.dir === 0) {
    if (!z.ini) { z.ini = { hi: { i, t: x.t, px: x.h }, lo: { i, t: x.t, px: x.l } }; return z; }
    if (x.h > z.ini.hi.px) z.ini.hi = { i, t: x.t, px: x.h };
    if (x.l < z.ini.lo.px) z.ini.lo = { i, t: x.t, px: x.l };
    if (z.ini.hi.px - z.ini.lo.px >= umbral) {
      if (z.ini.lo.i < z.ini.hi.i) { z.piv.push({ ...z.ini.lo, tipo: 'L' }); z.dir = 1; z.ext = { ...z.ini.hi }; }
      else { z.piv.push({ ...z.ini.hi, tipo: 'H' }); z.dir = -1; z.ext = { ...z.ini.lo }; }
    }
    return z;
  }
  if (z.dir > 0) {
    if (x.h >= z.ext.px) z.ext = { i, t: x.t, px: x.h };
    else if (z.ext.px - x.l >= umbral) {
      z.piv.push({ ...z.ext, tipo: 'H' });
      z.dir = -1;
      z.ext = { i, t: x.t, px: x.l };
    }
  } else {
    if (x.l <= z.ext.px) z.ext = { i, t: x.t, px: x.l };
    else if (x.h - z.ext.px >= umbral) {
      z.piv.push({ ...z.ext, tipo: 'L' });
      z.dir = 1;
      z.ext = { i, t: x.t, px: x.h };
    }
  }
  if (z.piv.length > 12) z.piv.splice(0, z.piv.length - 12);
  return z;
}

// Tramos de corrección: menos de 38.2 % devuelto es impulso sano; hasta 61.8 %, corrigiendo;
// más, en duda. Si el tramo nuevo ya rebasó 61.8 % del anterior, el nuevo pasa a ser el impulso.
export const TRAMOS = [[0, 23.6], [23.6, 38.2], [38.2, 50], [50, 61.8], [61.8, 78.6], [78.6, 100]];
export const tramoDe = g => { for (let k = 0; k < TRAMOS.length; k++) if (g < TRAMOS[k][1] || k === TRAMOS.length - 1) return k; return TRAMOS.length - 1; };

// Lee el impulso vigente de un zigzag en el precio de ahora.
export function leerImpulso(z, precio) {
  if (z.dir === 0 || !z.piv.length || !z.ext) return null;
  const P = z.piv[z.piv.length - 1];
  const X = z.ext;
  const Pa = z.piv.length > 1 ? z.piv[z.piv.length - 2] : null;
  const tramoNuevo = Math.abs(X.px - P.px);
  const tramoViejo = Pa ? Math.abs(P.px - Pa.px) : null;
  const q = tramoViejo ? tramoNuevo / tramoViejo : Infinity;
  let A, B, dir, correccion = null;
  if (Pa && q < 0.618) {
    // El mercado sigue al tramo anterior; lo de ahora es su corrección.
    A = Pa; B = P; dir = -z.dir;
    correccion = { desde: { t: P.t, px: P.px }, hasta: { t: X.t, px: X.px }, pct: 100 * (X.px / P.px - 1) };
  } else {
    A = P; B = X; dir = z.dir;
  }
  const rango = Math.abs(B.px - A.px);
  if (!rango) return null;
  const devuelto = 100 * Math.max(0, dir > 0 ? (B.px - precio) / rango : (precio - B.px) / rango);
  const estado = devuelto >= 100 ? 'roto' : devuelto >= 61.8 ? 'en duda' : devuelto >= 38.2 ? 'corrigiendo' : 'sano';
  return {
    dir, origen: { t: A.t, px: A.px }, extremo: { t: B.t, px: B.px },
    pct: 100 * (B.px / A.px - 1), devuelto, tramo: tramoDe(devuelto), estado, correccion,
    // nivel donde el impulso muere y nivel que lo extiende
    muere: A.px, extiende: B.px,
  };
}

export function impulsoDe(v, k = 3) {
  if (!v || v.length < 30) return null;
  const a = atrSerie(v);
  const z = nuevoZigzag(k);
  for (let i = 0; i < v.length; i++) pasoZigzag(z, v[i], a[i], i);
  return leerImpulso(z, v[v.length - 1].c);
}

// Jerarquía: manda el impulso de la temporalidad más alta que sigue vivo (devolvió menos de 61.8 %).
export const MARCOS_IMPULSO = ['1d', '4h', '1h', '15m'];
export function jerarquiaImpulsos(series, precio, k = 3) {
  const filas = [];
  for (const m of MARCOS_IMPULSO) {
    const v = series[m];
    if (!v || v.length < 30) continue;
    const a = atrSerie(v);
    const z = nuevoZigzag(k);
    for (let i = 0; i < v.length; i++) pasoZigzag(z, v[i], a[i], i);
    const imp = leerImpulso(z, precio);
    if (imp) filas.push({ marco: m, ...imp });
  }
  const manda = filas.find(f => f.devuelto < 61.8) || filas[0] || null;
  const dentro = manda ? filas[filas.indexOf(manda) + 1] || null : null;
  return { filas, manda, dentro };
}

// ---------- Alcance ----------

const cuantil = (xs, q) => {
  const s = xs.filter(x => isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const p = (s.length - 1) * q;
  const i = Math.floor(p);
  return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (p - i);
};

// Cuánto suele recorrer el bloque de 6 horas en curso (en hora de Guadalajara: 18-00, 00-06, 06-12, 12-18)
// y el día, medido con las velas de 1 h de los últimos «dias». «Típico» lo alcanza la mitad de las veces;
// «amplio», 2 de cada 10.
export function alcance(v1h, precio, ahora = Date.now(), dias = 90) {
  if (!v1h || v1h.length < 200) return null;
  const t0 = Math.floor(ahora / BLOQUE) * BLOQUE;
  const k = Math.floor((t0 % DIA) / BLOQUE);
  const desde = t0 - dias * DIA;
  const bloques = new Map();
  const diasM = new Map();
  for (const b of v1h) {
    if (b.t < desde) continue;
    const tb = Math.floor(b.t / BLOQUE) * BLOQUE;
    const td = Math.floor(b.t / DIA) * DIA;
    for (const [mapa, clave] of [[bloques, tb], [diasM, td]]) {
      let g = mapa.get(clave);
      if (!g) mapa.set(clave, g = { t: clave, o: b.o, h: b.h, l: b.l, c: b.c, n: 0 });
      g.h = Math.max(g.h, b.h); g.l = Math.min(g.l, b.l); g.c = b.c; g.n++;
    }
  }
  const hechos = [...bloques.values()].filter(g => g.t < t0 && g.n === 6 && Math.floor((g.t % DIA) / BLOQUE) === k);
  const diasHechos = [...diasM.values()].filter(g => g.t < Math.floor(ahora / DIA) * DIA && g.n === 24);
  const medir = (gs, q) => ({
    arriba: cuantil(gs.map(g => g.h / g.o - 1), q),
    abajo: cuantil(gs.map(g => 1 - g.l / g.o), q),
  });
  const actual = bloques.get(t0) || { o: precio, h: precio, l: precio };
  const hoy = diasM.get(Math.floor(ahora / DIA) * DIA) || { o: precio, h: precio, l: precio };
  const armar = (g, gs) => {
    const tip = medir(gs, 0.5);
    const amp = medir(gs, 0.8);
    return {
      apertura: g.o, maximo: Math.max(g.h, precio), minimo: Math.min(g.l, precio), casos: gs.length,
      tipicoArriba: g.o * (1 + tip.arriba), tipicoAbajo: g.o * (1 - tip.abajo),
      amplioArriba: g.o * (1 + amp.arriba), amplioAbajo: g.o * (1 - amp.abajo),
      pctTipico: 100 * (tip.arriba + tip.abajo) / 2, pctAmplio: 100 * (amp.arriba + amp.abajo) / 2,
    };
  };
  const HORAS = ['18:00–00:00', '00:00–06:00', '06:00–12:00', '12:00–18:00'];
  return {
    bloque: { horas: HORAS[k], resta: t0 + BLOQUE - ahora, ...armar(actual, hechos) },
    dia: { resta: Math.floor(ahora / DIA) * DIA + DIA - ahora, ...armar(hoy, diasHechos) },
  };
}

// Dónde cae un precio contra el alcance: dentro de lo típico, entre típico y amplio, o más allá.
export function ubicarEnAlcance(px, al) {
  if (!al || px == null) return null;
  const arriba = px >= al.apertura;
  const tip = arriba ? al.tipicoArriba : al.tipicoAbajo;
  const amp = arriba ? al.amplioArriba : al.amplioAbajo;
  const yaTocado = arriba ? al.maximo >= px : al.minimo <= px;
  if (yaTocado) return { nivel: 'ya tocado', texto: 'el precio ya pasó por aquí en este periodo' };
  if (arriba ? px <= tip : px >= tip) return { nivel: 'típico', texto: 'dentro de lo típico: lo alcanza 1 de cada 2' };
  if (arriba ? px <= amp : px >= amp) return { nivel: 'amplio', texto: 'entre típico y amplio: lo alcanzan 2 a 5 de cada 10' };
  return { nivel: 'lejos', texto: 'más allá de lo amplio: menos de 2 de cada 10' };
}

// ---------- Flujo ----------

// Compra y venta agresiva por minuto desde las velas de 1 m (tbv = compra a mercado), en USDT.
export function flujoDeVelas(v1m) {
  return (v1m || []).map(x => {
    const compra = (x.tbv ?? x.tb ?? 0) * x.c;
    const total = (x.vol ?? x.v ?? 0) * x.c;
    return { t: x.t, compra, venta: total - compra };
  });
}

export function sumarFlujo(minutos, desde) {
  let compra = 0;
  let venta = 0;
  for (const m of minutos) if (m.t >= desde) { compra += m.compra; venta += m.venta; }
  const total = compra + venta;
  return { compra, venta, neto: compra - venta, pct: total ? 100 * (compra - venta) / total : null };
}

// Lectura de open interest contra precio en la última hora (series de 5 m).
export function cuadranteOI(oiHist, v5m) {
  if (!oiHist || oiHist.length < 2 || !v5m || v5m.length < 13) return null;
  const oi0 = +oiHist[0].sumOpenInterest;
  const oi1 = +oiHist[oiHist.length - 1].sumOpenInterest;
  const t0 = +oiHist[0].timestamp;
  const ref = v5m.find(x => x.t >= t0) || v5m[v5m.length - 13];
  const px1 = v5m[v5m.length - 1].c;
  const dOi = 100 * (oi1 / oi0 - 1);
  const dPx = 100 * (px1 / ref.o - 1);
  let texto;
  if (Math.abs(dOi) < 0.3) texto = 'open interest casi quieto: el precio se mueve sin posiciones nuevas';
  else if (dPx >= 0 && dOi > 0) texto = 'sube con open interest subiendo: entran largos nuevos';
  else if (dPx >= 0) texto = 'sube con open interest bajando: cierran cortos';
  else if (dOi > 0) texto = 'baja con open interest subiendo: entran cortos nuevos';
  else texto = 'baja con open interest bajando: cierran largos';
  return { dOi, dPx, texto, largosNuevos: dPx >= 0 && dOi >= 0.3 };
}

// ---------- Bitácora ----------

// Sigue una idea con las velas posteriores. Si una vela toca el stop y un objetivo, cuenta el stop.
// idea: {ts, dir, entrada, stop, tps:[...], tipo:'mercado'|'limite'} · velas: cerradas, ascendentes.
export function seguirIdea(idea, velas, ahora = Date.now(), venceH = 48) {
  const s = idea.dir === 'long' ? 1 : -1;
  const r = Math.abs(idea.entrada - idea.stop);
  if (!r) return { estado: 'inválida' };
  let lleno = idea.tipo !== 'limite';
  let mejor = 0;
  let tLleno = lleno ? idea.ts : null;
  for (const x of velas) {
    if (x.t < idea.ts) continue;
    if (!lleno) {
      if (x.t - idea.ts > 6 * 3600e3) return { estado: 'no se llenó', tps: 0 };
      if (s > 0 ? x.l <= idea.entrada : x.h >= idea.entrada) { lleno = true; tLleno = x.t; }
      else continue;
    }
    const tocaStop = s > 0 ? x.l <= (mejor >= 1 ? idea.entrada : idea.stop) : x.h >= (mejor >= 1 ? idea.entrada : idea.stop);
    if (tocaStop) return cerrarIdea(idea, mejor, mejor >= 1 ? 'break-even tras TP1' : 'stop', x.t);
    for (let k = mejor; k < idea.tps.length; k++) {
      if (s > 0 ? x.h >= idea.tps[k] : x.l <= idea.tps[k]) mejor = k + 1;
    }
    if (mejor === idea.tps.length) return cerrarIdea(idea, mejor, 'TP' + mejor, x.t);
    if (x.t - (tLleno || idea.ts) > venceH * 3600e3) return cerrarIdea(idea, mejor, 'vencida', x.t, x.c);
  }
  return { estado: lleno ? 'abierta' : 'esperando entrada', tps: mejor };
}

// Resultado en R con la escalera 40 % / 35 % / 25 % y el stop a break-even al tocar TP1.
function cerrarIdea(idea, tps, motivo, t, cierre) {
  const r = Math.abs(idea.entrada - idea.stop);
  const s = idea.dir === 'long' ? 1 : -1;
  const pesos = idea.tps.length >= 3 ? [0.4, 0.35, 0.25] : idea.tps.length === 2 ? [0.5, 0.5] : [1];
  const rDe = px => s * (px - idea.entrada) / r;
  let R = 0;
  if (tps === 0) R = motivo === 'vencida' && cierre != null ? rDe(cierre) : -1;
  else {
    for (let k = 0; k < tps; k++) R += pesos[k] * rDe(idea.tps[k]);
    if (motivo === 'vencida' && cierre != null) { let resto = 0; for (let k = tps; k < pesos.length; k++) resto += pesos[k]; R += resto * Math.max(0, rDe(cierre)); }
  }
  return { estado: 'cerrada', motivo, tps, R: Math.round(R * 100) / 100, t };
}

// Sigue una predicción de patrón: ¿llegó al objetivo o a la invalidación primero?
export function seguirPatron(p, velas) {
  const s = p.dir === 'long' ? 1 : -1;
  for (const x of velas) {
    if (x.t < p.ts) continue;
    const muere = s > 0 ? x.l <= p.invalida : x.h >= p.invalida;
    if (muere) return { estado: 'cerrada', motivo: 'invalidado', ok: false, t: x.t };
    if (s > 0 ? x.h >= p.objetivo : x.l <= p.objetivo) return { estado: 'cerrada', motivo: 'objetivo', ok: true, t: x.t };
    if (x.t - p.ts > 72 * 3600e3) return { estado: 'cerrada', motivo: 'vencido', ok: null, t: x.t };
  }
  return { estado: 'abierta' };
}

// Lee la línea final que se les pide a Claude, ChatGPT y Gemini:
// «VEREDICTO IA: SHORT · entrada 0.1934 · stop 0.1968 · TP1 0.1910 · TP2 0.1896 · TP3 0.1870»
export function leerVeredictoIA(texto) {
  if (!texto) return null;
  const lineas = String(texto).split(/\n/).reverse();
  const l = lineas.find(x => /veredicto\s*ia/i.test(x)) || lineas.find(x => /\b(long|short|largo|corto|esperar)\b/i.test(x) && /stop/i.test(x));
  if (!l) return null;
  const num = s => { const m = l.match(new RegExp(s + '[^0-9]{0,12}([0-9]+[.,][0-9]+|[0-9]+)', 'i')); return m ? parseFloat(m[1].replace(',', '.')) : null; };
  let dir = null;
  if (/\b(long|largo|compra)\b/i.test(l)) dir = 'long';
  if (/\b(short|corto|venta)\b/i.test(l)) dir = 'short';
  if (/\besperar\b|no operar|sin entrada/i.test(l)) dir = null;
  const entrada = num('entrada');
  const stop = num('stop');
  const tps = [num('TP1'), num('TP2'), num('TP3')].filter(x => x != null);
  if (!dir) return { dir: null, esperar: true, linea: l.trim() };
  if (entrada == null || stop == null || !tps.length) return { dir, incompleto: true, linea: l.trim() };
  const s = dir === 'long' ? 1 : -1;
  if ((entrada - stop) * s <= 0 || tps.some(t => (t - entrada) * s <= 0)) return { dir, incoherente: true, linea: l.trim() };
  return { dir, entrada, stop, tps, linea: l.trim() };
}

export const INSTRUCCION_IA = 'Al final de tu respuesta escribe una sola línea con este formato exacto, para que la app la registre y lleve la cuenta de tus aciertos: VEREDICTO IA: LONG o SHORT o ESPERAR · entrada <precio> · stop <precio> · TP1 <precio> · TP2 <precio> · TP3 <precio>';

// ---------- Semáforo: ¿le gana al azar? ----------

// Compara una tasa de aciertos contra lo que daría el azar (la pura distancia, o 50 % en dirección).
// Verde solo con al menos `minimo` casos, el intervalo del 95 % completo arriba del azar y al menos 0.10 R por operación
// después de costos (la vara que pusieron ChatGPT y Gemini). Ámbar: llega más que el azar con certeza, pero falta muestra
// o con costos no gana lo suficiente.
// Rojo: con certeza, peor que el azar. Gris: no se distingue del azar.
export const R_MINIMO = 0.10;
export function semaforo({ n, exitos, azar, R = null, minimo = 150, contra = 'por distancia' }) {
  const fmt = x => Math.round(100 * x);
  if (!n || n < 30) return { nivel: 'muestra', clase: 'nd', etiqueta: 'muestra chica', texto: `${n || 0} casos: todavía no alcanza para medir` };
  const p = exitos / n;
  const borde = p - azar;
  const se = Math.sqrt(Math.max(p * (1 - p), azar * (1 - azar)) / n);
  const lo = borde - 1.96 * se;
  const hi = borde + 1.96 * se;
  const texto = `${fmt(p)} % contra ${fmt(azar)} % ${contra} · ${n.toLocaleString('es-MX')} casos` +
    (R != null ? ` · ${R >= 0 ? '+' : '−'}${Math.abs(R).toFixed(2)} R por operación` : '');
  if (n >= minimo && lo > 0 && (R == null || R >= R_MINIMO)) return { nivel: 'verde', clase: 'up', etiqueta: 'le gana al azar', texto };
  if (hi < 0) return { nivel: 'rojo', clase: 'dn', etiqueta: 'peor que el azar', texto };
  if (lo > 0) return { nivel: 'ambar', clase: 'wa', etiqueta: R != null && R <= 0 ? 'llega más que el azar, pero con costos pierde' : R != null && R < R_MINIMO ? 'llega más que el azar, pero con costos casi no gana' : 'arriba del azar, falta muestra', texto };
  return { nivel: 'gris', clase: 'nd', etiqueta: R != null && R < 0 ? 'como el azar; con costos pierde' : 'como el azar', texto };
}

// Lo mismo para una lista de resultados en R (el azar vale cero antes de costos).
export function semaforoR(lista, minimo = 150) {
  const n = lista.length;
  if (n < 30) return { nivel: 'muestra', clase: 'nd', etiqueta: 'muestra chica', n, media: n ? lista.reduce((s, x) => s + x, 0) / n : null, faltan: Math.max(0, minimo - n) };
  const media = lista.reduce((s, x) => s + x, 0) / n;
  const sd = Math.sqrt(lista.reduce((s, x) => s + (x - media) ** 2, 0) / (n - 1));
  const lo = media - 1.96 * sd / Math.sqrt(n);
  const hi = media + 1.96 * sd / Math.sqrt(n);
  const base = { n, media, lo, hi, faltan: Math.max(0, minimo - n) };
  if (n >= minimo && lo > 0 && media >= R_MINIMO) return { ...base, nivel: 'verde', clase: 'up', etiqueta: 'le gana al azar' };
  if (hi < 0) return { ...base, nivel: 'rojo', clase: 'dn', etiqueta: 'peor que el azar' };
  if (lo > 0) return { ...base, nivel: 'ambar', clase: 'wa', etiqueta: 'arriba del azar, falta muestra' };
  return { ...base, nivel: 'gris', clase: 'nd', etiqueta: 'como el azar' };
}

// ---------- Francotirador: la mira ----------

// Comisión de cuenta regular en Binance USD-M (límite 0.02 %, a mercado 0.05 %) y deslizamiento estimado a mercado.
export const COMISION = { limite: 0.0002, mercado: 0.0005, desliz: 0.0003 };
export const PESOS_TP = [0.4, 0.35, 0.25];

// El mínimo (largo) o máximo (corto) de swing más cercano detrás de la entrada, en las últimas `ventana` velas.
export function estructuraDetras(velas, lado, entrada, k = 3, ventana = 96) {
  const v = (velas || []).slice(-ventana);
  let mejor = null;
  for (let i = k; i < v.length - k; i++) {
    const x = v[i];
    let es = true;
    for (let j = 1; j <= k && es; j++) {
      if (lado > 0 ? (v[i - j].l < x.l || v[i + j].l < x.l) : (v[i - j].h > x.h || v[i + j].h > x.h)) es = false;
    }
    if (!es) continue;
    const nivel = lado > 0 ? x.l : x.h;
    if (lado > 0 ? nivel < entrada && (mejor == null || nivel > mejor) : nivel > entrada && (mejor == null || nivel < mejor)) mejor = nivel;
  }
  if (mejor == null && v.length) {
    const ext = lado > 0 ? Math.min(...v.slice(-24).map(x => x.l)) : Math.max(...v.slice(-24).map(x => x.h));
    if (lado > 0 ? ext < entrada : ext > entrada) mejor = ext;
  }
  return mejor;
}

// Arma el disparo de cualquier idea: stop fuera del ruido, los 3 TP en los niveles que suele alcanzar
// el precio en el bloque y en el día, la probabilidad de cada TP si el precio se mueve al azar
// (lo que midió la historia de WLD), el costo con orden límite y a mercado, y el tamaño.
// Con stop a la entrada después del TP1: TP1 = S/(S+d1), TP2 = TP1·d1/d2, TP3 = TP1·d1/d3.
export function armarMira({ lado, entrada, precio, estructura = null, atr15 = 0, alcance = null, equity = 0, riesgoPct = 1,
  paso = 0, minNocional = 0, comision = COMISION, minStopPct = 1.5 }) {
  const s = lado > 0 ? 1 : -1;
  if (!(entrada > 0)) return null;
  precio = precio || entrada;
  const conEstructura = estructura != null && s * (entrada - estructura) > 0;
  let stop = (conEstructura ? estructura : entrada) - s * 0.5 * (atr15 || 0);
  let porMinimo = false;
  if (s * (entrada - stop) / entrada < minStopPct / 100) { stop = entrada * (1 - s * minStopPct / 100); porMinimo = true; }
  const S = Math.abs(entrada - stop);
  // niveles del alcance del lado del disparo, a partir de medio R
  const cand = [];
  if (alcance) for (const [nom, X] of [['bloque', alcance.bloque], ['día', alcance.dia]]) {
    if (!X) continue;
    cand.push({ px: s > 0 ? X.tipicoArriba : X.tipicoAbajo, donde: `típico del ${nom}` });
    cand.push({ px: s > 0 ? X.amplioArriba : X.amplioAbajo, donde: `amplio del ${nom}` });
  }
  const orden = cand.filter(c => Number.isFinite(c.px) && s * (c.px - entrada) >= 0.5 * S).sort((a, b) => s * (a.px - b.px));
  const niveles = [];
  for (const c of orden) {
    const u = niveles[niveles.length - 1];
    if (u && Math.abs(c.px - u.px) < 0.15 * S) u.donde += ' y ' + c.donde;
    else niveles.push({ ...c });
  }
  const tps = niveles.slice(0, 3);
  const base = [0.8, 1.8, 3];
  while (tps.length < 3) {
    const prev = tps.length ? tps[tps.length - 1].px : null;
    const px = prev == null ? entrada + s * base[0] * S : prev + s * S;
    tps.push({ px, donde: alcance ? 'más allá de lo normal hoy' : `${base[tps.length]} R` });
  }
  const d = tps.map(t => Math.abs(t.px - entrada));
  const p1 = S / (S + d[0]);
  const prob = [p1, p1 * d[0] / d[1], p1 * d[0] / d[2]];
  const fTP = PESOS_TP.reduce((a, w, i) => a + w * prob[i], 0);
  const salida = fTP * comision.limite + (1 - fTP) * (comision.mercado + comision.desliz);
  const costoLimite = (comision.limite + salida) * entrada / S;
  const costoMercado = (comision.mercado + comision.desliz + salida) * entrada / S;
  const dif = s * (precio - entrada) / entrada;
  const tipo = dif > 0.0005 ? 'limite' : dif < -0.0005 ? 'stop' : 'precio';
  const costo = tipo === 'stop' ? costoMercado : costoLimite;
  const riesgoUsd = equity * riesgoPct / 100;
  let qty = S > 0 ? riesgoUsd / S : 0;
  if (paso > 0) qty = Math.floor(qty / paso + 1e-9) * paso;
  const nocional = qty * entrada;
  const avisos = [];
  if (minNocional && nocional < minNocional) avisos.push(`el tamaño queda bajo el mínimo de Binance (${minNocional} USDT)`);
  if (S / entrada > 0.035) avisos.push(`stop ancho (${(100 * S / entrada).toFixed(1)} %): el tamaño ya se ajustó para arriesgar lo mismo`);
  return {
    lado: s, entrada, stop, S, stopPct: 100 * S / entrada, porMinimo, conEstructura, estructura: conEstructura ? estructura : null,
    tps: tps.map((t, i) => ({ px: t.px, donde: t.donde, R: d[i] / S, pct: 100 * s * (t.px - entrada) / entrada, prob: prob[i], peso: PESOS_TP[i] })),
    tipo, costoLimite, costoMercado, costo, valorAzar: -costo,
    riesgoUsd, qty, nocional, avisos,
  };
}
