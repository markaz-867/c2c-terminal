#!/usr/bin/env python3
"""
EXP-05 · 券商金工 5 大免费日频因子在 C2C 算力池与 117 同行对照池的双池证伪实验（纯本地缓存、零联网、纯 Python 标准库）。

严守 V3.5.1 Q-15 研究纪律：
1. 绝不直接修改生产策略；先做单因子 IC 体检 + 逐项单因子消融回测（每次只加 1 个金工模块）；
2. 同时检验 C2C 116 池（Full / OOS / Post-freeze ≥ 2026-09-04）与 117 只未入选同行对照池；
3. 含真实 A 股交易摩擦（次日开盘成交、T+1、主板±10%/双创±20%涨跌停锁定、双边 0.31% 费率）。
"""
from __future__ import annotations

import datetime as dt
import json
import math
import statistics
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    from quant_backtest import (
        CACHE_DIR,
        CONTROL_CACHE_DIR,
        FREEZE_DATE,
        STATIC_DIR,
        eval_nav_metrics,
        load_all_klines,
        load_universe,
        make_selectors,
        pearson,
        precompute_panel,
        score_cross_section,
        simulate_portfolio,
        spearman_ic,
        split_dates,
    )
except ImportError:
    from pipeline.quant_backtest import (
        CACHE_DIR,
        CONTROL_CACHE_DIR,
        FREEZE_DATE,
        STATIC_DIR,
        eval_nav_metrics,
        load_all_klines,
        load_universe,
        make_selectors,
        pearson,
        precompute_panel,
        score_cross_section,
        simulate_portfolio,
        spearman_ic,
        split_dates,
    )

OUT_JSON = STATIC_DIR / "exp05_jgg_audit.json"


def enrich_jgg_factors(
    dates: List[str],
    panel: Dict[str, Dict[str, Dict[str, Any]]],
    stock_bars: Dict[str, List[Dict[str, Any]]],
    idx_panel: Dict[str, Dict[str, Dict[str, Any]]],
) -> Dict[str, Dict[str, Any]]:
    """
    基于本地已缓存 800 根前复权 OHLCV，逐日零前视计算 5 大金工免费因子：
    1. amt_cv_20d         (方正金工：20日成交额变异系数，越低越偏机构稳步控盘)
    2. shrink_5_20        (开源/方正：近5日/20日均成交额比，<1 为缩量回踩)
    3. corr_close_amt_20d (开源金工：20日收盘价与成交额相关系数，负向防高位放量派发)
    4. unfilled_gap_20d   (天风/东北：近20日放量向上跳空且未回补，PEAD 免费平替)
    5. sector_crowd_pct   (广发/兴业/招商：赛道成交额占比近250日滚动分位数)
    以及返回每日市场风格/量能扩展状态 market_ext[d] (华泰/广发：KC50/CSI300 20日强弱 + 全池成交额趋势)。
    """
    # 1~4: per-stock factors strictly causal up to bar i
    for code, bars in stock_bars.items():
        amts: List[float] = []
        closes: List[float] = []
        highs: List[float] = []
        lows: List[float] = []
        gap_events: List[Tuple[int, float]] = []  # (bar_idx, gap_floor=prev_high)
        for i, b in enumerate(bars):
            d = b["day"]
            c = float(b["close"])
            h = float(b["high"])
            l = float(b["low"])
            row = panel.get(d, {}).get(code)
            amt = float(b.get("amount_yi") or 0.0)
            if amt <= 0.0 and row is not None:
                amt = float(row.get("amount_yi") or 0.0)
            amts.append(amt)
            closes.append(c)
            highs.append(h)
            lows.append(l)

            n = i + 1
            amt_cv = None
            shrink = None
            corr_ca = None
            if n >= 20:
                w_amt = amts[-20:]
                m20 = sum(w_amt) / 20.0
                if m20 > 1e-6:
                    sd20 = statistics.stdev(w_amt)
                    amt_cv = sd20 / m20
                    shrink = (sum(amts[-5:]) / 5.0) / m20
                corr_ca = pearson(closes[-20:], w_amt)

                # Detect upward gap with >=1.5x 20d avg volume
                prev_m20 = sum(amts[-21:-1]) / 20.0 if n >= 21 else m20
                if i >= 1 and l > highs[i - 1] * 1.001 and prev_m20 > 1e-6 and amt >= 1.5 * prev_m20:
                    gap_events.append((i, highs[i - 1]))

            # Keep active unfilled gaps within last 20 trading days
            active_gaps = []
            for g_idx, g_floor in gap_events:
                if i - g_idx <= 20 and c > g_floor:
                    active_gaps.append((g_idx, g_floor))
            gap_events = active_gaps
            unfilled_gap = 1.0 if gap_events else 0.0

            if row is not None:
                row["amt_cv_20d"] = amt_cv
                row["shrink_5_20"] = shrink
                row["corr_close_amt_20d"] = corr_ca
                row["unfilled_gap_20d"] = unfilled_gap

    # 5: Sector Crowding (250d rolling percentile of sector amount share) + Market Style/Volume Ext
    sector_share_hist: Dict[str, List[float]] = {}
    pool_amt_hist: List[float] = []
    style_ratio_hist: List[float] = []
    market_ext: Dict[str, Dict[str, Any]] = {}

    for d in dates:
        rows = [r for r in panel[d].values() if r["ready"]]
        total_amt = sum(float(r.get("amount_yi") or 0.0) for r in rows)
        pool_amt_hist.append(total_amt)
        sec_amt: Dict[str, float] = {}
        for r in rows:
            sec = r["sector"]
            sec_amt[sec] = sec_amt.get(sec, 0.0) + float(r.get("amount_yi") or 0.0)

        sec_crowd_today: Dict[str, float] = {}
        for sec, a in sec_amt.items():
            share = a / total_amt if total_amt > 1e-6 else 0.0
            hist = sector_share_hist.setdefault(sec, [])
            hist.append(share)
            win = hist[-250:]
            if len(win) >= 60:
                pct = sum(1 for x in win if x <= share) / len(win) * 100.0
            else:
                pct = 50.0
            sec_crowd_today[sec] = round(pct, 1)

        for r in rows:
            r["sector_crowd_pct"] = sec_crowd_today.get(r["sector"], 50.0)

        # Style & volume gate metrics (strictly causal)
        kc = idx_panel["000688"].get(d, {}).get("close")
        csi = idx_panel["000300"].get(d, {}).get("close")
        tech_above_ma20 = True
        if kc and csi and csi > 0:
            ratio = kc / csi
            style_ratio_hist.append(ratio)
            if len(style_ratio_hist) >= 20:
                tech_above_ma20 = ratio >= (sum(style_ratio_hist[-20:]) / 20.0)
        pool_vol_ok = True
        if len(pool_amt_hist) >= 20:
            m20_pool = sum(pool_amt_hist[-20:]) / 20.0
            m5_pool = sum(pool_amt_hist[-5:]) / 5.0
            if m20_pool > 0:
                pool_vol_ok = (m5_pool / m20_pool) >= 0.80
        market_ext[d] = {
            "tech_above_ma20": tech_above_ma20,
            "pool_vol_ok": pool_vol_ok,
        }
    return market_ext


def audit_jgg_ic(
    splits: Dict[str, List[str]],
    panel: Dict[str, Dict[str, Dict[str, Any]]],
    only_s34: bool = False,
) -> Dict[str, Any]:
    factors = [
        ("amt_cv_20d", "方正·20日成交稳定性(CV)"),
        ("shrink_5_20", "开源/方正·5/20日缩量回踩比"),
        ("corr_close_amt_20d", "开源·20日价量相关性"),
        ("sector_crowd_pct", "广发/兴业·赛道拥挤度分位"),
    ]
    out: Dict[str, Any] = {}
    for f, label in factors:
        res: Dict[str, Any] = {"label": label}
        for sp_name in ("full", "train", "valid", "oos", "post_freeze"):
            sp_dates = splits.get(sp_name) or []
            ics: List[float] = []
            spreads: List[float] = []
            for d in sp_dates:
                rows = [
                    r for r in panel[d].values()
                    if r["ready"]
                    and r.get(f) is not None
                    and r.get("fwd_open_20") is not None
                    and (not only_s34 or r["regime"] in ("S3", "S4"))
                ]
                min_n = 10 if only_s34 else 20
                if len(rows) < min_n:
                    continue
                xs = [float(r[f]) for r in rows]
                ys = [float(r["fwd_open_20"]) for r in rows]
                ic = spearman_ic(xs, ys)
                if ic is not None:
                    ics.append(ic)
                order = sorted(range(len(rows)), key=lambda k: xs[k])
                k = max(2, len(rows) // 5)
                q1 = sum(ys[idx] for idx in order[:k]) / k
                q5 = sum(ys[idx] for idx in order[-k:]) / k
                spreads.append(q5 - q1)
            nd = len(ics)
            if nd >= 10:
                m = sum(ics) / nd
                sd = statistics.stdev(ics)
                icir = (m / sd) * math.sqrt(252.0) if sd > 1e-9 else 0.0
                t_nw = (m / (sd / math.sqrt(nd))) / math.sqrt(20.0) if sd > 1e-9 else 0.0
                res[sp_name] = {
                    "days": nd,
                    "mean_ic": round(m, 4),
                    "icir_ann": round(icir, 2),
                    "t_nw_approx": round(t_nw, 2),
                    "q5_minus_q1_pct": round(sum(spreads) / len(spreads), 2),
                }
            else:
                res[sp_name] = {"days": nd, "mean_ic": None}
        out[f] = res

    # Binary factor event audit: unfilled_gap_20d
    gap_res: Dict[str, Any] = {"label": "天风/东北·放量跳空未补缺口(PEAD)"}
    for sp_name in ("full", "train", "valid", "oos"):
        sp_dates = splits.get(sp_name) or []
        g_rets: List[float] = []
        ng_rets: List[float] = []
        for d in sp_dates:
            rows = [
                r for r in panel[d].values()
                if r["ready"] and r.get("fwd_open_20") is not None and (not only_s34 or r["regime"] in ("S3", "S4"))
            ]
            gs = [float(r["fwd_open_20"]) for r in rows if r.get("unfilled_gap_20d") == 1.0]
            ngs = [float(r["fwd_open_20"]) for r in rows if r.get("unfilled_gap_20d") != 1.0]
            if gs and ngs:
                g_rets.append(sum(gs) / len(gs))
                ng_rets.append(sum(ngs) / len(ngs))
        if g_rets:
            gap_res[sp_name] = {
                "active_days": len(g_rets),
                "gap_avg_20d_pct": round(sum(g_rets) / len(g_rets), 2),
                "non_gap_avg_20d_pct": round(sum(ng_rets) / len(ng_rets), 2),
                "excess_pct": round((sum(g_rets) - sum(ng_rets)) / len(g_rets), 2),
            }
        else:
            gap_res[sp_name] = {"active_days": 0}
    out["unfilled_gap_20d"] = gap_res
    return out


def make_ablation_selectors(market_ext: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    """Build baseline V3.4 + 5 single-factor JGG ablations (each adds ONLY ONE broker-quant idea)."""

    def pick_inv_vol(cands: List[Dict[str, Any]], scores: Dict[str, float], gross_cap: float, crowd_halve: bool = False) -> Dict[str, float]:
        ordered = sorted([r for r in cands if r["code"] in scores], key=lambda r: -scores[r["code"]])
        picked: List[Dict[str, Any]] = []
        sec_cnt: Dict[str, int] = {}
        for r in ordered:
            sec = r["sector"]
            if sec_cnt.get(sec, 0) >= 2:
                continue
            picked.append(r)
            sec_cnt[sec] = sec_cnt.get(sec, 0) + 1
            if len(picked) >= 8:
                break
        if not picked:
            return {}
        raw_w = [1.0 / max(r.get("atr14_pct") or 3.5, 1.5) for r in picked]
        s = sum(raw_w)
        out = {}
        for r, w in zip(picked, raw_w):
            mult = 0.5 if (crowd_halve and (r.get("sector_crowd_pct") or 0) >= 90.0 and r["regime"] == "S4") else 1.0
            out[r["code"]] = (w / s) * gross_cap * mult
        return out

    def base_gate(d: str, idx_panel: Dict[str, Dict[str, Dict[str, Any]]]) -> float:
        csi_up = bool(idx_panel["000300"].get(d, {}).get("above_ma60"))
        kc_up = bool(idx_panel["000688"].get(d, {}).get("above_ma60"))
        return 1.0 if (csi_up or kc_up) else 0.35

    base_weights = {
        "bias_ma20_z": (0.40, False),
        "vol20_ann_pct": (0.25, False),
        "rs20_kc50_pct": (0.20, False),
        "rs60_kc50_pct": (0.15, True),
    }

    def make_variant(
        extra_weights: Optional[Dict[str, Tuple[float, bool]]] = None,
        crowd_filter: bool = False,
        crowd_halve: bool = False,
        style_gate: bool = False,
        gap_boost: float = 0.0,
    ):
        def sel(d: str, _i: int, _dates: List[str], panel: Dict[str, Dict[str, Dict[str, Any]]], idx_panel: Dict[str, Dict[str, Dict[str, Any]]]) -> Dict[str, float]:
            gross = base_gate(d, idx_panel)
            if style_gate:
                ext = market_ext.get(d, {})
                if gross >= 1.0 and (not ext.get("tech_above_ma20", True)) and (not ext.get("pool_vol_ok", True)):
                    gross = 0.55
            rows = [r for r in panel[d].values() if r["ready"] and (r.get("avg_amount_20d_yi") or 0) >= 1.5]
            cands = [r for r in rows if r["engine"] in ("overseas", "domestic", "resource") and r["regime"] in ("S3", "S4")]
            if crowd_filter:
                cands = [r for r in cands if not ((r.get("sector_crowd_pct") or 0) >= 90.0 and r["regime"] == "S4")]
            if not cands:
                return {}
            w = extra_weights if extra_weights else base_weights
            scores = score_cross_section(cands, w)
            if gap_boost > 0:
                for r in cands:
                    if r["code"] in scores and r.get("unfilled_gap_20d") == 1.0:
                        scores[r["code"]] += gap_boost
            return pick_inv_vol(cands, scores, gross, crowd_halve=crowd_halve)
        return sel

    return {
        "Baseline_V3.4_TP": make_variant(),
        "JGG1_Crowd_Filter_S4": make_variant(crowd_filter=True),
        "JGG1b_Crowd_Halve_S4": make_variant(crowd_halve=True),
        "JGG2a_AmtCV_Stability": make_variant(extra_weights={
            "bias_ma20_z": (0.35, False), "vol20_ann_pct": (0.20, False),
            "rs20_kc50_pct": (0.15, False), "rs60_kc50_pct": (0.15, True),
            "amt_cv_20d": (0.15, False),
        }),
        "JGG2b_Shrink_Pullback": make_variant(extra_weights={
            "bias_ma20_z": (0.35, False), "vol20_ann_pct": (0.20, False),
            "rs20_kc50_pct": (0.15, False), "rs60_kc50_pct": (0.15, True),
            "shrink_5_20": (0.15, False),
        }),
        "JGG3_PriceVol_Corr": make_variant(extra_weights={
            "bias_ma20_z": (0.35, False), "vol20_ann_pct": (0.20, False),
            "rs20_kc50_pct": (0.15, False), "rs60_kc50_pct": (0.15, True),
            "corr_close_amt_20d": (0.15, False),
        }),
        "JGG4_PEAD_Gap_Boost": make_variant(gap_boost=12.0),
        "JGG5_TechStyle_VolGate": make_variant(style_gate=True),
    }


def load_control_pool_cached(base_codes: set[str]) -> Tuple[Dict[str, Dict[str, Any]], Dict[str, List[Dict[str, Any]]]]:
    """纯本地加载已缓存的 117 只未入选同行对照股（零联网）。"""
    dyn_path = STATIC_DIR / "dynamic_universe.json"
    # Map code -> board/engine if known, else default domestic/overseas from prefix/cache
    meta_by_code: Dict[str, Dict[str, Any]] = {}
    if dyn_path.exists():
        dyn = json.loads(dyn_path.read_text(encoding="utf-8"))
        for c in dyn.get("challengers", []):
            meta_by_code[str(c["code"])] = {"sector": c.get("board_name", "同行对照"), "engine": c.get("engine", "domestic")}

    stocks: Dict[str, Dict[str, Any]] = {}
    bars_map: Dict[str, List[Dict[str, Any]]] = {}
    for p in sorted(CONTROL_CACHE_DIR.glob("*.json")):
        code = p.stem
        if code in base_codes:
            continue
        try:
            bars = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        if len(bars) < 120:
            continue
        info = meta_by_code.get(code, {})
        # 若未在 challengers 中，按板块代码段做弱分散桶避免 117 只全部挤在单一 "同行对照" 触发 max_per_sector=2 仅买 2 只
        sec = info.get("sector") or f"同行组_{code[:3]}"
        stocks[code] = {
            "code": code,
            "name": code,
            "sector": sec,
            "engine": info.get("engine", "domestic"),
            "tier": "core",
        }
        bars_map[code] = bars
    return stocks, bars_map


def run_suite(
    label: str,
    stocks: Dict[str, Dict[str, Any]],
    stock_bars: Dict[str, List[Dict[str, Any]]],
    idx_bars: Dict[str, List[Dict[str, Any]]],
) -> Dict[str, Any]:
    dates, panel, idx_panel = precompute_panel(stocks, stock_bars, idx_bars)
    market_ext = enrich_jgg_factors(dates, panel, stock_bars, idx_panel)
    splits = split_dates(dates)
    full_dates = splits["full"]

    csi_nav = [(d, idx_panel["000300"][d]["close"]) for d in full_dates if d in idx_panel["000300"]]
    ew_nav: List[Tuple[str, float]] = []
    v = 1.0
    for d in full_dates:
        rs = [r["day_ret"] for r in panel[d].values() if r["ready"]]
        v *= (1.0 + (sum(rs) / len(rs) if rs else 0.0))
        ew_nav.append((d, v))

    ic_all = audit_jgg_ic(splits, panel, only_s34=False)
    ic_s34 = audit_jgg_ic(splits, panel, only_s34=True)

    selectors = make_ablation_selectors(market_ext)
    backtests: Dict[str, Any] = {}
    for sname, sfn in selectors.items():
        sim = simulate_portfolio(full_dates, panel, idx_panel, sfn, rebalance_every=20)
        backtests[sname] = {
            "turnover_ann": sim["turnover_ann"],
            "total_trades": sim["total_trades"],
            **{sp: eval_nav_metrics(sim["nav"], csi_nav, ew_nav, splits[sp]) for sp in ("full", "train", "valid", "oos", "post_freeze") if splits.get(sp)},
        }
    return {"label": label, "stocks": len(stock_bars), "days": len(full_dates), "ic_all": ic_all, "ic_s34": ic_s34, "backtests": backtests}


def main() -> int:
    stocks, _ = load_universe()
    stock_bars, idx_bars = load_all_klines(stocks, refresh=False)
    c2c_res = run_suite("C2C_116_Pool", stocks, stock_bars, idx_bars)

    ctrl_stocks, ctrl_bars = load_control_pool_cached(set(stocks.keys()))
    ctrl_res = run_suite("Control_117_Peers", ctrl_stocks, ctrl_bars, idx_bars)

    report = {
        "_meta": {
            "experiment_id": "EXP-05",
            "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
            "description": "券商金工 5 大免费日频因子在 C2C 116 池 + 117 只未入选同行池的双池单因子消融证伪实验",
            "freeze_date": FREEZE_DATE,
            "execution_assumptions": "次日开盘成交(零前视) · T+1 · 涨跌停锁定 · 双边0.31%费率 · 20日调仓",
        },
        "c2c_116": c2c_res,
        "control_117": ctrl_res,
    }
    OUT_JSON.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("\n================ EXP-05-A：单因子 20 日秩 IC 体检（C2C 116 池 · 全部 vs S3/S4 主升段）================")
    for f, info in c2c_res["ic_all"].items():
        if f == "unfilled_gap_20d":
            a = info.get("full", {})
            s = c2c_res["ic_s34"][f].get("full", {})
            print(f"  {info['label']:24s} | 全池缺口超额={a.get('excess_pct')}% (n={a.get('active_days')}d) | S3/S4缺口超额={s.get('excess_pct')}% (n={s.get('active_days')}d)")
        else:
            af, ao = info.get("full", {}), info.get("oos", {})
            sf, so = c2c_res["ic_s34"][f].get("full", {}), c2c_res["ic_s34"][f].get("oos", {})
            print(f"  {info['label']:24s} | 全池IC={af.get('mean_ic')} (ICIR {af.get('icir_ann')}, OOS {ao.get('mean_ic')}) | S3/S4 IC={sf.get('mean_ic')} (ICIR {sf.get('icir_ann')}, OOS {so.get('mean_ic')})")

    print("\n================ EXP-05-B：单因子消融净值对比（C2C 116 池）================")
    for name, b in c2c_res["backtests"].items():
        f, o, p = b["full"], b["oos"], b["post_freeze"]
        print(f"  {name:24s} | Full={f['total_ret_pct']:+6.1f}% (Sh {f['sharpe']:+.2f}, DD {f['max_dd_pct']:5.1f}%) | OOS={o['total_ret_pct']:+6.1f}% (Sh {o['sharpe']:+.2f}) | Post0904={p['total_ret_pct']:+5.1f}% (DD {p['max_dd_pct']:5.1f}%) | Turn={b['turnover_ann']:4.1f}x")

    print("\n================ EXP-05-C：单因子消融净值对比（117 只未入选同行对照池）================")
    for name, b in ctrl_res["backtests"].items():
        f, o, p = b["full"], b["oos"], b["post_freeze"]
        print(f"  {name:24s} | Full={f['total_ret_pct']:+6.1f}% (Sh {f['sharpe']:+.2f}, DD {f['max_dd_pct']:5.1f}%) | OOS={o['total_ret_pct']:+6.1f}% (Sh {o['sharpe']:+.2f}) | Post0904={p['total_ret_pct']:+5.1f}% (DD {p['max_dd_pct']:5.1f}%) | Turn={b['turnover_ann']:4.1f}x")

    print(f"\n✅ EXP-05 报告已写出：{OUT_JSON}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
