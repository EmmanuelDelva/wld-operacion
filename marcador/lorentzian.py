# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
#
# Port a Python de «Machine Learning: Lorentzian Classification» y de las bibliotecas MLExtensions y KernelFunctions,
# de jdehorty (https://www.tradingview.com/script/WhBzgfDu-Machine-Learning-Lorentzian-Classification/), publicadas en
# TradingView bajo la MPL 2.0. Cambios de esta copia: traducción de Pine a Python y el ajuste `desde`, que permite calcular
# solo las últimas velas.
"""
Faithful Python port of TradingView's "Machine Learning: Lorentzian Classification"
(jdehorty, script WhBzgfDu, shorttitle "Lorentzian Classification v2.0", current source =
Pine v6 build of 2026-06-29) together with the two libraries it imports:
jdehorty/MLExtensions/2 and jdehorty/KernelFunctions/2.

Every function below is annotated with the
Pine line(s) it reproduces.  Pine `na` is represented by NaN; every boolean comparison
involving NaN is False, exactly as in Pine.

IMPORTANT - "chart emulation"
-----------------------------
Several parts of the script depend on where the TradingView chart *starts* (bar_index 0)
and on how many bars it holds (last_bar_index):

  * the feature arrays are indexed from bar_index 0 (chart start), and the ANN loop
    indexes them with absolute chart indices;
  * MLExtensions.normalize() keeps a running min/max since chart start (CCI and WT);
  * maxBarsBackIndex = last_bar_index - maxBarsBack decides where predictions start and,
    in the v6 build, also where the ANN loop starts (startIndex);
  * Pine's `for a to b` counts DOWN when a > b, so for charts with more than
    2*maxBarsBack bars the v6 loop walks the candidates backwards.

Therefore `lorentzian_signals()` must be fed the *chart* (the N bars TradingView had
loaded) rather than an arbitrary long history.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Optional

import numpy as np
import pandas as pd
from numba import njit, prange

NaN = np.nan


# =====================================================================================
# Pine Script built-ins (ta.*) with Pine's na semantics
# =====================================================================================

@njit(cache=True)
def pine_sma(src, length):
    """ta.sma: na while any value of the window is na."""
    n = src.shape[0]
    out = np.full(n, np.nan)
    for i in range(length - 1, n):
        s = 0.0
        ok = True
        for j in range(i - length + 1, i + 1):
            v = src[j]
            if np.isnan(v):
                ok = False
                break
            s += v
        if ok:
            out[i] = s / length
    return out


@njit(cache=True)
def pine_ema(src, length):
    """ta.ema:  sum := na(sum[1]) ? src : alpha*src + (1-alpha)*nz(sum[1])"""
    alpha = 2.0 / (length + 1.0)
    n = src.shape[0]
    out = np.full(n, np.nan)
    prev = np.nan
    for i in range(n):
        v = src[i]
        if np.isnan(prev):
            out[i] = v
        else:
            out[i] = alpha * v + (1.0 - alpha) * prev
        prev = out[i]
    return out


@njit(cache=True)
def pine_rma(src, length):
    """ta.rma:  sum := na(sum[1]) ? ta.sma(src, length) : alpha*src + (1-alpha)*nz(sum[1])"""
    alpha = 1.0 / length
    n = src.shape[0]
    sma = pine_sma(src, length)
    out = np.full(n, np.nan)
    prev = np.nan
    for i in range(n):
        v = src[i]
        if np.isnan(prev):
            out[i] = sma[i]
        else:
            out[i] = alpha * v + (1.0 - alpha) * prev
        prev = out[i]
    return out


@njit(cache=True)
def pine_change(src):
    n = src.shape[0]
    out = np.full(n, np.nan)
    for i in range(1, n):
        out[i] = src[i] - src[i - 1]
    return out


@njit(cache=True)
def pine_rsi(src, length):
    """ta.rsi (reference implementation in the Pine manual):
       u = max(x - x[1], 0); d = max(x[1] - x, 0); rs = rma(u)/rma(d); 100 - 100/(1+rs)"""
    n = src.shape[0]
    u = np.full(n, np.nan)
    d = np.full(n, np.nan)
    for i in range(1, n):
        ch = src[i] - src[i - 1]
        u[i] = ch if ch > 0 else 0.0
        d[i] = -ch if ch < 0 else 0.0
    ru = pine_rma(u, length)
    rd = pine_rma(d, length)
    out = np.full(n, np.nan)
    for i in range(n):
        a = ru[i]
        b = rd[i]
        if np.isnan(a) or np.isnan(b):
            continue
        if b == 0.0:
            out[i] = 100.0 if a > 0 else np.nan
        else:
            out[i] = 100.0 - 100.0 / (1.0 + a / b)
    return out


@njit(cache=True)
def pine_dev(src, length):
    """ta.dev: mean absolute deviation from the SMA over the window."""
    n = src.shape[0]
    sma = pine_sma(src, length)
    out = np.full(n, np.nan)
    for i in range(length - 1, n):
        m = sma[i]
        if np.isnan(m):
            continue
        s = 0.0
        for j in range(i - length + 1, i + 1):
            s += abs(src[j] - m)
        out[i] = s / length
    return out


@njit(cache=True)
def pine_cci(src, length):
    """ta.cci = (src - sma) / (0.015 * dev)"""
    n = src.shape[0]
    sma = pine_sma(src, length)
    dev = pine_dev(src, length)
    out = np.full(n, np.nan)
    for i in range(n):
        if np.isnan(sma[i]) or np.isnan(dev[i]):
            continue
        den = 0.015 * dev[i]
        if den == 0.0:
            continue  # Pine division by zero -> na
        out[i] = (src[i] - sma[i]) / den
    return out


@njit(cache=True)
def pine_tr(high, low, close, handle_na):
    """ta.tr(handle_na)"""
    n = high.shape[0]
    out = np.full(n, np.nan)
    for i in range(n):
        if i == 0:
            out[i] = high[i] - low[i] if handle_na else np.nan
        else:
            c1 = close[i - 1]
            out[i] = max(high[i] - low[i], abs(high[i] - c1), abs(low[i] - c1))
    return out


@njit(cache=True)
def pine_atr(high, low, close, length):
    """ta.atr = rma(tr(true), length)"""
    return pine_rma(pine_tr(high, low, close, True), length)


@njit(cache=True)
def pine_fixnan(src):
    n = src.shape[0]
    out = np.full(n, np.nan)
    last = np.nan
    for i in range(n):
        if not np.isnan(src[i]):
            last = src[i]
        out[i] = last
    return out


@njit(cache=True)
def pine_dmi(high, low, close, di_length, adx_smoothing):
    """ta.dmi reference implementation (Pine manual)."""
    n = high.shape[0]
    up = pine_change(high)
    down = -pine_change(low)
    plus_dm = np.full(n, np.nan)
    minus_dm = np.full(n, np.nan)
    for i in range(n):
        if not np.isnan(up[i]):
            plus_dm[i] = up[i] if (up[i] > down[i] and up[i] > 0) else 0.0
        if not np.isnan(down[i]):
            minus_dm[i] = down[i] if (down[i] > up[i] and down[i] > 0) else 0.0
    trur = pine_rma(pine_tr(high, low, close, False), di_length)
    rp = pine_rma(plus_dm, di_length)
    rm = pine_rma(minus_dm, di_length)
    plus_raw = np.full(n, np.nan)
    minus_raw = np.full(n, np.nan)
    for i in range(n):
        if trur[i] != 0.0 and not np.isnan(trur[i]):
            plus_raw[i] = 100.0 * rp[i] / trur[i]
            minus_raw[i] = 100.0 * rm[i] / trur[i]
    plus = pine_fixnan(plus_raw)
    minus = pine_fixnan(minus_raw)
    dx = np.full(n, np.nan)
    for i in range(n):
        if np.isnan(plus[i]) or np.isnan(minus[i]):
            continue
        s = plus[i] + minus[i]
        dx[i] = abs(plus[i] - minus[i]) / (1.0 if s == 0.0 else s)
    adx = 100.0 * pine_rma(dx, adx_smoothing)
    return plus, minus, adx


@njit(cache=True)
def pine_barssince(cond):
    """ta.barssince: bars since cond was last true (na if never)."""
    n = cond.shape[0]
    out = np.full(n, np.nan)
    last = -1
    for i in range(n):
        if cond[i]:
            last = i
        if last >= 0:
            out[i] = i - last
    return out


# =====================================================================================
# MLExtensions/2  (pine/MLExtensions_v2.pine)
# =====================================================================================

@njit(cache=True)
def ml_normalize(src, lo, hi):
    """MLExtensions.normalize (lines 32-37): running min/max since the first bar of the chart.
       _historicMin := min(nz(src,_historicMin), _historicMin); same for max;
       min + (max-min)*(src-_historicMin)/max(_historicMax-_historicMin, 10e-10)"""
    n = src.shape[0]
    out = np.full(n, np.nan)
    hmin = 10e10
    hmax = -10e10
    for i in range(n):
        v = src[i]
        if not np.isnan(v):
            hmin = min(v, hmin)
            hmax = max(v, hmax)
        out[i] = lo + (hi - lo) * (v - hmin) / max(hmax - hmin, 10e-10)
    return out


def ml_rescale(src, old_min, old_max, new_min, new_max):
    """MLExtensions.rescale (line 46-47)"""
    return new_min + (new_max - new_min) * (src - old_min) / max(old_max - old_min, 10e-10)


def ml_n_rsi(src, n1, n2):
    """MLExtensions.n_rsi (line 120-121): rescale(ema(rsi(src,n1),n2), 0,100, 0,1)"""
    return ml_rescale(pine_ema(pine_rsi(src, n1), n2), 0.0, 100.0, 0.0, 1.0)


def ml_n_cci(src, n1, n2):
    """MLExtensions.n_cci (line 128-129): normalize(ema(cci(src,n1),n2), 0, 1)"""
    return ml_normalize(pine_ema(pine_cci(src, n1), n2), 0.0, 1.0)


@njit(cache=True)
def _n_wt_core(src, n1, n2):
    n = src.shape[0]
    ema1 = pine_ema(src, n1)
    ema2 = pine_ema(np.abs(src - ema1), n1)
    ci = np.full(n, np.nan)
    for i in range(n):
        den = 0.015 * ema2[i]
        if den != 0.0 and not np.isnan(den):
            ci[i] = (src[i] - ema1[i]) / den
    wt1 = pine_ema(ci, n2)
    wt2 = pine_sma(wt1, 4)
    return wt1 - wt2


def ml_n_wt(src, n1=10, n2=11):
    """MLExtensions.n_wt (line 137-143)"""
    return ml_normalize(_n_wt_core(src, n1, n2), 0.0, 1.0)


@njit(cache=True)
def _custom_adx(high, low, close, length):
    """The hand-rolled ADX shared by MLExtensions.n_adx (150-166) and filter_adx (200-214).
       Note the nz() on bar 0 (previous close/high/low treated as 0) and the Wilder sums
       that start from 0 instead of being SMA-seeded."""
    n = high.shape[0]
    tr_s = 0.0
    dmp_s = 0.0
    dmn_s = 0.0
    dx = np.full(n, np.nan)
    for i in range(n):
        c1 = close[i - 1] if i > 0 else 0.0
        h1 = high[i - 1] if i > 0 else 0.0
        l1 = low[i - 1] if i > 0 else 0.0
        tr = max(max(high[i] - low[i], abs(high[i] - c1)), abs(low[i] - c1))
        up = high[i] - h1
        dn = l1 - low[i]
        dmp = max(up, 0.0) if up > dn else 0.0
        dmn = max(dn, 0.0) if dn > up else 0.0
        tr_s = tr_s - tr_s / length + tr
        dmp_s = dmp_s - dmp_s / length + dmp
        dmn_s = dmn_s - dmn_s / length + dmn
        if tr_s == 0.0:
            continue
        di_pos = dmp_s / tr_s * 100.0
        di_neg = dmn_s / tr_s * 100.0
        s = di_pos + di_neg
        if s == 0.0:
            continue
        dx[i] = abs(di_pos - di_neg) / s * 100.0
    return pine_rma(dx, length)


def ml_n_adx(high, low, close, n1):
    """MLExtensions.n_adx (line 150-166): rescale(adx, 0, 100, 0, 1)"""
    return ml_rescale(_custom_adx(high, low, close, n1), 0.0, 100.0, 0.0, 1.0)


@njit(cache=True)
def ml_regime_filter(src, high, low, threshold, use_regime_filter):
    """MLExtensions.regime_filter (line 178-192), KLMF slope filter."""
    n = src.shape[0]
    out = np.zeros(n, dtype=np.bool_)
    v1 = np.nan
    v2 = np.nan
    klmf = np.nan
    abs_slope = np.full(n, np.nan)
    klmf_arr = np.full(n, np.nan)
    for i in range(n):
        if i == 0:
            v1n = np.nan                     # src - src[1] is na on bar 0
        else:
            v1n = 0.2 * (src[i] - src[i - 1]) + 0.8 * (0.0 if np.isnan(v1) else v1)
        v2n = 0.1 * (high[i] - low[i]) + 0.8 * (0.0 if np.isnan(v2) else v2)
        v1 = v1n
        v2 = v2n
        omega = abs(v1 / v2) if (v2 != 0.0) else np.nan
        alpha = (-(omega ** 2) + math.sqrt(omega ** 4 + 16.0 * omega ** 2)) / 8.0
        klmf_new = alpha * src[i] + (1.0 - alpha) * (0.0 if np.isnan(klmf) else klmf)
        klmf_arr[i] = klmf_new
        if i > 0:
            abs_slope[i] = abs(klmf_new - klmf_arr[i - 1])
        klmf = klmf_new
    ema = pine_ema(abs_slope, 200)
    for i in range(n):
        if not use_regime_filter:
            out[i] = True
            continue
        e = ema[i]
        if np.isnan(e) or e == 0.0 or np.isnan(abs_slope[i]):
            out[i] = False
        else:
            out[i] = ((abs_slope[i] - e) / e) >= threshold
    return out


def ml_filter_adx(src, high, low, length, adx_threshold, use_adx_filter):
    """MLExtensions.filter_adx (line 200-214). NB: tr uses `src` (close) for the previous close."""
    n = src.shape[0]
    if not use_adx_filter:
        return np.ones(n, dtype=bool)
    adx = _custom_adx(high, low, src, length)
    return np.where(np.isnan(adx), False, adx > adx_threshold)


def ml_filter_volatility(high, low, close, min_length, max_length, use_volatility_filter):
    """MLExtensions.filter_volatility (line 221-224): atr(minLength) > atr(maxLength)"""
    n = high.shape[0]
    if not use_volatility_filter:
        return np.ones(n, dtype=bool)
    recent = pine_atr(high, low, close, min_length)
    hist = pine_atr(high, low, close, max_length)
    with np.errstate(invalid="ignore"):
        return np.where(np.isnan(recent) | np.isnan(hist), False, recent > hist)


# =====================================================================================
# KernelFunctions/2  (pine/KernelFunctions_v2.pine)
# =====================================================================================

@njit(cache=True)
def _kernel_apply(src, w):
    """yhat[b] = sum_i src[b-i]*w[i] / sum_i w[i], i = 0..len(w)-1; na while the window
       reaches before the first bar (Pine: na arithmetic)."""
    n = src.shape[0]
    m = w.shape[0]
    out = np.full(n, np.nan)
    ws = 0.0
    for i in range(m):
        ws += w[i]
    for b in range(m - 1, n):
        s = 0.0
        for i in range(m):
            s += src[b - i] * w[i]
        out[b] = s / ws
    return out


def kernel_rational_quadratic(src, lookback, relative_weight, start_at_bar):
    """KernelFunctions.rationalQuadratic (line 14-24).
       _size = array.size(array.from(_src)) == 1  ->  for i = 0 to 1 + startAtBar"""
    m = 1 + start_at_bar + 1
    i = np.arange(m, dtype=np.float64)
    w = (1.0 + (i ** 2) / ((lookback ** 2) * 2.0 * relative_weight)) ** (-relative_weight)
    return _kernel_apply(src, w)


def kernel_gaussian(src, lookback, start_at_bar):
    """KernelFunctions.gaussian (line 31-41)"""
    m = 1 + start_at_bar + 1
    i = np.arange(m, dtype=np.float64)
    w = np.exp(-(i ** 2) / (2.0 * lookback ** 2))
    return _kernel_apply(src, w)


# =====================================================================================
# Core ANN loop (indicator lines 334-414)
# =====================================================================================

@njit(cache=True, parallel=True)
def _dist_fill(F, b, lo, hi, fc, out):
    """out[t] = Lorentzian distance between bar b and candidate i = lo + t (t = 0..hi-lo)."""
    m = hi - lo + 1
    for t in prange(m):
        i = lo + t
        d = 0.0
        for j in range(fc):
            d += math.log(1.0 + abs(F[b, j] - F[i, j]))
        out[t] = d


@njit(cache=True)
def knn_predictions(F, y_train, feature_count, neighbors_count, max_bars_back,
                    last_bar_index, loop_mode_v6, include_full_history, live, desde=0):
    """
    Bar-by-bar reproduction of:

        var predictions = array.new_float(0)      # persists across bars!
        var prediction  = 0.
        var distances   = array.new_float(0)      # persists across bars!
        lastDistance = -1.0                       # reset every bar
        size      = min(maxBarsBack-1, array.size(y_train_array)-1)
        sizeLoop  = min(maxBarsBack-1, size)
        startIndex = includeFullHistory ? 0 : maxBarsBackIndex        # v6 only; v5: 0
        if bar_index >= maxBarsBackIndex
            for i = startIndex to sizeLoop          # Pine counts DOWN if startIndex > sizeLoop
                d = sum_j log(1 + |f_j - F_j[i]|)
                if d >= lastDistance and i % 4 != 0
                    lastDistance := d
                    push(distances, d); push(predictions, round(y_train[i]))
                    if size(predictions) > k
                        lastDistance := distances[round(k*3/4)]
                        shift(distances); shift(predictions)
            prediction := sum(predictions)

    F: (n, 5) feature matrix indexed by absolute chart bar index (bar_index).
    `live=True` evaluates every bar the way a real-time bar is evaluated in Pine, i.e. with
    last_bar_index == bar_index (so maxBarsBackIndex/startIndex move with the bar and the
    candidate set expands); `live=False` is the historical computation at chart load, with
    the fixed `last_bar_index`.
    Returns prediction per bar (0 before the window starts, as `var prediction = 0.`).
    """
    n = F.shape[0]
    k = neighbors_count
    cap = k + 1
    dist_buf = np.zeros(cap)
    pred_buf = np.zeros(cap)
    cnt = 0
    pivot = int(math.floor(k * 3.0 / 4.0 + 0.5))        # math.round(k*3/4)
    dbuf = np.empty(n)
    out = np.zeros(n)
    prediction = 0.0
    for b in range(desde, n):
        lbi = b if live else last_bar_index
        if lbi >= max_bars_back:
            max_bars_back_index = lbi - max_bars_back
        else:
            max_bars_back_index = 0
        last_distance = -1.0
        size = min(max_bars_back - 1, b)
        size_loop = min(max_bars_back - 1, size)
        if loop_mode_v6:
            start_index = 0 if include_full_history else max_bars_back_index
        else:
            start_index = 0
        if b >= max_bars_back_index:
            lo = min(start_index, size_loop)
            hi = max(start_index, size_loop)
            m = hi - lo + 1
            _dist_fill(F, b, lo, hi, feature_count, dbuf)
            ascending = start_index <= size_loop        # Pine: step -1 when from > to
            for q0 in range(m):
                t = q0 if ascending else (m - 1 - q0)
                i = lo + t
                d = dbuf[t]
                # NaN d -> comparison False, exactly as Pine na
                if d >= last_distance and (i % 4) != 0:
                    last_distance = d
                    dist_buf[cnt] = d
                    pred_buf[cnt] = y_train[i]
                    cnt += 1
                    if cnt > k:
                        last_distance = dist_buf[pivot]
                        for q in range(cnt - 1):
                            dist_buf[q] = dist_buf[q + 1]
                            pred_buf[q] = pred_buf[q + 1]
                        cnt -= 1
            s = 0.0
            for q in range(cnt):
                s += pred_buf[q]
            prediction = s
        out[b] = prediction
    return out


# =====================================================================================
# Settings
# =====================================================================================

@dataclass
class LCSettings:
    source: str = "close"                       # close | open | high | low | hl2 | hlc3 | ohlc4
    neighbors_count: int = 8
    max_bars_back: int = 2000
    feature_count: int = 5
    color_compression: int = 1
    show_exits: bool = False
    use_dynamic_exits: bool = False
    use_worst_case: bool = False
    include_full_history: bool = False
    # features: (kind, paramA, paramB)
    features: tuple = (("RSI", 14, 1), ("WT", 10, 11), ("CCI", 20, 1), ("ADX", 20, 2), ("RSI", 9, 1))
    use_volatility_filter: bool = True
    use_regime_filter: bool = True
    use_adx_filter: bool = False
    regime_threshold: float = -0.1
    adx_threshold: int = 20
    use_ema_filter: bool = False
    ema_period: int = 200
    use_sma_filter: bool = False
    sma_period: int = 200
    use_kernel_filter: bool = True
    show_kernel_estimate: bool = True
    use_kernel_smoothing: bool = False
    h: int = 8
    r: float = 8.0
    x: int = 25
    lag: int = 2
    # port-specific
    loop_mode: str = "v6"                       # "v6" (current TradingView build) or "v5" (Feb-2023 build)
    last_bar_index: Optional[int] = None        # emulate a chart whose last bar is beyond the data
    desde: int = 0                              # primera vela en la que se calcula la predicción
    mode: str = "chart"                         # "chart": historical computation at chart load (fixed last_bar_index)
                                                # "live":  every bar evaluated as a real-time bar (last_bar_index = bar_index)


def _src_series(df, name):
    o, h, l, c = (df[k].to_numpy(dtype=np.float64) for k in ("open", "high", "low", "close"))
    if name == "close":
        return c
    if name == "open":
        return o
    if name == "high":
        return h
    if name == "low":
        return l
    if name == "hl2":
        return (h + l) / 2.0
    if name == "hlc3":
        return (h + l + c) / 3.0
    if name == "ohlc4":
        return (o + h + l + c) / 4.0
    raise ValueError(name)


def series_from(kind, close, high, low, hlc3, a, b):
    """indicator lines 173-178"""
    if kind == "RSI":
        return ml_n_rsi(close, a, b)
    if kind == "WT":
        return ml_n_wt(hlc3, a, b)
    if kind == "CCI":
        return ml_n_cci(close, a, b)
    if kind == "ADX":
        return ml_n_adx(high, low, close, a)
    raise ValueError(kind)


def _b(x):
    """Pine bool() of a float series: na -> False, 0 -> False."""
    return np.where(np.isnan(x), False, x != 0)


def _shift(a, k, fill):
    out = np.empty_like(a)
    out[:k] = fill
    out[k:] = a[:-k]
    return out


# =====================================================================================
# Main entry point
# =====================================================================================

def lorentzian_signals(df: pd.DataFrame, settings: Optional[LCSettings] = None, **params) -> pd.DataFrame:
    """
    Run the indicator on `df` treated as the TradingView chart (row 0 == bar_index 0).

    Returns a DataFrame indexed like `df` with: prediction, signal, filter_volatility,
    filter_regime, filter_adx, filter_all, yhat1, yhat2, is_bullish, is_bearish,
    start_long, start_short, end_long, end_short, stream, is_early_signal_flip,
    plus the indicator's own Trade Stats cumulative columns (ts_wins, ts_losses,
    ts_trades, ts_early_flips) and the feature columns f1..f5 and y_train.
    """
    s = settings or LCSettings()
    for k_, v_ in params.items():
        if not hasattr(s, k_):
            raise TypeError(f"unknown setting {k_}")
        setattr(s, k_, v_)

    n = len(df)
    o = df["open"].to_numpy(dtype=np.float64)
    h = df["high"].to_numpy(dtype=np.float64)
    l = df["low"].to_numpy(dtype=np.float64)
    c = df["close"].to_numpy(dtype=np.float64)
    hlc3 = (h + l + c) / 3.0
    ohlc4 = (o + h + l + c) / 4.0
    src = _src_series(df, s.source)
    last_bar_index = n - 1 if s.last_bar_index is None else int(s.last_bar_index)
    if last_bar_index >= s.max_bars_back:
        max_bars_back_index = last_bar_index - s.max_bars_back
    else:
        max_bars_back_index = 0

    # ---- Features (lines 258-278) ------------------------------------------------------
    F = np.full((n, 5), np.nan)
    for j, (kind, a, b) in enumerate(s.features[:5]):
        F[:, j] = series_from(kind, c, h, l, hlc3, a, b)

    # ---- Filters (lines 233-238) -------------------------------------------------------
    f_vol = ml_filter_volatility(h, l, c, 1, 10, s.use_volatility_filter)
    f_reg = ml_regime_filter(ohlc4, h, l, s.regime_threshold, s.use_regime_filter)
    f_adx = ml_filter_adx(src, h, l, 14, s.adx_threshold, s.use_adx_filter)
    filter_all = f_vol & f_reg & f_adx

    # ---- EMA / SMA filters (lines 302-309) ---------------------------------------------
    if s.use_ema_filter:
        ema = pine_ema(c, s.ema_period)
        ema_up = np.where(np.isnan(ema), False, c > ema)
        ema_dn = np.where(np.isnan(ema), False, c < ema)
    else:
        ema_up = np.ones(n, dtype=bool)
        ema_dn = np.ones(n, dtype=bool)
    if s.use_sma_filter:
        sma = pine_sma(c, s.sma_period)
        sma_up = np.where(np.isnan(sma), False, c > sma)
        sma_dn = np.where(np.isnan(sma), False, c < sma)
    else:
        sma_up = np.ones(n, dtype=bool)
        sma_dn = np.ones(n, dtype=bool)

    # ---- Training labels (line 335): src[4] < src ? short : src[4] > src ? long : neutral
    src4 = _shift(src, 4, np.nan)
    with np.errstate(invalid="ignore"):
        y_train = np.where(src4 < src, -1.0, np.where(src4 > src, 1.0, 0.0))  # NaN -> 0 (neutral)

    # ---- ANN prediction (lines 394-414) ------------------------------------------------
    prediction = knn_predictions(F, y_train, int(s.feature_count), int(s.neighbors_count),
                                 int(s.max_bars_back), int(last_bar_index),
                                 s.loop_mode == "v6", bool(s.include_full_history), s.mode == "live", int(s.desde))
    if s.mode == "live":
        max_bars_back_index = 0     # in real time thisBarIndex > maxBarsBackIndex always holds

    # ---- Signal (line 424) -------------------------------------------------------------
    signal = _signal_series(prediction, filter_all)

    # ---- Bar-count & fractal filters (lines 427-449) -----------------------------------
    sc = pine_change(signal)                       # ta.change(signal)
    changed = _b(sc)
    bars_held = _bars_held(changed)
    is_held_four = bars_held == 4
    is_held_lt4 = (bars_held > 0) & (bars_held < 4)
    sc1 = _shift(sc, 1, np.nan)
    sc2 = _shift(sc, 2, np.nan)
    sc3 = _shift(sc, 3, np.nan)
    is_different = changed
    is_early_flip = changed & (_b(sc1) | _b(sc2) | _b(sc3))
    is_buy = (signal == 1) & ema_up & sma_up
    is_sell = (signal == -1) & ema_dn & sma_dn
    signal4 = _shift(signal, 4, np.nan)
    is_last_buy = (signal4 == 1) & _shift(ema_up, 4, False) & _shift(sma_up, 4, False)
    is_last_sell = (signal4 == -1) & _shift(ema_dn, 4, False) & _shift(sma_dn, 4, False)
    is_new_buy = is_buy & is_different
    is_new_sell = is_sell & is_different

    # ---- Kernel regression (lines 507-532) ---------------------------------------------
    yhat1 = kernel_rational_quadratic(src, s.h, s.r, s.x)
    yhat2 = kernel_gaussian(src, s.h - s.lag, s.x)
    y1_1 = _shift(yhat1, 1, np.nan)
    y1_2 = _shift(yhat1, 2, np.nan)
    with np.errstate(invalid="ignore"):
        was_bearish_rate = np.where(np.isnan(y1_2) | np.isnan(y1_1), False, y1_2 > y1_1)
        was_bullish_rate = np.where(np.isnan(y1_2) | np.isnan(y1_1), False, y1_2 < y1_1)
        is_bearish_rate = np.where(np.isnan(y1_1) | np.isnan(yhat1), False, y1_1 > yhat1)
        is_bullish_rate = np.where(np.isnan(y1_1) | np.isnan(yhat1), False, y1_1 < yhat1)
        is_bullish_smooth = np.where(np.isnan(yhat2) | np.isnan(yhat1), False, yhat2 >= yhat1)
        is_bearish_smooth = np.where(np.isnan(yhat2) | np.isnan(yhat1), False, yhat2 <= yhat1)
    is_bearish_change = is_bearish_rate & was_bullish_rate
    is_bullish_change = is_bullish_rate & was_bearish_rate
    y2_1 = _shift(yhat2, 1, np.nan)
    with np.errstate(invalid="ignore"):
        cross_over = np.where(np.isnan(y2_1) | np.isnan(y1_1) | np.isnan(yhat1) | np.isnan(yhat2),
                              False, (yhat2 > yhat1) & (y2_1 <= y1_1))
        cross_under = np.where(np.isnan(y2_1) | np.isnan(y1_1) | np.isnan(yhat1) | np.isnan(yhat2),
                               False, (yhat2 < yhat1) & (y2_1 >= y1_1))
    alert_bullish = cross_over if s.use_kernel_smoothing else is_bullish_change
    alert_bearish = cross_under if s.use_kernel_smoothing else is_bearish_change
    if s.use_kernel_filter:
        is_bullish = is_bullish_smooth if s.use_kernel_smoothing else is_bullish_rate
        is_bearish = is_bearish_smooth if s.use_kernel_smoothing else is_bearish_rate
    else:
        is_bullish = np.ones(n, dtype=bool)
        is_bearish = np.ones(n, dtype=bool)

    # ---- Entries (lines 539-540) -------------------------------------------------------
    start_long = is_new_buy & is_bullish & ema_up & sma_up
    start_short = is_new_sell & is_bearish & ema_dn & sma_dn

    # ---- Exits (lines 543-559) ---------------------------------------------------------
    bs_long = pine_barssince(start_long)
    bs_short = pine_barssince(start_short)
    bs_red_exit = pine_barssince(alert_bullish)
    bs_green_exit = pine_barssince(alert_bearish)
    with np.errstate(invalid="ignore"):
        is_valid_short_exit = np.where(np.isnan(bs_red_exit) | np.isnan(bs_short), False, bs_red_exit > bs_short)
        is_valid_long_exit = np.where(np.isnan(bs_green_exit) | np.isnan(bs_long), False, bs_green_exit > bs_long)
    end_long_dynamic = is_bearish_change & _shift(is_valid_long_exit, 1, False)
    end_short_dynamic = is_bullish_change & _shift(is_valid_short_exit, 1, False)
    start_long4 = _shift(start_long, 4, False)
    start_short4 = _shift(start_short, 4, False)
    end_long_strict = ((is_held_four & is_last_buy) | (is_held_lt4 & is_new_sell & is_last_buy)) & start_long4
    end_short_strict = ((is_held_four & is_last_sell) | (is_held_lt4 & is_new_buy & is_last_sell)) & start_short4
    dynamic_valid = (not s.use_ema_filter) and (not s.use_sma_filter) and (not s.use_kernel_smoothing)
    if s.use_dynamic_exits and dynamic_valid:
        end_long, end_short = end_long_dynamic, end_short_dynamic
    else:
        end_long, end_short = end_long_strict, end_short_strict

    # ---- Backtest stream (lines 634-639): switch order matters -------------------------
    stream = np.zeros(n, dtype=np.int8)
    stream[end_short] = -2
    stream[start_short] = -1
    stream[end_long] = 2
    stream[start_long] = 1

    # ---- Trade Stats (MLExtensions.backtest, lines 244-291) ----------------------------
    ts = ml_backtest(h, l, o, start_long, end_long, start_short, end_short, is_early_flip,
                     max_bars_back_index, src, s.use_worst_case)

    out = pd.DataFrame({
        "f1": F[:, 0], "f2": F[:, 1], "f3": F[:, 2], "f4": F[:, 3], "f5": F[:, 4],
        "y_train": y_train.astype(np.int8),
        "prediction": prediction,
        "filter_volatility": f_vol, "filter_regime": f_reg, "filter_adx": f_adx, "filter_all": filter_all,
        "signal": signal.astype(np.int8),
        "bars_held": bars_held,
        "yhat1": yhat1, "yhat2": yhat2,
        "is_bullish": is_bullish, "is_bearish": is_bearish,
        "is_early_signal_flip": is_early_flip,
        "start_long": start_long, "start_short": start_short,
        "end_long": end_long, "end_short": end_short,
        "stream": stream,
        "ts_wins": ts[0], "ts_losses": ts[1], "ts_early_flips": ts[2], "ts_trades": ts[3],
    }, index=df.index)
    out.attrs["max_bars_back_index"] = max_bars_back_index
    out.attrs["last_bar_index"] = last_bar_index
    return out


@njit(cache=True)
def _signal_series(prediction, filter_all):
    """line 424: signal := pred>0 and filter ? long : pred<0 and filter ? short : nz(signal[1])"""
    n = prediction.shape[0]
    out = np.zeros(n)
    prev = 0.0
    for i in range(n):
        p = prediction[i]
        if p > 0 and filter_all[i]:
            v = 1.0
        elif p < 0 and filter_all[i]:
            v = -1.0
        else:
            v = prev
        out[i] = v
        prev = v
    return out


@njit(cache=True)
def _bars_held(changed):
    """lines 427-428: var barsHeld=0; barsHeld := ta.change(signal) ? 0 : barsHeld + 1"""
    n = changed.shape[0]
    out = np.zeros(n, dtype=np.int64)
    bh = 0
    for i in range(n):
        bh = 0 if changed[i] else bh + 1
        out[i] = bh
    return out


@njit(cache=True)
def ml_backtest(high, low, open_, start_long, end_long, start_short, end_short,
                is_early_flip, max_bars_back_index, src, use_worst_case):
    """MLExtensions.backtest: returns cumulative (wins, losses, early_flips, trades) per bar."""
    n = high.shape[0]
    cw = np.zeros(n)
    cl = np.zeros(n)
    ce = np.zeros(n)
    ct = np.zeros(n)
    start_long_price = np.nan
    start_short_price = np.nan
    tw = 0.0
    tl = 0.0
    te = 0.0
    for b in range(n):
        mp = src[b] if use_worst_case else (high[b] + low[b] + open_[b] + open_[b]) / 4.0
        if b == 0:
            start_long_price = mp
            start_short_price = mp
        wins = 0
        losses = 0
        esf = 0
        if b > max_bars_back_index:
            if start_long[b]:
                start_short_price = 0.0
                esf = 1 if is_early_flip[b] else 0
                start_long_price = mp
            if end_long[b]:
                delta = mp - start_long_price
                wins = 1 if delta > 0 else 0
                losses = 1 if delta < 0 else 0
            if start_short[b]:
                start_long_price = 0.0
                start_short_price = mp
            if end_short[b]:
                esf = 1 if is_early_flip[b] else 0
                delta = start_short_price - mp
                wins = 1 if delta > 0 else 0
                losses = 1 if delta < 0 else 0
        tw += wins
        tl += losses
        te += esf
        cw[b] = tw
        cl[b] = tl
        ce[b] = te
        ct[b] = tw + tl
    return cw, cl, ce, ct


# =====================================================================================
# Chart emulation helpers
# =====================================================================================
