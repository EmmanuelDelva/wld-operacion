// Las dos tarjetas de arriba de la app: la señal de 1 hora en vivo y el marcador de los avisos.
// La señal se calcula en este aparato con datos de Binance; el marcador lo rehace GitHub cada mañana (marcador/calcula.py).
import { lee, riesgo, HORA, REGLA } from './retroceso.js';

const API = 'https://fapi.binance.com', SIM = 'WLDUSDT';
const REMOTO = 'https://raw.githubusercontent.com/EmmanuelDelva/wld-operacion/main/marcador/marcador.json', LOCAL = './marcador/marcador.json';

const px = x => x == null || !isFinite(x) ? '—' : x.toFixed(4);
const por = (x, d = 1) => (x < 0 ? '−' : '') + Math.abs(x).toFixed(d) + ' %';
const conSigno = (x, d = 1) => (x > 0 ? '+' : '') + por(x, d);
const dinero = x => { const v = Math.round(x); return (v > 0 ? '+$' : v < 0 ? '−$' : '$') + Math.abs(v); };
const color = x => x > 0 ? 'up' : x < 0 ? 'dn' : 'nd';
const lado = s => s === 1 ? 'compra' : 'venta', Lado = s => s === 1 ? 'Compra' : 'Venta';

export function cuando(t, ahora = Date.now()) {
  const d = new Date(t), dia = x => { const y = new Date(x); return Date.UTC(y.getFullYear(), y.getMonth(), y.getDate()) / 864e5; };
  const k = dia(t) - dia(ahora), h = d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0'), a = d.getHours() === 1 ? 'a la' : 'a las';
  const c = k === 0 ? 'hoy' : k === -1 ? 'ayer' : k === 1 ? 'mañana' : 'el ' + d.toLocaleDateString('es-MX', { weekday: 'long' }) + ' ' + d.getDate();
  return `${c} ${a} ${h}`;
}

const FINES = { stop: 'tocó el stop', entrada: 'primera salida y luego volvió a la entrada', final: 'llegó a la salida final', tiempo: 'se cumplieron 72 horas', contraria: 'salió por señal contraria' };

function barra(o, precio) {
  const en = p => Math.max(0, Math.min(100, 100 * o.lado * (p - o.stop) / (o.lado * (o.s2 - o.stop))));   // izquierda el stop, derecha la salida final
  const e = en(o.ent), s = en(o.s1), p = en(precio), gana = p >= e;
  return `<div class="vv-barra"><div class="vv-tramo ${gana ? 'si' : 'no'}" style="left:${Math.min(e, p).toFixed(1)}%;width:${Math.abs(p - e).toFixed(1)}%"></div>
    <i style="left:${e.toFixed(1)}%"></i><i style="left:${s.toFixed(1)}%"></i><b style="left:${p.toFixed(1)}%"></b></div>
    <div class="vv-ejes">${o.mitad ? '' : '<span style="left:0">stop</span>'}<span style="left:${e.toFixed(1)}%" class="m">${o.mitad ? 'tu stop' : 'entrada'}</span><span style="left:${s.toFixed(1)}%" class="m">1.ª salida</span><span style="right:0">final</span></div>`;
}

function historia(med, s) {
  const h = med && med[s === 1 ? 'compra' : 'venta']; if (!h || !h.n) return '';
  const r = Math.round(h.r), q = Math.abs(r) < 2 ? 'casi nada' : (r > 0 ? '$' + r : `una pérdida de $${-r}`) + ' por cada $100 arriesgados';
  return `<div class="sub">Las ${lado(s)}s de este tipo: ganaron ${Math.round(100 * h.g / h.n)} de cada 100 en 3 años y dejaron ${q}.</div>`;
}

const cuatro = (a) => `<div class="exec">${a.map(([k, n, x]) => `<div class="b"><div class="k">${k}</div><div class="n">${n}</div><div class="x">${x}</div></div>`).join('')}</div>`;
const perdida = (ent, stop) => `Con margen de ${REGLA.margen} %, ese stop quita ${Math.round(riesgo(ent, stop, 10))} % del capital con 10x y ${Math.round(riesgo(ent, stop, 2))} % con 2x.`;

function unaViva(o, precio, ahora, med) {
  const va = 100 * o.lado * (precio / o.ent - 1), falta = q => por(Math.abs(q / precio - 1) * 100);
  const hacer = o.mitad ? `Ya tocó la primera salida: la mitad está cobrada y el stop va en tu entrada, ${px(o.ent)}. Falta la salida final.`
    : `Nada por ahora. Si llega a ${px(o.s1)}, cierra la mitad y pasa el stop a ${px(o.ent)}.`;
  return `<div class="verd ${o.lado === 1 ? 'op' : 'no'}"><div class="vv-cab"><span>Señal de 1 hora</span><span class="pill">a prueba, sin dinero</span></div>
    <div class="t">${Lado(o.lado)} en ${px(o.ent)} <span class="vv-va ${color(va)}">va ${conSigno(va)}</span></div>
    <div class="s">Entró ${cuando(o.t0, ahora)}. Si no llega a nada, se cierra ${cuando(o.t0 + REGLA.horas * HORA, ahora)}.</div>
    ${barra(o, precio)}
    ${cuatro([['Stop', px(o.stopHoy), o.mitad ? 'ya en tu entrada' : 'a ' + falta(o.stopHoy)], ['Precio', px(precio), 'ahora'],
      ['Primera salida', px(o.s1), o.mitad ? 'ya la tocó' : 'la mitad, a ' + falta(o.s1)], ['Salida final', px(o.s2), 'a ' + falta(o.s2)]])}
    <div class="vv-haz"><b>Qué hacer</b> ${hacer}</div>
    ${o.mitad ? '' : `<div class="sub">${perdida(o.ent, o.stop)}</div>`}${historia(med, o.lado)}</div>`;
}

export function tarjetaViva(L, ahora, med) {
  if (!L) return '';
  if (L.vivas.length) return L.vivas.map(o => unaViva(o, L.px, ahora, med)).join('');
  const s = L.lado, n = L.siguiente, dist = 100 * s * (L.px / L.eR - 1);
  const pasos = [
    [true, `La tendencia de 4 horas va ${s === 1 ? 'al alza' : 'a la baja'}: solo busca ${lado(s)}`],
    [L.alineada, L.alineada ? `La tendencia de 1 hora va igual` : `La tendencia de 1 hora va al revés; tiene que voltear`],
    [L.separada, L.separada ? `El precio lleva tres velas separado de la EMA 20` : `Faltan tres velas de 1 hora seguidas sin tocar la EMA 20`],
    [L.toca && L.separada, L.toca && L.separada ? `Ya regresó a la EMA 20; falta que la vela cierre` : `Falta que el precio regrese a la EMA 20, en ${px(L.eR)}${dist > 0.05 ? ` (está a ${por(dist)})` : ''}`],
    [L.dOI > 0, L.dOI == null ? `Sin dato del interés abierto` : L.dOI > 0 ? `El interés abierto sube: ${conSigno(100 * L.dOI)} en 4 horas` : `El interés abierto baja: ${conSigno(100 * L.dOI)} en 4 horas; tiene que subir`]
  ];
  const listas = pasos.filter(p => p[0]).length, u = L.cerradas[0], reciente = u && ahora - u.t1 < 48 * HORA;
  return `<div class="verd wt"><div class="vv-cab"><span>Señal de 1 hora</span><span class="pill">a prueba, sin dinero</span></div>
    <div class="t">Sin operación</div><div class="s">Se cumple${listas > 1 ? 'n' : ''} ${listas} de 5 condiciones. Se revisa al cerrar cada hora; la siguiente, ${cuando(L.cierre, ahora)}.</div>
    <div class="vv-pasos">${pasos.map(([ok, t]) => `<div class="${ok ? 'si' : ''}"><i>${ok ? '✓' : '○'}</i>${t}</div>`).join('')}</div>
    <details class="mini"><summary>Si entrara en la EMA 20</summary>
      ${cuatro([['Entrada', px(n.ent), lado(s)], ['Stop', px(n.stop), 'a ' + por(Math.abs(n.stop / n.ent - 1) * 100)], ['Primera salida', px(n.s1), 'cierras la mitad'], ['Salida final', px(n.s2), 'el resto']])}
      <div class="sub" style="margin-top:7px">${perdida(n.ent, n.stop)}</div>${historia(med, s)}</details>
    ${reciente ? `<div class="sub" style="margin-top:8px">La última, ${lado(u.lado)} en ${px(u.ent)}, cerró ${cuando(u.t1, ahora)}: ${FINES[u.fin]}, <b class="${color(u.r)}">${dinero(100 * u.r)}</b> por cada $100 arriesgados.</div>` : ''}</div>`;
}

// Verde: en 3 años dejó dinero aun en el peor caso razonable. Rojo: perdió aun en el mejor. Gris: puede ser suerte.
const punto = e => !e ? '' : e[0] > 0 ? 'si' : e[1] < 0 ? 'no' : '';
const celda = (c, sin) => !c || !c.n ? `<td colspan="2" class="nd">${sin}</td>` : `<td>${Math.round(100 * c.g / c.n)} %<small>${c.n}</small></td><td class="${Math.abs(Math.round(c.r)) < 3 ? 'nd' : color(c.r)}">${dinero(c.r)}</td>`;

export function tarjetaMarcador(M, ahora = Date.now()) {
  if (!M) return '';
  const nom = Object.fromEntries(M.avisos.map(a => [a.id, a.nombre])), empezo = M.avisos.some(a => a.prueba.n || a.prueba.abiertas);
  const cab = t => `<table class="vv-tabla"><thead><tr><th></th><th colspan="2">En 3 años</th><th colspan="2">A prueba</th></tr><tr class="s"><th>${t}</th><th>gana</th><th>deja</th><th>gana</th><th>deja</th></tr></thead><tbody>`;
  const filas = M.avisos.map(a => `<tr><td><i class="${punto(a.medido.entre)}"></i>${a.nombre}</td>${celda(a.medido, '—')}${celda(a.prueba, a.prueba.abiertas ? 'abierta' : '—')}</tr>`).join('');
  const lados = M.avisos.map(a => ['compra', 'venta'].map(k => `<tr><td>${a.nombre}, ${k}s</td>${celda(a.medido[k], '—')}${celda(a.prueba[k], '—')}</tr>`).join('')).join('');
  const ult = M.cerradas.filter(o => o.id !== 'retro46').slice(0, 12).map(o => `<div class="vv-op"><div><b>${nom[o.id]}</b><span>${o.lado === 'LONG' ? 'Compra' : 'Venta'} en ${px(o.ent)}, ${cuando(Date.parse(o.t0), ahora)}; ${FINES[o.fin]}</span></div><b class="${color(o.r)}">${dinero(o.r)}</b></div>`).join('');
  return `<div class="card"><h2>Marcador de tus avisos</h2>
    ${cab('Aviso')}${filas}</tbody></table>
    <div class="sub" style="margin-top:8px"><b>Gana</b>: cuántas de cada 100, y el número de casos. <b>Deja</b>: lo que queda por cada $100 arriesgados, ya con comisiones. Punto verde: dejó dinero incluso en el peor caso razonable; gris: puede ser suerte.</div>
    <details class="mini"><summary>Compras y ventas por separado</summary>${cab('Aviso')}${lados}</tbody></table></details>
    ${ult ? `<details class="mini"><summary>Últimas cerradas</summary>${ult}</details>` : ''}
    <details class="mini"><summary>Cómo se cuenta</summary><div class="sub">Solo cuentan los que van a favor de la tendencia de 4 horas, que son los que suenan en Telegram. La señal y los cruces usan las mismas salidas: stop a 3 veces lo que WLD se mueve en una hora, la mitad a 1.5, el resto a 6 y cierre a las 72 horas. “La misma, sin primera salida” deja correr todo hasta 6. El Lorentzian usa sus propias salidas. Si una vela toca el stop y una salida, cuenta el stop. WLD-OS no aparece porque su indicador solo corre en TradingView; ahí marca 28 de 100 desde abril.</div></details>
    <div class="sub" style="margin-top:8px">La prueba cuenta desde el 22 de diciembre a las 18:00${empezo ? `, con datos hasta ${cuando(Date.parse(M.hasta), ahora)}` : '; todavía no cierra ninguna'}. Se llena solo cada mañana.</div></div>`;
}

// ---------- en el navegador ----------
let velas = [], oi = new Map(), oiHora = 0, MARC = null, corre = false, pintado = '';
async function pide(ruta, q) {
  const r = await fetch(API + ruta + '?' + new URLSearchParams(q), { cache: 'no-store' }); if (!r.ok) throw new Error('Binance ' + r.status); return r.json();
}
async function marcador() {
  for (const u of [REMOTO + '?v=' + Math.floor(Date.now() / 3e5), LOCAL]) try { const r = await fetch(u, { cache: 'no-store' }); if (r.ok) return await r.json(); } catch (e) { /* prueba la siguiente */ }
  return null;
}
function pinta(id, html) { const e = document.getElementById(id); if (!e) return; const ab = [...e.querySelectorAll('details')].map(d => d.open); e.innerHTML = html; e.querySelectorAll('details').forEach((d, k) => { d.open = !!ab[k]; }); }

async function refresca() {
  if (corre) return; corre = true;
  try {
    const conv = k => k.map(x => ({ t: x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4] })), viejo = velas.length && Date.now() - velas.at(-1).t < 20 * HORA;
    const n = conv(await pide('/fapi/v1/klines', { symbol: SIM, interval: '1h', limit: viejo ? 25 : 1500 }));
    velas = viejo ? velas.filter(x => x.t < n[0].t).concat(n).slice(-1500) : n;
    const h = Math.floor(Date.now() / HORA) * HORA;
    if (oiHora !== h) {                                                 // el dato de la hora tarda unos minutos en salir
      for (const x of await pide('/futures/data/openInterestHist', { symbol: SIM, period: '1h', limit: oi.size ? 12 : 500 })) oi.set(+x.timestamp, +x.sumOpenInterest);
      if (oi.has(h)) oiHora = h;
    }
    const vivo = await pide('/fapi/v1/openInterest', { symbol: SIM }).then(x => +x.openInterest, () => null);
    const L = lee(velas, oi, Date.now(), vivo), med = MARC && MARC.avisos.find(a => a.id === 'retro').medido;
    pintado = tarjetaViva(L, Date.now(), med); pinta('vivo', pintado);
  } catch (e) {
    if (!pintado) pinta('vivo', `<div class="card"><h2>Señal de 1 hora</h2><div class="sub">No pude leer Binance; lo intento otra vez en un minuto.</div></div>`);
    console.error('señal en vivo', e);
  } finally { corre = false; }
}
async function refrescaMarcador() { const m = await marcador(); if (m) { MARC = m; pinta('marcador', tarjetaMarcador(m)); } }

if (typeof document !== 'undefined' && document.getElementById('vivo')) {
  refrescaMarcador().then(refresca);
  setInterval(() => { if (!document.hidden) refresca(); }, 60e3);
  setInterval(() => { if (!document.hidden) refrescaMarcador(); }, 1800e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { refresca(); refrescaMarcador(); } });
}
