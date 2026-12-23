#!/usr/bin/env python3
"""Marcador de los avisos de WLD: vuelve a sacar cada aviso con las velas públicas de Binance y anota cómo salió.

Corre solo, dos veces al día, en .github/workflows/marcador.yml. No usa llaves, no manda órdenes y no cuesta nada.

  python3 marcador/calcula.py                 rehace marcador.json con lo ocurrido desde que empezó la prueba
  python3 marcador/calcula.py --medido        rehace medido.json con toda la historia (tarda varios minutos)

Avisos, los mismos que suenan en Telegram, siempre a favor de la tendencia de 4 horas (EMA 20 contra EMA 50, velas cerradas):
  retro    señal de 1 hora: retroceso a la EMA 20 con el interés abierto mayor que 4 horas antes
  cruce    la EMA 20 cruza la EMA 50, en 1 hora y en 15 minutos
  lorentz  Alertas E/S (Lorentzian a favor de EMA 20/50), en 1 hora y en 15 minutos, con sus propias salidas
Salidas de la señal y de los cruces: stop a 3 veces lo que WLD se mueve en una hora (ATR de 14), mitad a 1.5 con el stop a la
entrada, resto a 6 y cierre a las 72 horas. Si una vela toca el stop y una salida, cuenta el stop. Costo: 0.14 % ida y vuelta.
"""
import argparse, concurrent.futures as cf, datetime as dt, io, json, pathlib, sys, urllib.error, urllib.request, zipfile
import numpy as np, pandas as pd
from numba import njit
from lorentzian import LCSettings, lorentzian_signals

AQUI = pathlib.Path(__file__).resolve().parent
BASE = 'https://data.binance.vision/data/futures/um/'
SIM = 'WLDUSDT'
ALTA = dt.date(2023, 7, 24)                                   # primer día de WLD en futuros
DESDE = pd.Timestamp('2026-12-23T00:00Z')                     # la prueba cuenta desde aquí
COSTO = 0.0014
H = pd.Timedelta('1h'); Q = pd.Timedelta('15min')
LC = dict(max_bars_back=5000, features=(('RSI', 9, 1), ('WT', 10, 11), ('CCI', 20, 1), ('ADX', 20, 2), ('RSI', 9, 1)))
NOMBRES = [('retro', 'Señal de 1 hora'), ('retro46', 'La misma, sin primera salida'), ('cruce60', 'Cruce de EMA, 1 hora'),
           ('cruce15', 'Cruce de EMA, 15 minutos'), ('lorentz60', 'Lorentzian, 1 hora'), ('lorentz15', 'Lorentzian, 15 minutos')]


# ---------- datos ----------
def baja(ruta):
    for intento in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(BASE + ruta, headers={'User-Agent': 'marcador-wld'}), timeout=60) as r:
                z = zipfile.ZipFile(io.BytesIO(r.read()))
                return z.read(z.namelist()[0]).decode()
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
            if intento == 3: raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if intento == 3: raise


def dias(a, b):
    return [a + dt.timedelta(k) for k in range((b - a).days + 1)]


def velas(hasta):
    """Velas de 15 minutos de toda la historia: archivos por mes y, donde el mes no está, por día."""
    meses = sorted({(x.year, x.month) for x in dias(ALTA, hasta)})
    with cf.ThreadPoolExecutor(12) as ex:
        tm = dict(zip(meses, ex.map(lambda m: baja(f'monthly/klines/{SIM}/15m/{SIM}-15m-{m[0]}-{m[1]:02d}.zip'), meses)))
        falta = [x for x in dias(ALTA, hasta) if tm[(x.year, x.month)] is None]
        td = list(ex.map(lambda x: baja(f'daily/klines/{SIM}/15m/{SIM}-15m-{x}.zip'), falta))
    fr = []
    for t in [*tm.values(), *td]:
        if t is None: continue
        d = pd.read_csv(io.StringIO(t), header=None, low_memory=False, usecols=range(6), names=['t', 'open', 'high', 'low', 'close', 'volume'])
        fr.append(d[pd.to_numeric(d.t, errors='coerce').notna()])
    d = pd.concat(fr).astype(float); d['t'] = np.where(d.t > 1e14, d.t // 1000, d.t)
    d = d.drop_duplicates('t').sort_values('t'); d.index = pd.to_datetime(d.t, unit='ms', utc=True)
    hueco = (d.index.to_series().diff().dropna() != Q).sum()
    if hueco: print('aviso: huecos en las velas:', hueco, file=sys.stderr)
    return d.drop(columns='t')


def interes(desde, hasta):
    with cf.ThreadPoolExecutor(16) as ex:
        t = [x for x in ex.map(lambda x: baja(f'daily/metrics/{SIM}/{SIM}-metrics-{x}.zip'), dias(desde, hasta)) if x]
    if not t: return pd.Series(dtype=float, index=pd.DatetimeIndex([], tz='UTC'))
    m = pd.concat(pd.read_csv(io.StringIO(x)) for x in t)
    s = pd.Series(m.sum_open_interest.astype(float).to_numpy(), index=pd.to_datetime(m.create_time, utc=True)).sort_index()
    return s[~s.index.duplicated()].replace(0, np.nan)


# ---------- indicadores ----------
def ema(x, n): return x.ewm(span=n, adjust=False).mean()


def atr(d, n=14):
    pc = d.close.shift(1)
    return pd.concat([d.high - d.low, (d.high - pc).abs(), (d.low - pc).abs()], axis=1).max(axis=1).ewm(alpha=1 / n, adjust=False, min_periods=n).mean()


def en_horas(d, regla):
    g = d.resample(regla).agg({'open': 'first', 'high': 'max', 'low': 'min', 'close': 'last', 'volume': 'sum', 'n': 'size'}) if 'n' in d else \
        d.assign(n=1).resample(regla).agg({'open': 'first', 'high': 'max', 'low': 'min', 'close': 'last', 'volume': 'sum', 'n': 'sum'})
    return g


# ---------- salidas ----------
@njit(cache=True)
def en_dos(h, l, c, i, s, a, ks, k1, k2, fr, maxb):
    """Devuelve resultado en veces lo arriesgado (sin costo), cómo terminó y en qué vela. 0 = sigue abierta."""
    e = c[i]; r = ks * a; st = e - s * r; t1 = e + s * k1 * a; t2 = e + s * k2 * a; g = 0.0; q = 1.0; f = 0
    for j in range(i + 1, len(c)):
        if (l[j] <= st) if s == 1 else (h[j] >= st): return g + q * s * (st - e) / r, 2 if f else 1, j
        if f == 0 and fr > 0 and ((h[j] >= t1) if s == 1 else (l[j] <= t1)): g += fr * k1 / ks; q -= fr; f = 1; st = e
        if (f == 1 or fr == 0) and ((h[j] >= t2) if s == 1 else (l[j] <= t2)): return g + q * k2 / ks, 3, j
        if j - i >= maxb: return g + q * s * (c[j] - e) / r, 4, j
    return g + q * s * (c[-1] - e) / r, 0, len(c) - 1


@njit(cache=True)
def propias(h, l, c, a, sig, x, ks, kt):
    """Salidas de Alertas E/S: salida a 1.25, stop a 3, o señal o cruce en contra. Una operación a la vez."""
    out = []; lado = 0; e = st = tp = 0.0; i0 = 0
    for i in range(len(c)):
        sal = 0; px = 0.0
        if lado != 0 and i > i0:
            if (l[i] <= st) if lado == 1 else (h[i] >= st): sal = 1; px = st
            elif (h[i] >= tp) if lado == 1 else (l[i] <= tp): sal = 3; px = tp
            elif sig[i] == -lado or x[i] == -lado: sal = 5; px = c[i]
            if sal: out.append((i0, lado, lado * (px - e) / abs(e - st), sal, i)); lado = 0
        if lado == 0 and sal != 5 and sig[i] != 0 and x[i] == sig[i] and not np.isnan(a[i]):
            lado = sig[i]; e = c[i]; st = e - lado * ks * a[i]; tp = e + lado * kt * a[i]; i0 = i
    if lado != 0: out.append((i0, lado, lado * (c[-1] - e) / abs(e - st), 0, len(c) - 1))
    return out


FIN = {0: 'abierta', 1: 'stop', 2: 'entrada', 3: 'final', 4: 'tiempo', 5: 'contraria'}


def operaciones(d15, oi, desde):
    """Todas las operaciones de cada aviso con entrada desde `desde`."""
    d1 = en_horas(d15, '1h'); d1 = d1[d1.n == 4]                                  # solo horas completas
    fin1 = d1.index + H; fin15 = d15.index + Q
    h4 = en_horas(d15, '4h'); h4 = h4[h4.n == 16]
    t4 = np.sign(ema(h4.close, 20) - ema(h4.close, 50)); t4.index = t4.index + 4 * H
    lado4 = lambda cierre: t4.reindex(cierre, method='ffill').fillna(0).to_numpy()
    e20, e50, a1 = ema(d1.close, 20), ema(d1.close, 50), atr(d1).to_numpy()
    x1 = np.sign(e20 - e50).to_numpy(); q1 = lado4(fin1)
    c15 = d15.close; x15 = np.sign(ema(c15, 20) - ema(c15, 50)).to_numpy(); q15 = lado4(fin15)
    a15 = pd.Series(a1, index=fin1).reindex(fin15, method='ffill').to_numpy()       # lo que WLD se mueve en una hora, visto desde 15 min
    h, l, c = (d15[k].to_numpy() for k in ('high', 'low', 'close'))
    pos = d15.index.get_indexer(d1.index + 3 * Q)                                  # última vela de 15 min de cada hora

    arriba = (d1.low > e20).rolling(3).sum().shift(1) == 3; abajo = (d1.high < e20).rolling(3).sum().shift(1) == 3
    r = np.where((x1 == 1) & arriba & (d1.low <= e20) & (d1.close > e50), 1, np.where((x1 == -1) & abajo & (d1.high >= e20) & (d1.close < e50), -1, 0))
    tol = pd.Timedelta('30min')
    if len(oi):
        o = lambda z: oi.reindex(z, method='ffill', tolerance=tol).to_numpy()
        sube = o(fin1) / o(fin1 - 4 * H) - 1 > 0
    else: sube = np.zeros(len(d1), bool)
    s = {'retro': (np.where((r == q1) & sube, r, 0), 60), 'retro46': (np.where((r == q1) & sube, r, 0), 60)}
    for tf, x, q in ((60, x1, q1), (15, x15, q15)):
        ant = np.r_[0, x[:-1]]; s[f'cruce{tf}'] = (np.where((x != ant) & (ant != 0) & (x == q), x, 0), tf)

    ops = []
    def anota(tipo, k15, lado, res, como, j, a, ks):
        ent = c[k15]; ops.append(dict(id=tipo, lado='LONG' if lado > 0 else 'SHORT', t0=fin15[k15], ent=float(ent), mov=float(a),
            r=float(res - COSTO / (ks * a / ent)), fin=FIN[como], t1=fin15[j]))
    for tipo, (z, tf) in s.items():
        cierre = fin1 if tf == 60 else fin15
        for i in np.nonzero(z)[0]:
            if i < 250 or cierre[i] < desde: continue
            k15 = pos[i] if tf == 60 else i; a = a1[i] if tf == 60 else a15[i]
            if k15 < 0 or np.isnan(a): continue
            corte = (3., 6., 6., 0., 288) if tipo == 'retro46' else (3., 1.5, 6., .5, 288)
            res, como, j = en_dos(h, l, c, k15, int(z[i]), a, *corte); anota(tipo, k15, z[i], res, como, j, a, 3.)

    for tf, d, a, x, q, cierre in ((60, d1, a1, x1, q1, fin1), (15, d15, atr(d15).to_numpy(), x15, q15, fin15)):
        prim = int(np.searchsorted(cierre, desde)) if desde > cierre[0] else 0
        f = lorentzian_signals(d, LCSettings(**LC, mode='live', desde=max(0, prim - 400))).stream.to_numpy()
        sig = np.where(np.abs(f) == 1, f, 0).astype(np.int64); sig[:max(2 * LC['max_bars_back'], prim - 300)] = 0
        dh, dl, dc = (d[k].to_numpy() for k in ('high', 'low', 'close'))
        for i0, lado, res, como, i in propias(dh, dl, dc, a, sig, x.astype(np.int64), 3., 1.25):
            if cierre[i0] < desde or q[i0] != lado: continue
            ent = dc[i0]; ops.append(dict(id=f'lorentz{tf}', lado='LONG' if lado > 0 else 'SHORT', t0=cierre[i0], ent=float(ent), mov=float(a[i0]),
                r=float(res - COSTO / (3 * a[i0] / ent)), fin=FIN[como], t1=cierre[i]))
    return ops


def intervalo(n, B=4000, bl=8):
    if len(n) < 30: return None
    g = np.random.default_rng(3); m = len(n); k = int(np.ceil(m / bl))
    x = [n[(g.integers(0, m - bl, k)[:, None] + np.arange(bl)).ravel()[:m]].mean() for _ in range(B)]
    return [round(100 * v) for v in np.percentile(x, [2.5, 97.5])]


def cuenta(o):
    z = np.array([x['r'] for x in o if x['fin'] != 'abierta'])
    return dict(n=len(z), g=int((z > 0).sum()), r=round(float(100 * z.mean()), 1) if len(z) else 0, abiertas=sum(x['fin'] == 'abierta' for x in o))


def resumen(ops, con_intervalo=False):
    out = {}
    for k, _ in NOMBRES:
        o = sorted((x for x in ops if x['id'] == k), key=lambda x: x['t0'])
        out[k] = cuenta(o) | dict(compra=cuenta([x for x in o if x['lado'] == 'LONG']), venta=cuenta([x for x in o if x['lado'] == 'SHORT']))
        if con_intervalo: out[k]['entre'] = intervalo(np.array([x['r'] for x in o if x['fin'] != 'abierta']))
    return out


def main():
    p = argparse.ArgumentParser(); p.add_argument('--medido', action='store_true'); a = p.parse_args()
    hoy = dt.datetime.now(dt.timezone.utc); ayer = hoy.date() - dt.timedelta(1)
    d15 = velas(ayer); fin = d15.index[-1] + Q
    iso = lambda t: pd.Timestamp(t).strftime('%Y-%m-%dT%H:%M:%SZ')
    if a.medido:
        ops = operaciones(d15, interes(ALTA, ayer), d15.index[0])
        ops = [x for x in ops if x['t0'] + 72 * H <= fin]                          # solo las que tuvieron sus 72 horas completas
        json.dump(dict(desde=iso(d15.index[0]), hasta=iso(fin), avisos=resumen(ops, True)), open(AQUI / 'medido.json', 'w'), ensure_ascii=False, indent=1)
        return print(open(AQUI / 'medido.json').read())
    ops = operaciones(d15, interes((DESDE - 2 * pd.Timedelta('1D')).date(), ayer), DESDE) if fin > DESDE else []
    med = json.load(open(AQUI / 'medido.json')); pr = resumen(ops)
    cer = sorted((x for x in ops if x['fin'] != 'abierta'), key=lambda x: x['t1'], reverse=True)[:40]; ab = [x for x in ops if x['fin'] == 'abierta']
    fila = lambda x: dict(id=x['id'], lado=x['lado'], t0=iso(x['t0']), ent=round(x['ent'], 4), mov=round(x['mov'], 6), r=round(100 * x['r']), fin=x['fin'], t1=iso(x['t1']))
    sal = dict(desde=iso(DESDE), hasta=iso(max(fin, DESDE)), actualizado=iso(hoy), medido=dict(desde=med['desde'], hasta=med['hasta']),
        avisos=[dict(id=k, nombre=n, medido=med['avisos'][k], prueba=pr[k]) for k, n in NOMBRES], cerradas=[fila(x) for x in cer], abiertas=[fila(x) for x in ab])
    ruta = AQUI / 'marcador.json'; sin = lambda x: {k: v for k, v in x.items() if k != 'actualizado'}
    if ruta.exists() and sin(json.load(open(ruta))) == sin(sal): return print('sin datos nuevos desde', sal['hasta'])
    json.dump(sal, open(ruta, 'w'), ensure_ascii=False, separators=(',', ':'))
    print('hasta', sal['hasta'], {k: (v['g'], v['n'], v['r'], v['abiertas']) for k, v in pr.items()})


if __name__ == '__main__':
    main()
