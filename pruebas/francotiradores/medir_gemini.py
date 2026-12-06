"""Mide en la historia de WLD el francotirador de agotamiento en estructura que propuso Gemini.

Zonas:
  retroceso : 38.2 a 61.8 % del impulso de 1 h que manda (zigzag 3 ATR, sin ver el futuro);
              se opera a favor del impulso.
  alcance   : nivel típico (mediana de los 90 días, misma franja) del bloque de 6 horas,
              cuando el bloque ya consumió al menos 80 % de esa mediana; se opera en contra
              del estiramiento.
Gatillo: vela de 5 m que toca la zona y cierra de vuelta con mecha de rechazo de al menos 40 %
de su rango, sin que el rango pase de 2 ATR(14) de 5 m.
Stop: extremo de la mecha + 0.5 ATR(14) de 15 m; mínimo 1.5 %, máximo 3.5 % (si pasa, no se opera).
TP1 50 %: lo más cercano entre 0.8 R y la mitad del alcance típico que queda; luego stop a entrada + 0.20 %.
TP2 30 %: extremo del impulso (retroceso) o apertura del bloque (alcance).
TP3 20 %: extensión 1.272 del impulso (retroceso) o nivel típico del lado contrario (alcance).
Costo 0.20 % ida y vuelta. Vence en 12 horas. También se mide con stop a la entrada exacta.
"""
import sys
import json
import datetime as dt
import numpy as np

COSTO = 0.002
ESC = [0.50, 0.30, 0.20]
d = np.array(json.load(open(sys.argv[1] if len(sys.argv) > 1 else 'WLDUSDT-5m.json')), dtype=float)
t, o, h, l, c = d[:, 0], d[:, 1], d[:, 2], d[:, 3], d[:, 4]
n = len(t)


def atr_serie(H, L, C, k=14):
    tr = np.concatenate([[H[0] - L[0]], np.maximum(H[1:] - L[1:], np.maximum(abs(H[1:] - C[:-1]), abs(L[1:] - C[:-1])))])
    a = np.zeros(len(tr)); a[0] = tr[0]
    for i in range(1, len(tr)):
        a[i] = (a[i - 1] * (k - 1) + tr[i]) / k
    return a


atr5 = atr_serie(h, l, c)
# ATR de 15 m, asignado a cada vela de 5 m con la última de 15 m cerrada
g15 = (t // 900_000).astype(np.int64)
u15, i15 = np.unique(g15, return_index=True)
f15 = np.append(i15[1:], n)
H15 = np.array([h[a:b].max() for a, b in zip(i15, f15)]); L15 = np.array([l[a:b].min() for a, b in zip(i15, f15)])
C15 = np.array([c[b - 1] for b in f15])
atr15 = atr_serie(H15, L15, C15)
pos15 = np.searchsorted(u15, g15) - 1
atr15_5 = np.where(pos15 >= 0, atr15[np.maximum(pos15, 0)], atr5 * 1.7)

# Zigzag causal de 1 h
g = (t // 3_600_000).astype(np.int64)
ids, ini = np.unique(g, return_index=True)
fin = np.append(ini[1:], n)
H1 = np.array([[o[a], h[a:b].max(), l[a:b].min(), c[b - 1]] for a, b in zip(ini, fin)])
atr1 = atr_serie(H1[:, 1], H1[:, 2], H1[:, 3]); atr1[:14] = np.nan
imp = []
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
        if hi > ext: ext = hi
        elif ext - lo >= u: dirz, piv, ext = -1, ext, lo
    else:
        if lo < ext: ext = lo
        elif hi - ext >= u: dirz, piv, ext = 1, ext, hi
    imp.append((dirz, piv, ext))
hora_de = np.searchsorted(ids, g)

# Alcance de los bloques de 6 h (UTC 0, 6, 12, 18 = Guadalajara 18, 0, 6, 12)
MSB = 6 * 3_600_000
gb = (t // MSB).astype(np.int64)
bid, bini = np.unique(gb, return_index=True)
bfin = np.append(bini[1:], n)
arr = np.array([h[a:b].max() / o[a] - 1 for a, b in zip(bini, bfin)])
aba = np.array([1 - l[a:b].min() / o[a] for a, b in zip(bini, bfin)])
tip_arr = np.full(len(bid), np.nan); tip_aba = np.full(len(bid), np.nan)
for k in range(len(bid)):
    prev = [j for j in range(max(0, k - 360), k) if (bid[j] - bid[k]) % 4 == 0]
    if len(prev) >= 40:
        tip_arr[k] = np.median(arr[prev]); tip_aba[k] = np.median(aba[prev])
bloque_de = np.searchsorted(bid, gb)


def seguir(lado, entrada, stop, tps, i0, vence=144, be_extra=0.002):
    riesgo = abs(entrada - stop)
    st, cobrado, pagado = stop, 0, 0.0
    toc = [False] * 3
    for i in range(i0, min(n, i0 + vence)):
        if (lado > 0 and l[i] <= st) or (lado < 0 and h[i] >= st):
            pagado += (1 - sum(ESC[:cobrado])) * lado * (st - entrada) / riesgo
            return pagado, toc
        for q in range(cobrado, 3):
            if (lado > 0 and h[i] >= tps[q]) or (lado < 0 and l[i] <= tps[q]):
                pagado += ESC[q] * lado * (tps[q] - entrada) / riesgo; toc[q] = True; cobrado = q + 1
                st = entrada * (1 + lado * be_extra)
            else:
                break
        if cobrado == 3:
            return pagado, toc
    j = min(n, i0 + vence) - 1
    pagado += (1 - sum(ESC[:cobrado])) * lado * (c[j] - entrada) / riesgo
    return pagado, toc


res = {'retroceso': [], 'alcance': []}
libre = {'retroceso': -1, 'alcance': -1}
for i in range(300, n - 1):
    rango = h[i] - l[i]
    if rango <= 0 or rango > 2 * atr5[i - 1]:
        continue
    mecha_baja = (min(o[i], c[i]) - l[i]) / rango
    mecha_alta = (h[i] - max(o[i], c[i])) / rango
    colchon = 0.5 * atr15_5[i]
    k = hora_de[i] - 1
    di, pv, ex = imp[k] if k >= 0 else (0, None, None)
    # --- Retroceso del impulso de 1 h ---
    if di != 0 and pv is not None and i > libre['retroceso']:
        tam = abs(ex - pv)
        z38, z62 = ex - di * 0.382 * tam, ex - di * 0.618 * tam
        lo_z, hi_z = min(z38, z62), max(z38, z62)
        if di > 0:
            ok = l[i] <= hi_z and l[i] >= lo_z - 0.1 * tam and c[i] > l[i] and mecha_baja >= 0.4
            stop = l[i] - colchon
        else:
            ok = h[i] >= lo_z and h[i] <= hi_z + 0.1 * tam and mecha_alta >= 0.4
            stop = h[i] + colchon
        if ok:
            ent = c[i]
            rp = abs(ent - stop) / ent
            if rp < 0.015:
                stop = ent * (1 - di * 0.015); rp = 0.015
            if rp <= 0.035:
                R = abs(ent - stop)
                b = bloque_de[i]
                tipico = (tip_arr[b] if di > 0 else tip_aba[b]) * o[bini[b]] if not np.isnan(tip_arr[b]) else None
                tp1 = ent + di * 0.8 * R
                if tipico:
                    nivel = o[bini[b]] + di * tipico
                    resta = di * (nivel - ent)
                    if resta > 0:
                        tp1 = ent + di * min(0.8 * R, 0.5 * resta)
                tp2 = ex
                tp3 = pv + di * 1.272 * tam
                tps = [tp1, tp2, tp3]
                if all(di * (tps[q + 1] - tps[q]) > 0 for q in range(2)) and di * (tp1 - ent) > 0:
                    r1, toc = seguir(di, ent, stop, tps, i + 1)
                    r0, _ = seguir(di, ent, stop, tps, i + 1, be_extra=0.0)
                    base = R / (R + abs(tp1 - ent))
                    res['retroceso'].append((t[i], di, r1 - COSTO * ent / R, r1, toc, base, r0 - COSTO * ent / R, rp))
                    libre['retroceso'] = i + 12
    # --- Extremo del alcance típico del bloque de 6 h ---
    b = bloque_de[i]
    if i > libre['alcance'] and not np.isnan(tip_arr[b]):
        a0 = bini[b]
        op = o[a0]
        if i - a0 < 3:
            continue
        hi_b, lo_b = h[a0:i + 1].max(), l[a0:i + 1].min()
        n_arr, n_aba = op * (1 + tip_arr[b]), op * (1 - tip_aba[b])
        for lado_ext in (1, -1):
            if lado_ext > 0:
                consumido = (hi_b / op - 1) / tip_arr[b]
                ok = consumido >= 0.8 and h[i] >= n_arr * 0.999 and mecha_alta >= 0.4
                stop = h[i] + colchon
            else:
                consumido = (1 - lo_b / op) / tip_aba[b]
                ok = consumido >= 0.8 and l[i] <= n_aba * 1.001 and mecha_baja >= 0.4
                stop = l[i] - colchon
            if not ok:
                continue
            lado = -lado_ext
            ent = c[i]
            rp = abs(ent - stop) / ent
            if rp < 0.015:
                stop = ent * (1 - lado * 0.015); rp = 0.015
            if rp > 0.035:
                continue
            R = abs(ent - stop)
            tp1 = ent + lado * min(0.8 * R, 0.5 * abs(ent - op))
            tp2 = op
            tp3 = n_aba if lado < 0 else n_arr
            tps = [tp1, tp2, tp3]
            if not (all(lado * (tps[q + 1] - tps[q]) > 0 for q in range(2)) and lado * (tp1 - ent) > 0):
                continue
            r1, toc = seguir(lado, ent, stop, tps, i + 1)
            r0, _ = seguir(lado, ent, stop, tps, i + 1, be_extra=0.0)
            base = R / (R + abs(tp1 - ent))
            res['alcance'].append((t[i], lado, r1 - COSTO * ent / R, r1, toc, base, r0 - COSTO * ent / R, rp))
            libre['alcance'] = i + 12
            break

corte25 = dt.datetime(2025, 1, 1).timestamp() * 1000
corte26 = dt.datetime(2026, 1, 1).timestamp() * 1000
for kx, r in res.items():
    for etiqueta, f in (('todo', lambda x: True), ('2023-2024', lambda x: x[0] < corte25), ('2025', lambda x: corte25 <= x[0] < corte26),
                        ('2026', lambda x: x[0] >= corte26), ('largos', lambda x: x[1] > 0), ('cortos', lambda x: x[1] < 0)):
        s = [x for x in r if f(x)]
        if not s:
            continue
        neto = np.array([x[2] for x in s]); bruto = np.array([x[3] for x in s]); neto0 = np.array([x[6] for x in s])
        tp = np.array([x[4] for x in s]).mean(0); base = np.mean([x[5] for x in s])
        gana = neto[neto > 0].sum(); pierde = -neto[neto < 0].sum()
        # intervalo por remuestreo
        rng = np.random.default_rng(1)
        bs = [rng.choice(neto, len(neto)).mean() for _ in range(2000)]
        print(f"{kx:9s} {etiqueta:9s} n={len(s):5d} neto={neto.mean():+.3f} R [{np.percentile(bs,2.5):+.3f}, {np.percentile(bs,97.5):+.3f}] "
              f"bruto={bruto.mean():+.3f}  stop a entrada exacta={neto0.mean():+.3f}  PF={gana/pierde if pierde else 0:.2f}  "
              f"TP1 {100*tp[0]:4.1f}% vs distancia {100*base:4.1f}%  TP2 {100*tp[1]:4.1f}%  TP3 {100*tp[2]:4.1f}%  riesgo {100*np.mean([x[7] for x in s]):.2f}%")
    print()
json.dump({k: [list(map(lambda z: z if not isinstance(z, (np.floating, np.integer)) else float(z), x[:4])) + [x[4]] for x in v] for k, v in res.items()},
          open('resultado_medir_gemini.json', 'w'))
