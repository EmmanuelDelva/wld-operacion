"""Mide en la historia de WLD las tres modalidades de francotirador que propuso ChatGPT.

Recuperación : una vela de 5 m barre el extremo de las 6 anteriores y cierra de vuelta dentro;
               entrada al cierre; stop detrás del barrido + 0.15 ATR(14) de 5 m.
Continuación : una vela de 5 m cierra más allá del extremo de las 6 anteriores; orden límite en
               el nivel roto durante las 6 velas siguientes (llena solo si lo atraviesa 0.03 %);
               stop detrás del extremo contrario de esas 6 velas + 0.15 ATR.
Anticipación : orden límite en el 50 % del impulso de 1 h que manda (zigzag 3 ATR, sin ver el
               futuro); stop detrás del 78.6 % + 0.15 ATR de 5 m; vigente 6 velas de 5 m tras tocar
               el 38.2 %.
Salida en todas: TP1 0.8 R (40 %), TP2 1.8 R (35 %), TP3 3 R (25 %), stop a la entrada tras TP1,
stop primero si una vela toca los dos, vence en 6 horas. Costo 0.20 % ida y vuelta.
Cada operación se separa en «a favor» o «en contra» del impulso de 1 h.
"""
import sys
import json
import numpy as np

COSTO = 0.002
ESC = [0.40, 0.35, 0.25]
TPR = [0.8, 1.8, 3.0]
d = np.array(json.load(open(sys.argv[1] if len(sys.argv) > 1 else 'WLDUSDT-5m.json')), dtype=float)
t, o, h, l, c = d[:, 0], d[:, 1], d[:, 2], d[:, 3], d[:, 4]
n = len(t)

# ATR(14) de 5 m
tr = np.maximum(h[1:] - l[1:], np.maximum(abs(h[1:] - c[:-1]), abs(l[1:] - c[:-1])))
tr = np.concatenate([[h[0] - l[0]], tr])
atr5 = np.zeros(n)
atr5[0] = tr[0]
for i in range(1, n):
    atr5[i] = (atr5[i - 1] * 13 + tr[i]) / 14

# Velas de 1 h y zigzag causal de 3 ATR(14) de 1 h
g = (t // 3_600_000).astype(np.int64)
ids, ini = np.unique(g, return_index=True)
fin = np.append(ini[1:], n)
H1 = np.array([[o[a], h[a:b].max(), l[a:b].min(), c[b - 1]] for a, b in zip(ini, fin)])
tr1 = np.maximum(H1[1:, 1] - H1[1:, 2], np.maximum(abs(H1[1:, 1] - H1[:-1, 3]), abs(H1[1:, 2] - H1[:-1, 3])))
atr1 = np.zeros(len(H1)); atr1[:15] = np.nan
atr1[14] = tr1[:14].mean()
for i in range(15, len(H1)):
    atr1[i] = (atr1[i - 1] * 13 + tr1[i - 1]) / 14
# estado del impulso al cierre de cada hora: dirección, origen, extremo
imp = []  # (dir, origen, extremo) válido para las velas de 5 m de la hora siguiente
dirz, piv, ext = 0, None, None
alto, bajo = H1[0, 1], H1[0, 2]
for i in range(len(H1)):
    hi, lo, a = H1[i, 1], H1[i, 2], atr1[i]
    u = np.inf if np.isnan(a) else 3 * a
    if dirz == 0:
        alto, bajo = max(alto, hi), min(bajo, lo)
        if alto - lo >= u and hi < alto:
            dirz, piv, ext = -1, alto, lo
        elif hi - bajo >= u and lo > bajo:
            dirz, piv, ext = 1, bajo, hi
    elif dirz > 0:
        if hi > ext:
            ext = hi
        elif ext - lo >= u:
            dirz, piv, ext = -1, ext, lo
    else:
        if lo < ext:
            ext = lo
        elif hi - ext >= u:
            dirz, piv, ext = 1, ext, hi
    imp.append((dirz, piv, ext))
hora_de = np.searchsorted(ids, g)  # índice de hora de cada vela de 5 m


def impulso_en(i):
    k = hora_de[i] - 1  # la última hora cerrada
    return imp[k] if k >= 0 else (0, None, None)


def seguir(lado, entrada, stop, i0, vence=72):
    riesgo = abs(entrada - stop)
    tps = [entrada + lado * riesgo * m for m in TPR]
    st, cobrado, pagado = stop, 0, 0.0
    toc = [False] * 3
    for i in range(i0, min(n, i0 + vence)):
        if (lado > 0 and l[i] <= st) or (lado < 0 and h[i] >= st):
            pagado += (1 - sum(ESC[:cobrado])) * lado * (st - entrada) / riesgo
            return pagado, toc
        for q in range(cobrado, 3):
            if (lado > 0 and h[i] >= tps[q]) or (lado < 0 and l[i] <= tps[q]):
                pagado += ESC[q] * TPR[q]; toc[q] = True; cobrado = q + 1; st = entrada
            else:
                break
        if cobrado == 3:
            return pagado, toc
    j = min(n, i0 + vence) - 1
    pagado += (1 - sum(ESC[:cobrado])) * lado * (c[j] - entrada) / riesgo
    return pagado, toc


res = {'recuperacion': [], 'continuacion': [], 'anticipacion': []}
ocupado = {'recuperacion': -1, 'continuacion': -1, 'anticipacion': -1}
pendiente = None  # continuación: (lado, nivel, stop, vence_i)
ant = None        # anticipación pendiente
ultimo_imp = None
for i in range(200, n - 1):
    a5 = atr5[i - 1]
    lo6, hi6 = l[i - 6:i].min(), h[i - 6:i].max()
    di, pv, ex = impulso_en(i)
    # --- Recuperación (se evalúa al cierre de la vela i) ---
    if i > ocupado['recuperacion']:
        for lado in (1, -1):
            if lado > 0 and l[i] < lo6 and c[i] > lo6:
                stop = l[i] - 0.15 * a5
            elif lado < 0 and h[i] > hi6 and c[i] < hi6:
                stop = h[i] + 0.15 * a5
            else:
                continue
            ent = c[i]
            if abs(ent - stop) < 0.0015 * ent:
                continue
            R, toc = seguir(lado, ent, stop, i + 1)
            res['recuperacion'].append((t[i], lado, R - COSTO * ent / abs(ent - stop), R, toc, lado == di))
            ocupado['recuperacion'] = i + 6
            break
    # --- Continuación: orden límite en el nivel roto ---
    if pendiente and i <= pendiente[3]:
        lado, nivel, stop, _ = pendiente
        if (lado > 0 and l[i] <= nivel * (1 - 0.0003)) or (lado < 0 and h[i] >= nivel * (1 + 0.0003)):
            if (lado > 0 and l[i] <= stop) or (lado < 0 and h[i] >= stop):
                R, toc = -1.0, [False] * 3  # la misma vela llena y saca
            else:
                R, toc = seguir(lado, nivel, stop, i + 1)
            res['continuacion'].append((t[i], lado, R - COSTO * nivel / abs(nivel - stop), R, toc, lado == di))
            ocupado['continuacion'] = i + 6
            pendiente = None
    elif pendiente:
        pendiente = None
    if pendiente is None and i > ocupado['continuacion']:
        if c[i] > hi6:
            stop = l[i - 6:i + 1].min() - 0.15 * a5
            if hi6 - stop >= 0.0015 * hi6:
                pendiente = (1, hi6, stop, i + 6)
        elif c[i] < lo6:
            stop = h[i - 6:i + 1].max() + 0.15 * a5
            if stop - lo6 >= 0.0015 * lo6:
                pendiente = (-1, lo6, stop, i + 6)
    # --- Anticipación: límite en el 50 % del impulso de 1 h ---
    if di != 0 and pv is not None and i > ocupado['anticipacion']:
        clave = (di, pv)
        tam = abs(ex - pv)
        n50 = ex - di * 0.5 * tam
        n38 = ex - di * 0.382 * tam
        n786 = ex - di * 0.786 * tam
        if ant is None or ant['clave'] != clave or ant['ext'] != ex:
            ant = {'clave': clave, 'ext': ex, 'armada': None}
        toca38 = (di > 0 and l[i] <= n38) or (di < 0 and h[i] >= n38)
        if ant['armada'] is None and toca38:
            ant['armada'] = i
        if ant['armada'] is not None and i - ant['armada'] <= 6:
            if (di > 0 and l[i] <= n50 * (1 - 0.0003)) or (di < 0 and h[i] >= n50 * (1 + 0.0003)):
                stop = n786 - di * 0.15 * a5
                if (di > 0 and l[i] <= stop) or (di < 0 and h[i] >= stop):
                    R, toc = -1.0, [False] * 3
                else:
                    R, toc = seguir(di, n50, stop, i + 1)
                res['anticipacion'].append((t[i], di, R - COSTO * n50 / abs(n50 - stop), R, toc, True))
                ocupado['anticipacion'] = i + 12
                ant['armada'] = -10**9  # un disparo por impulso y extremo

import datetime as dt
corte = dt.datetime(2026, 1, 1).timestamp() * 1000
base1 = 1 / (1 + TPR[0])
print(f"TP1 a 0.8 R: por pura distancia llega {100*base1:.1f} % de las veces\n")
for k, r in res.items():
    for etiqueta, filtro in (('todo', lambda x: True), ('a favor del impulso', lambda x: x[5]), ('en contra', lambda x: not x[5]),
                             ('hasta 2025', lambda x: x[0] < corte), ('2026', lambda x: x[0] >= corte)):
        s = [x for x in r if filtro(x)]
        if not s:
            continue
        neto = np.array([x[2] for x in s]); bruto = np.array([x[3] for x in s])
        tp = np.array([x[4] for x in s]).mean(0)
        gana = neto[neto > 0].sum(); pierde = -neto[neto < 0].sum()
        print(f"{k:13s} {etiqueta:20s} n={len(s):6d} neto={neto.mean():+.3f} R bruto={bruto.mean():+.3f} R  "
              f"PF={gana/pierde if pierde else 0:.2f}  TP1 {100*tp[0]:4.1f}%  TP2 {100*tp[1]:4.1f}%  TP3 {100*tp[2]:4.1f}%")
    print()
json.dump({k: [[x[0], x[1], x[2], x[3], x[4], x[5]] for x in v] for k, v in res.items()}, open('resultado_medir_modalidades.json', 'w'))
