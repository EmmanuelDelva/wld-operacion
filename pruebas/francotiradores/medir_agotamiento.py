"""Mide un francotirador de agotamiento del alcance en WLD.

Idea: el tamaño del movimiento de un bloque de 6 horas (y del día) sí se predice.
Cuando el precio ya se alejó de la apertura del bloque más de lo que suele (percentil 80
de los 90 días anteriores, misma franja horaria), la pregunta es si regresa más de lo que
daría la pura distancia entre stop y objetivo.

Variantes:
  limite   : orden límite en el nivel amplio; stop en el percentil 95 (mínimo 0.35 %).
  rechazo  : después de tocar el amplio, una vela de 5 m cierra de vuelta dentro; entrada al
             cierre; stop sobre el extremo alcanzado + 0.15 %.
  ruptura  : control contrario; entra a favor cuando una vela de 5 m cierra más allá del amplio.
Objetivos (para desvanecer): TP1 = nivel típico (mediana), TP2 = apertura del bloque,
TP3 = nivel típico del lado contrario. Para ruptura: TP en 1, 2 y 3 veces el riesgo.
Gestión como la bitácora: stop primero si una vela toca los dos, stop a la entrada tras TP1,
salida 40/35/25, costo 0.20 % ida y vuelta. Vence al terminar el bloque siguiente.
"""
import json, sys
import numpy as np

COSTO = 0.002
ESC = [0.40, 0.35, 0.25]

d = np.array(json.load(open(sys.argv[1] if len(sys.argv) > 1 else 'WLDUSDT-5m.json')), dtype=float)
t, o, h, l, c = d[:, 0], d[:, 1], d[:, 2], d[:, 3], d[:, 4]
MS5 = 300_000


def correr(horas_bloque, variante, ventana=90):
    MSB = horas_bloque * 3_600_000
    nb = MSB // MS5
    bloque = (t // MSB).astype(np.int64)
    ids, ini = np.unique(bloque, return_index=True)
    fin = np.append(ini[1:], len(t))
    # excursiones de cada bloque completo
    arr, aba, apert = [], [], []
    for a, b in zip(ini, fin):
        op = o[a]
        apert.append(op)
        arr.append(h[a:b].max() / op - 1)
        aba.append(1 - l[a:b].min() / op)
    arr, aba = np.array(arr), np.array(aba)
    franjas = 24 // horas_bloque
    res = []
    for k in range(len(ids)):
        a, b = ini[k], fin[k]
        if b - a < nb * 0.9:
            continue
        # historia: mismos horarios de los 90 días anteriores
        prev = [j for j in range(max(0, k - ventana * franjas), k) if (ids[j] - ids[k]) % franjas == 0]
        if len(prev) < 40:
            continue
        ea, eb = arr[prev], aba[prev]
        op = o[a]
        niveles = {
            +1: dict(tip=op * (1 + np.median(ea)), amp=op * (1 + np.percentile(ea, 80)), p95=op * (1 + np.percentile(ea, 95))),
            -1: dict(tip=op * (1 - np.median(eb)), amp=op * (1 - np.percentile(eb, 80)), p95=op * (1 - np.percentile(eb, 95))),
        }
        vence = min(len(t), b + nb)  # termina con el bloque siguiente
        for lado_ext in (+1, -1):  # lado hacia donde se estiró el precio
            nv = niveles[lado_ext]
            amp, tip, p95 = nv['amp'], nv['tip'], nv['p95']
            tip_op = niveles[-lado_ext]['tip']
            toco = None
            for i in range(a, b):
                if (lado_ext > 0 and h[i] >= amp) or (lado_ext < 0 and l[i] <= amp):
                    toco = i
                    break
            if toco is None:
                continue
            if variante == 'limite':
                ent_i = toco
                entrada = amp
                stop = p95 if abs(p95 / amp - 1) >= 0.0035 else amp * (1 + lado_ext * 0.0035)
                lado = -lado_ext
                tps = [tip, op, tip_op]
                empieza = toco  # la vela que toca puede ya tocar el stop
            elif variante == 'rechazo':
                ent_i = None
                ext = h[toco] if lado_ext > 0 else l[toco]
                for i in range(toco, b):
                    ext = max(ext, h[i]) if lado_ext > 0 else min(ext, l[i])
                    if (lado_ext > 0 and c[i] < amp) or (lado_ext < 0 and c[i] > amp):
                        ent_i = i
                        break
                if ent_i is None:
                    continue
                entrada = c[ent_i]
                stop = ext * (1 + lado_ext * 0.0015)
                lado = -lado_ext
                tps = [tip, op, tip_op]
                empieza = ent_i + 1
            else:  # ruptura a favor
                ent_i = None
                for i in range(toco, b):
                    if (lado_ext > 0 and c[i] > amp) or (lado_ext < 0 and c[i] < amp):
                        ent_i = i
                        break
                if ent_i is None:
                    continue
                entrada = c[ent_i]
                lado = lado_ext
                riesgo = max(abs(entrada - tip), entrada * 0.0035)
                stop = entrada - lado * riesgo
                tps = [entrada + lado * riesgo * m for m in (1, 2, 3)]
                empieza = ent_i + 1
            riesgo = abs(entrada - stop)
            # los objetivos deben quedar del lado correcto
            if any(lado * (x - entrada) <= 0 for x in tps):
                continue
            costoR = COSTO * entrada / riesgo
            base1 = riesgo / (riesgo + abs(tps[0] - entrada))
            # seguimiento
            st = stop
            pagado, cobrado, toc = 0.0, 0, [False, False, False]
            fin_r = None
            for i in range(empieza, vence):
                hi, lo = h[i], l[i]
                golpe_stop = (lado > 0 and lo <= st) or (lado < 0 and hi >= st)
                if golpe_stop:
                    resto = 1 - sum(ESC[:cobrado])
                    pagado += resto * lado * (st - entrada) / riesgo
                    fin_r = 'stop' if cobrado == 0 else 'stop tras TP'
                    break
                for q in range(cobrado, 3):
                    if (lado > 0 and hi >= tps[q]) or (lado < 0 and lo <= tps[q]):
                        pagado += ESC[q] * lado * (tps[q] - entrada) / riesgo
                        toc[q] = True
                        cobrado = q + 1
                        st = entrada
                    else:
                        break
                if cobrado == 3:
                    fin_r = 'TP3'
                    break
            if fin_r is None:
                resto = 1 - sum(ESC[:cobrado])
                pagado += resto * lado * (c[vence - 1] - entrada) / riesgo
                fin_r = 'tiempo'
            res.append(dict(t=t[ent_i], lado=lado, R=pagado - costoR, tp1=toc[0], tp2=toc[1], tp3=toc[2],
                            base1=base1, riesgoPct=100 * riesgo / entrada, costoR=costoR))
    return res


def resumen(res, nombre):
    if not res:
        print(nombre, 'sin casos')
        return
    import datetime as dt
    corte = dt.datetime(2026, 1, 1).timestamp() * 1000
    for etiqueta, sub in (('todo', res), ('hasta 2025', [r for r in res if r['t'] < corte]), ('2026', [r for r in res if r['t'] >= corte])):
        if not sub:
            continue
        R = np.array([r['R'] for r in sub])
        tp1 = np.mean([r['tp1'] for r in sub])
        base = np.mean([r['base1'] for r in sub])
        tp2 = np.mean([r['tp2'] for r in sub]); tp3 = np.mean([r['tp3'] for r in sub])
        cortos = np.mean([r['lado'] < 0 for r in sub])
        print(f"{nombre:28s} {etiqueta:11s} n={len(sub):5d}  neto={R.mean():+.3f} R  mediana={np.median(R):+.2f}  "
              f"TP1 {100*tp1:4.1f}% vs distancia {100*base:4.1f}%  TP2 {100*tp2:4.1f}%  TP3 {100*tp3:4.1f}%  "
              f"riesgo {np.mean([r['riesgoPct'] for r in sub]):.2f}%  costo {np.mean([r['costoR'] for r in sub]):.2f} R  cortos {100*cortos:.0f}%")


if __name__ == '__main__':
    salida = {}
    for horas in (6, 24):
        for var in ('limite', 'rechazo', 'ruptura'):
            r = correr(horas, var)
            resumen(r, f"{'bloque 6 h' if horas == 6 else 'día'} · {var}")
            salida[f'{horas}|{var}'] = r
    json.dump(salida, open('resultado_medir_agotamiento.json', 'w'))
