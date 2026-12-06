"""Mesin kalkulasi indikator intraday mandiri (1H & 45M, serta fallback 1D) untuk saham IDX.

Digunakan secara otomatis oleh `bot_hunter.py` ketika akun TradingView gratis (`Basic`)
dibatasi mengakses timeframe intraday (`60` / `45`) pada saham Bursa Efek Indonesia (`IDX`).

Mengimplementasikan rumus identik untuk ke-5 indikator utama proyek:
1. `(人•ᴗ•)RallyGood` (RS Line `close / IDX:COMPOSITE` periode 233 dengan filter konfirmasi `offset < 0`)
2. `EMA + DonAlt Suite` (EMA 50/200 Golden Cross & Death Cross)
3. `Ultimate SMC Suite` (FluidTrades Supply/Demand Zones berbasis ATR(50) & Swing Pivot 10 + BOS/CHoCH)
4. `MACD Divergences` (@DaviddTech EMA 12/26/9 Regular Bullish & Bearish Divergence)
5. `Scalping vs Swing Trading` (Swing Pivot Breakout BUY/SELL & Trend Smooth=2)
"""
from __future__ import annotations

import datetime
import threading
import time
from typing import Any

import numpy as np
import pandas as pd
import pytz
import requests

WIB_TZ = pytz.timezone("Asia/Jakarta")
YF_URL = "https://query1.finance.yahoo.com/v8/finance/chart/{ticker}"
YF_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    )
}

# Cache candle indeks pembanding IHSG (^JKSE = IDX:COMPOSITE) agar hemat request jaringan
_ihsg_lock = threading.Lock()
_ihsg_cache: dict[str, tuple[float, list[dict[str, float]]]] = {}
IHSG_CACHE_TTL = 150.0  # detik


def _fetch_yf_raw(ticker_yf: str, interval: str, range_str: str) -> list[dict[str, float]]:
    """Mengambil candlestick OHLCV bersih dari Yahoo Finance."""
    params = {"interval": interval, "range": range_str}
    for attempt in range(3):
        try:
            resp = requests.get(YF_URL.format(ticker=ticker_yf), params=params, headers=YF_HEADERS, timeout=15)
            if resp.status_code == 200:
                res = resp.json().get("chart", {}).get("result")
                if not res:
                    return []
                ts_list = res[0].get("timestamp") or []
                quote = (res[0].get("indicators", {}).get("quote") or [{}])[0]
                opens = quote.get("open") or []
                highs = quote.get("high") or []
                lows = quote.get("low") or []
                closes = quote.get("close") or []
                vols = quote.get("volume") or []

                bars: list[dict[str, float]] = []
                for idx, t in enumerate(ts_list):
                    c = closes[idx] if idx < len(closes) else None
                    if c is None or t is None:
                        continue
                    c_f = float(c)
                    o_f = float(opens[idx]) if idx < len(opens) and opens[idx] is not None else c_f
                    h_f = float(highs[idx]) if idx < len(highs) and highs[idx] is not None else c_f
                    l_f = float(lows[idx]) if idx < len(lows) and lows[idx] is not None else c_f
                    v_f = float(vols[idx]) if idx < len(vols) and vols[idx] is not None else 0.0
                    bars.append({
                        "time": int(t),
                        "open": o_f,
                        "high": max(h_f, o_f, c_f),
                        "low": min(l_f, o_f, c_f),
                        "close": c_f,
                        "volume": v_f,
                    })
                return bars
            if resp.status_code == 404:
                return []
        except Exception:
            pass
        if attempt < 2:
            time.sleep(0.4 * (attempt + 1))
    return []


def get_ohlcv_bars(ticker_yf: str, tf_code: str) -> list[dict[str, float]]:
    """Menyusun candle sesuai pembagian jam resmi TradingView IDX untuk `D`, `60` (1H), dan `45` (45M)."""
    if tf_code == "D":
        raw = _fetch_yf_raw(ticker_yf, "1d", "2y")
        by_day: dict[int, dict[str, float]] = {}
        for b in raw:
            dt = datetime.datetime.fromtimestamp(int(b["time"]), WIB_TZ)
            d_dt = WIB_TZ.localize(datetime.datetime(dt.year, dt.month, dt.day, 9, 0, 0))
            t_key = int(d_dt.timestamp())
            b_copy = dict(b)
            b_copy["time"] = t_key
            by_day[t_key] = b_copy
        return [by_day[k] for k in sorted(by_day.keys())]

    if tf_code == "60":
        raw = _fetch_yf_raw(ticker_yf, "60m", "90d")
        by_hr: dict[int, dict[str, float]] = {}
        for b in raw:
            t_norm = (int(b["time"]) // 60) * 60
            b_copy = dict(b)
            b_copy["time"] = t_norm
            by_hr[t_norm] = b_copy
        return [by_hr[k] for k in sorted(by_hr.keys())]

    if tf_code == "45":
        raw = _fetch_yf_raw(ticker_yf, "15m", "60d")
        buckets: dict[int, dict[str, float]] = {}
        for b in raw:
            dt = datetime.datetime.fromtimestamp(int(b["time"]), WIB_TZ)
            mins = dt.hour * 60 + dt.minute
            # Sesi perdagangan IDX 09:00 - 16:05 WIB; anchor bucket 45M selalu dimulai 09:00 WIB
            if mins < 540 or mins > 965:
                continue
            b_idx = (mins - 540) // 45
            b_mins = 540 + b_idx * 45
            b_dt = dt.replace(hour=b_mins // 60, minute=b_mins % 60, second=0, microsecond=0)
            b_ts = int(b_dt.timestamp())
            if b_ts not in buckets:
                buckets[b_ts] = {
                    "time": b_ts,
                    "open": b["open"],
                    "high": b["high"],
                    "low": b["low"],
                    "close": b["close"],
                    "volume": b["volume"],
                }
            else:
                bk = buckets[b_ts]
                bk["high"] = max(bk["high"], b["high"])
                bk["low"] = min(bk["low"], b["low"])
                bk["close"] = b["close"]
                bk["volume"] += b["volume"]
        return [buckets[k] for k in sorted(buckets.keys())]

    return []


def _get_ihsg_bars(tf_code: str) -> list[dict[str, float]]:
    """Mengambil candle IHSG (`^JKSE`) dengan sistem cache memori per timeframe."""
    now = time.time()
    with _ihsg_lock:
        cached = _ihsg_cache.get(tf_code)
        if cached and (now - cached[0]) < IHSG_CACHE_TTL and cached[1]:
            return cached[1]

    bars = get_ohlcv_bars("^JKSE", tf_code)
    if bars:
        with _ihsg_lock:
            _ihsg_cache[tf_code] = (now, bars)
    return bars


def _compute_rallygood(
    stock_bars: list[dict[str, float]],
    ihsg_bars: list[dict[str, float]],
    lookback_bars: int = 233,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Menghitung titik Dot Green (233-bar RS Low) & Dot Red (233-bar RS High) identik `(人•ᴗ•)RallyGood`."""
    if not stock_bars or not ihsg_bars:
        return [], []

    ihsg_times = np.array([int(b["time"]) for b in ihsg_bars], dtype=np.int64)
    ihsg_closes = np.array([float(b["close"]) for b in ihsg_bars], dtype=np.float64)

    rs_entries: list[tuple[int, float, float]] = []
    for b in stock_bars:
        t = int(b["time"])
        c = float(b["close"])
        pos = int(np.searchsorted(ihsg_times, t, side="right")) - 1
        if pos >= 0 and ihsg_closes[pos] > 0:
            rs_entries.append((t, c, c / float(ihsg_closes[pos])))

    # Sesuai Pine Script `ta.lowestbars(rs, 233)` & `ta.highestbars(rs, 233)`: wajib minimal 233 bar
    if len(rs_entries) < lookback_bars:
        return [], []

    win = rs_entries[-lookback_bars:]
    cur_close = win[-1][1]
    rs_vals = [x[2] for x in win]
    min_v = min(rs_vals)
    max_v = max(rs_vals)

    # Pine Script mengambil kejadian paling akhir jika nilai kembar
    g_idx = [i for i, v in enumerate(rs_vals) if v == min_v][-1]
    r_idx = [i for i, v in enumerate(rs_vals) if v == max_v][-1]

    last_w_idx = len(win) - 1
    dots: list[dict[str, Any]] = []
    red_dots: list[dict[str, Any]] = []

    # Filter konfirmasi `offset < 0` asli RallyGood: cegah sinyal pisau jatuh / puncak semu di bar terakhir
    if g_idx < last_w_idx:
        gb = win[g_idx]
        dots.append({
            "timestamp": gb[0],
            "dotClose": gb[1],
            "currentClose": cur_close,
        })

    if r_idx < last_w_idx:
        rb = win[r_idx]
        red_dots.append({
            "timestamp": rb[0],
            "dotClose": rb[1],
            "currentClose": cur_close,
        })

    return dots, red_dots


def _compute_donalt_ema(bars: list[dict[str, float]]) -> dict[str, list[dict[str, Any]]]:
    """Menghitung Golden Cross & Death Cross EMA 50 / EMA 200 identik `EMA + DonAlt Suite`."""
    if len(bars) < 205:
        return {"golden": [], "death": []}

    closes = pd.Series([b["close"] for b in bars], dtype="float64")
    ema50 = closes.ewm(span=50, adjust=False).mean().to_numpy()
    ema200 = closes.ewm(span=200, adjust=False).mean().to_numpy()

    golden_list: list[dict[str, Any]] = []
    death_list: list[dict[str, Any]] = []

    for i in range(200, len(bars)):
        prev_diff = ema50[i - 1] - ema200[i - 1]
        cur_diff = ema50[i] - ema200[i]
        if prev_diff <= 0 and cur_diff > 0:
            golden_list.append({
                "idx": i,
                "timestamp": int(bars[i]["time"]),
                "price": float(bars[i]["close"]),
            })
        elif prev_diff >= 0 and cur_diff < 0:
            death_list.append({
                "idx": i,
                "timestamp": int(bars[i]["time"]),
                "price": float(bars[i]["close"]),
            })

    return {"golden": golden_list, "death": death_list}


def _compute_macd_divergences(bars: list[dict[str, float]]) -> dict[str, list[dict[str, Any]]]:
    """Menghitung Regular Bullish & Bearish Divergence identik `MACD Divergences by @DaviddTech`."""
    n = len(bars)
    if n < 45:
        return {"bull": [], "bear": []}

    closes = pd.Series([b["close"] for b in bars], dtype="float64")
    lows = np.array([b["low"] for b in bars], dtype=np.float64)
    highs = np.array([b["high"] for b in bars], dtype=np.float64)

    ema12 = closes.ewm(span=12, adjust=False).mean().to_numpy()
    ema26 = closes.ewm(span=26, adjust=False).mean().to_numpy()
    osc = ema12 - ema26

    lb_l = 5
    lb_r = 5
    range_lower = 5
    range_upper = 60

    bull_list: list[dict[str, Any]] = []
    bear_list: list[dict[str, Any]] = []

    prev_pl_idx: int | None = None
    prev_pl_osc: float | None = None
    prev_pl_low: float | None = None

    prev_ph_idx: int | None = None
    prev_ph_osc: float | None = None
    prev_ph_high: float | None = None

    for i in range(lb_l + lb_r, n):
        piv_idx = i - lb_r
        val_osc = osc[piv_idx]

        # Cek Pivot Low Oscillator (lbL=5, lbR=5)
        is_pl = True
        for k in range(piv_idx - lb_l, piv_idx + lb_r + 1):
            if k != piv_idx and osc[k] <= val_osc:
                is_pl = False
                break

        if is_pl:
            if prev_pl_idx is not None and prev_pl_osc is not None and prev_pl_low is not None:
                bars_since = (i - 1) - prev_pl_idx
                win_start = max(0, i - (lb_l + lb_r + 5) + 1)
                highest_zero = float(np.max(osc[win_start : i + 1]))
                if (
                    range_lower <= bars_since <= range_upper
                    and val_osc > prev_pl_osc
                    and lows[piv_idx] < prev_pl_low
                    and val_osc < 0
                    and highest_zero < 0
                ):
                    bull_list.append({
                        "idx": piv_idx,
                        "timestamp": int(bars[piv_idx]["time"]),
                        "price": float(bars[piv_idx]["close"]),
                        "type": "Bull",
                    })
            prev_pl_idx = i
            prev_pl_osc = float(val_osc)
            prev_pl_low = float(lows[piv_idx])

        # Cek Pivot High Oscillator (lbL=5, lbR=5)
        is_ph = True
        for k in range(piv_idx - lb_l, piv_idx + lb_r + 1):
            if k != piv_idx and osc[k] >= val_osc:
                is_ph = False
                break

        if is_ph:
            if prev_ph_idx is not None and prev_ph_osc is not None and prev_ph_high is not None:
                bars_since = (i - 1) - prev_ph_idx
                win_start = max(0, i - (lb_l + lb_r + 5) + 1)
                lowest_zero = float(np.min(osc[win_start : i + 1]))
                if (
                    range_lower <= bars_since <= range_upper
                    and val_osc < prev_ph_osc
                    and highs[piv_idx] > prev_ph_high
                    and val_osc > 0
                    and lowest_zero > 0
                ):
                    bear_list.append({
                        "idx": piv_idx,
                        "timestamp": int(bars[piv_idx]["time"]),
                        "price": float(bars[piv_idx]["close"]),
                        "type": "Bear",
                    })
            prev_ph_idx = i
            prev_ph_osc = float(val_osc)
            prev_ph_high = float(highs[piv_idx])

    return {"bull": bull_list, "bear": bear_list}


def _compute_smc_zones_and_bos(bars: list[dict[str, float]]) -> dict[str, Any]:
    """Menghitung Supply/Demand Zones & BOS/CHoCH identik bagian FluidTrades + LuxAlgo di `Ultimate SMC Suite`."""
    n = len(bars)
    if n < 30:
        return {"supplies": [], "demands": [], "bosList": []}

    highs = np.array([b["high"] for b in bars], dtype=np.float64)
    lows = np.array([b["low"] for b in bars], dtype=np.float64)
    closes = np.array([b["close"] for b in bars], dtype=np.float64)

    # True Range & RMA ATR(50)
    tr = np.zeros(n, dtype=np.float64)
    tr[0] = highs[0] - lows[0]
    for i in range(1, n):
        tr[i] = max(
            highs[i] - lows[i],
            abs(highs[i] - closes[i - 1]),
            abs(lows[i] - closes[i - 1]),
        )
    atr50 = pd.Series(tr).ewm(alpha=1.0 / 50.0, adjust=False).mean().to_numpy()

    swing_len = 10
    box_width = 2.5
    max_keep = 20

    supply_boxes: list[dict[str, float]] = []
    demand_boxes: list[dict[str, float]] = []
    bos_list: list[dict[str, Any]] = []

    def _no_overlap(new_poi: float, boxes: list[dict[str, float]], atr_v: float) -> bool:
        thresh = atr_v * 2.0
        for bx in boxes:
            if (bx["mid"] - thresh) <= new_poi <= (bx["mid"] + thresh):
                return False
        return True

    # Juga lacak struktur internal BOS / CHoCH (pivot 5)
    int_len = 5
    last_piv_h: float | None = None
    last_piv_h_crossed = True
    last_piv_l: float | None = None
    last_piv_l_crossed = True
    bias = 0  # 1 = bullish, -1 = bearish

    for i in range(swing_len * 2, n):
        atr_v = float(atr50[i]) if atr50[i] > 0 else float(closes[i] * 0.02)
        buf = atr_v * (box_width / 10.0)

        # Swing High / Supply Zone (10 kiri, 10 kanan)
        p_idx = i - swing_len
        is_sh = all(highs[p_idx] > highs[k] for k in range(p_idx - swing_len, p_idx)) and all(
            highs[p_idx] >= highs[k] for k in range(p_idx + 1, i + 1)
        )
        is_sl = all(lows[p_idx] < lows[k] for k in range(p_idx - swing_len, p_idx)) and all(
            lows[p_idx] <= lows[k] for k in range(p_idx + 1, i + 1)
        )

        if is_sh:
            top = float(highs[p_idx])
            bottom = top - buf
            poi = (top + bottom) / 2.0
            if _no_overlap(poi, supply_boxes, atr_v):
                supply_boxes.insert(0, {"high": top, "low": bottom, "mid": poi})
                if len(supply_boxes) > max_keep:
                    supply_boxes.pop()
        elif is_sl:
            bottom = float(lows[p_idx])
            top = bottom + buf
            poi = (top + bottom) / 2.0
            if _no_overlap(poi, demand_boxes, atr_v):
                demand_boxes.insert(0, {"high": top, "low": bottom, "mid": poi})
                if len(demand_boxes) > max_keep:
                    demand_boxes.pop()

        # Konversi Supply/Demand yang tertembus menjadi BOS
        c_now = float(closes[i])
        still_sup = []
        for bx in supply_boxes:
            if c_now >= bx["high"]:
                bos_list.append({
                    "type": "BOS",
                    "price": bx["mid"],
                    "timestamp": int(bars[i]["time"]),
                    "barsAgo": (n - 1) - i,
                })
            else:
                still_sup.append(bx)
        supply_boxes = still_sup

        still_dem = []
        for bx in demand_boxes:
            if c_now <= bx["low"]:
                bos_list.append({
                    "type": "BOS",
                    "price": bx["mid"],
                    "timestamp": int(bars[i]["time"]),
                    "barsAgo": (n - 1) - i,
                })
            else:
                still_dem.append(bx)
        demand_boxes = still_dem

        # Internal Structure BOS / CHoCH
        ip = i - int_len
        if ip >= int_len:
            if all(highs[ip] >= highs[k] for k in range(ip - int_len, i + 1) if k != ip):
                last_piv_h = float(highs[ip])
                last_piv_h_crossed = False
            if all(lows[ip] <= lows[k] for k in range(ip - int_len, i + 1) if k != ip):
                last_piv_l = float(lows[ip])
                last_piv_l_crossed = False

            if last_piv_h is not None and not last_piv_h_crossed and closes[i - 1] <= last_piv_h < c_now:
                tag = "CHoCH" if bias == -1 else "BOS"
                bias = 1
                last_piv_h_crossed = True
                bos_list.append({
                    "type": tag,
                    "price": last_piv_h,
                    "timestamp": int(bars[i]["time"]),
                    "barsAgo": (n - 1) - i,
                })
            if last_piv_l is not None and not last_piv_l_crossed and closes[i - 1] >= last_piv_l > c_now:
                tag = "CHoCH" if bias == 1 else "BOS"
                bias = -1
                last_piv_l_crossed = True
                bos_list.append({
                    "type": tag,
                    "price": last_piv_l,
                    "timestamp": int(bars[i]["time"]),
                    "barsAgo": (n - 1) - i,
                })

    return {
        "supplies": supply_boxes,
        "demands": demand_boxes,
        "bosList": bos_list,
    }


def _compute_scalping_swing(bars: list[dict[str, float]], smooth: int = 2) -> dict[str, Any]:
    """Menghitung sinyal BUY/SELL & status Trend untuk `Scalping vs Swing Trading (Smooth=2)`."""
    n = len(bars)
    if n < 15:
        return {"buy": [], "sell": [], "trend": None}

    highs = np.array([b["high"] for b in bars], dtype=np.float64)
    lows = np.array([b["low"] for b in bars], dtype=np.float64)
    closes = np.array([b["close"] for b in bars], dtype=np.float64)

    # Haluskan batas swing berbasis periode `smooth` (default = 2)
    hh = pd.Series(highs).rolling(window=smooth * 2 + 1, min_periods=1).max().shift(1).to_numpy()
    ll = pd.Series(lows).rolling(window=smooth * 2 + 1, min_periods=1).min().shift(1).to_numpy()

    buy_list: list[dict[str, Any]] = []
    sell_list: list[dict[str, Any]] = []
    trend: int | None = None  # 0 = BUY (Green), 1 = SELL (Red)

    for i in range(smooth * 2 + 1, n):
        if not np.isnan(hh[i]) and closes[i] > hh[i] and trend != 0:
            trend = 0
            buy_list.append({
                "idx": i,
                "timestamp": int(bars[i]["time"]),
                "price": float(lows[i]),
            })
        elif not np.isnan(ll[i]) and closes[i] < ll[i] and trend != 1:
            trend = 1
            sell_list.append({
                "idx": i,
                "timestamp": int(bars[i]["time"]),
                "price": float(highs[i]),
            })

    trend_str = "BUY (Green)" if trend == 0 else ("SELL (Red)" if trend == 1 else None)
    return {"buy": buy_list, "sell": sell_list, "trend": trend_str}


def evaluate_symbol_timeframe(symbol: str, tf_code: str) -> dict[str, Any]:
    """Menghasilkan struktur `eval_data` lengkap untuk saham IDX pada timeframe `D`, `60`, atau `45`."""
    clean_sym = symbol.split(":")[-1].strip().upper()
    ticker_yf = f"{clean_sym}.JK"

    bars = get_ohlcv_bars(ticker_yf, tf_code)
    if not bars:
        return {
            "dots": [],
            "redDots": [],
            "donalt": {"golden": [], "death": []},
            "smc": None,
            "scalping": {"buy": [], "sell": [], "trend": None},
            "macd": {"bull": [], "bear": []},
            "currentClose": None,
            "bars": [],
        }

    ihsg_bars = _get_ihsg_bars(tf_code)
    dots, red_dots = _compute_rallygood(bars, ihsg_bars, lookback_bars=233)
    donalt = _compute_donalt_ema(bars)
    smc = _compute_smc_zones_and_bos(bars)
    scalping = _compute_scalping_swing(bars, smooth=2)
    macd = _compute_macd_divergences(bars)

    return {
        "dots": dots,
        "redDots": red_dots,
        "donalt": donalt,
        "smc": smc,
        "scalping": scalping,
        "macd": macd,
        "currentClose": float(bars[-1]["close"]),
        "bars": bars[-55:],
    }
