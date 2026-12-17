#!/usr/bin/env python3
"""L1 财报日 -> A 股赛道等权前复权 CAR 事件研究 + 客观背离拆解（零第三方依赖）。"""
from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import json
import math
import random
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    from fetch_daily_live import (
        EASTMONEY_QFQ_KLINE,
        TENCENT_QFQ_KLINE,
        exchange_prefix,
        http_get_bytes,
    )
except ImportError:
    from pipeline.fetch_daily_live import (
        EASTMONEY_QFQ_KLINE,
        TENCENT_QFQ_KLINE,
        exchange_prefix,
        http_get_bytes,
    )

ROOT = Path(__file__).resolve().parent.parent
STATIC = ROOT / "public/data/static"
SNAPSHOT_DIR = ROOT / "public/data/snapshots"
EVENTS = STATIC / "l1_earnings_events.json"
OUT = STATIC / "event_study_car.json"
BENCHMARK_BY_SECTOR = {"上游小金属材料": ("000300", "000300 沪深300")}
DEFAULT_BENCHMARK = ("000688", "000688 科创50")


def finite(v: Any) -> Optional[float]:
    try:
        x = float(v)
        return x if math.isfinite(x) else None
    except (TypeError, ValueError):
        return None


def align_date(target: str, dates: List[str]) -> Optional[int]:
    for i, date in enumerate(dates):
        if date >= target:
            return i
    return None


def cumulative_return(values: List[float], start: int, end: int) -> Optional[float]:
    if end >= len(values) or start < 0 or values[start] in (None, 0):
        return None
    return (values[end] / values[start] - 1.0) * 100.0


def student_t_two_sided_p(t_stat: float, df: int) -> float:
    """用复合 Simpson 积分计算标准 Student-t 双侧 p 值。"""
    if df <= 0 or not math.isfinite(t_stat):
        return 1.0
    x = abs(t_stat)
    if x > 50.0:
        return 0.0
    if x == 0.0:
        return 1.0
    steps = 4000
    h = x / steps
    log_norm = math.lgamma((df + 1) / 2.0) - 0.5 * math.log(df * math.pi) - math.lgamma(df / 2.0)

    def density(z: float) -> float:
        return math.exp(log_norm - ((df + 1) / 2.0) * math.log1p(z * z / df))

    total = density(0.0) + density(x)
    total += 4.0 * sum(density(i * h) for i in range(1, steps, 2))
    total += 2.0 * sum(density(i * h) for i in range(2, steps, 2))
    integral = total * h / 3.0
    return max(0.0, min(1.0, 2.0 * (0.5 - integral)))


def car_for_event(sector: List[float], benchmark: List[float], t0: int, horizon: int) -> Optional[float]:
    left = cumulative_return(sector, t0, t0 + horizon)
    right = cumulative_return(benchmark, t0, t0 + horizon)
    return None if left is None or right is None else left - right


def stats(values: List[float]) -> Dict[str, Any]:
    clean = sorted(v for v in values if v is not None and math.isfinite(v))
    n = len(clean)
    median = None if not clean else (
        clean[n // 2] if n % 2 else (clean[n // 2 - 1] + clean[n // 2]) / 2.0
    )
    avg = sum(clean) / n if n else None
    sd = math.sqrt(sum((v - avg) ** 2 for v in clean) / (n - 1)) if n >= 2 else None
    t_stat = avg / (sd / math.sqrt(n)) if avg is not None and sd not in (None, 0) and n >= 2 else None
    p_value = student_t_two_sided_p(t_stat, n - 1) if t_stat is not None else None
    bootstrap: List[float] = []
    if clean:
        rng = random.Random(42)
        for _ in range(1000):
            sample = [clean[rng.randrange(n)] for _ in range(n)]
            bootstrap.append(sum(sample) / n)
        bootstrap.sort()
    low = bootstrap[int(0.025 * len(bootstrap))] if bootstrap else None
    high = bootstrap[int(0.975 * len(bootstrap)) - 1] if bootstrap else None
    return {
        "mean_car_pct": round(sum(clean) / n, 2) if n else None,
        "median_car_pct": round(median, 2) if median is not None else None,
        "win_rate_pct": round(sum(v > 0 for v in clean) / n * 100.0, 1) if n else None,
        "n": n,
        "df": n - 1 if n else None,
        "sample_sufficient": n >= 10,
        "t_stat": round(t_stat, 4) if t_stat is not None else None,
        "p_value": round(p_value, 4) if p_value is not None else None,
        "ci95_low": round(low, 4) if low is not None else None,
        "ci95_high": round(high, 4) if high is not None else None,
        "significant_05": bool(n >= 10 and p_value is not None and p_value < 0.05 and low is not None and high is not None and (low > 0 or high < 0)),
        "note": "" if n >= 10 else "样本积累中（n<10），暂不下统计结论",
    }


def buy_and_hold_window_return(
    constituent_maps: List[Dict[str, float]], d0: str, d1: str
) -> Optional[float]:
    returns: List[float] = []
    for prices in constituent_maps:
        p0, p1 = finite(prices.get(d0)), finite(prices.get(d1))
        if p0 is not None and p1 is not None and p0 > 0:
            returns.append((p1 / p0 - 1.0) * 100.0)
    return sum(returns) / len(returns) if returns else None


def _placebo_fields(
    observed_mean: Optional[float], n: int, population: List[float], seed_h: int
) -> Dict[str, Any]:
    if observed_mean is None or not population or n <= 0:
        return {"placebo_mean_car_pct": None, "excess_over_placebo_pct": None, "placebo_p_value": None}
    rng = random.Random(2026 + seed_h)
    placebo_mean = sum(population) / len(population)
    simulated: List[float] = []
    for _ in range(1000):
        sample = [population[rng.randrange(len(population))] for _ in range(n)]
        simulated.append(sum(sample) / n)
    distance = abs(observed_mean - placebo_mean)
    p_value = sum(abs(v - placebo_mean) >= distance for v in simulated) / len(simulated)
    return {
        "placebo_mean_car_pct": round(placebo_mean, 2),
        "excess_over_placebo_pct": round(observed_mean - placebo_mean, 2),
        "placebo_p_value": round(p_value, 4),
    }


def _apply_multiple_testing(matrices: Dict[str, Any]) -> None:
    for group in ("season_clustered", "all_events", "capex_up", "nvda_only"):
        for window in ("window_0_1", "window_0_5", "window_0_20"):
            rows = [(sector, matrix[group][window]) for sector, matrix in matrices.items()
                    if matrix[group][window].get("p_value") is not None]
            m = len(rows)
            if not m:
                continue
            for _, row in rows:
                row["p_bonf"] = round(min(1.0, row["p_value"] * m), 4)
                row["significant_bonf_05"] = bool(row["n"] >= 10 and row["p_bonf"] < 0.05)
            ordered = sorted(rows, key=lambda item: item[1]["p_value"])
            q_values = [min(1.0, row["p_value"] * m / (i + 1)) for i, (_, row) in enumerate(ordered)]
            for i in range(m - 2, -1, -1):
                q_values[i] = min(q_values[i], q_values[i + 1])
            for (_, row), q in zip(ordered, q_values):
                row["p_bh"] = round(q, 4)
                row["significant_fdr_05"] = bool(row["n"] >= 10 and row["p_bh"] < 0.05)


def parse_tencent(payload: bytes) -> List[Tuple[str, float]]:
    data = json.loads(payload.decode("utf-8"))
    out: List[Tuple[str, float]] = []
    for item in data.get("data", {}).values():
        if not isinstance(item, dict):
            continue
        for key in ("qfqday", "day"):
            bars = item.get(key, [])
            if bars:
                for bar in bars:
                    if len(bar) >= 3:
                        val = finite(bar[2])
                        if val is not None:
                            out.append((str(bar[0]), val))
                return out
    return out


def parse_eastmoney(payload: bytes) -> List[Tuple[str, float]]:
    data = json.loads(payload.decode("utf-8"))
    klines = data.get("data", {}).get("klines", []) if data.get("data") else []
    out: List[Tuple[str, float]] = []
    for line in klines:
        parts = str(line).split(",")
        if len(parts) >= 3:
            val = finite(parts[2])
            if val is not None:
                out.append((parts[0], val))
    return out


def eastmoney_secid(code: str, is_index: bool = False) -> str:
    if is_index:
        return f"1.{code}" if code in ("000001", "000688", "000300") else f"0.{code}"
    return f"1.{code}" if code.startswith(("6", "5", "9")) else f"0.{code}"


def fetch_kline(
    code: str,
    cache_dir: Path,
    memory: Dict[str, List[Tuple[str, float]]],
    is_index: bool = False,
) -> List[Tuple[str, float]]:
    key = f"{'idx_' if is_index else ''}{code}"
    if key in memory:
        return memory[key]
    cache_dir.mkdir(parents=True, exist_ok=True)
    path = cache_dir / f"{key}.json"
    if path.exists():
        bars = [(str(a), float(b)) for a, b in json.loads(path.read_text(encoding="utf-8"))]
        memory[key] = bars
        return bars

    symbol = exchange_prefix(code, is_index=is_index)
    bars: List[Tuple[str, float]] = []
    try:
        url = TENCENT_QFQ_KLINE.format(sym=symbol)
        bars = parse_tencent(http_get_bytes(url, timeout=15))
    except Exception:
        bars = []

    if not bars:
        try:
            secid = eastmoney_secid(code, is_index=is_index)
            url = EASTMONEY_QFQ_KLINE.format(secid=secid)
            bars = parse_eastmoney(http_get_bytes(url, timeout=15))
        except Exception:
            bars = []

    time.sleep(0.15)
    if bars:
        path.write_text(json.dumps(bars), encoding="utf-8")
    memory[key] = bars
    return bars


def build_equal_weight_index(
    constituent_bars: List[List[Tuple[str, float]]],
    dates: List[str],
) -> List[float]:
    """根据成分股日 K 构建等权净值序列（容忍次新股晚上市，按当日可用成分平均日收益连乘）。"""
    maps = [dict(bars) for bars in constituent_bars if bars]
    if not maps or not dates:
        return []
    index_vals = [100.0]
    for i in range(1, len(dates)):
        d_prev, d_curr = dates[i - 1], dates[i]
        rets: List[float] = []
        for m in maps:
            p0, p1 = m.get(d_prev), m.get(d_curr)
            if p0 is not None and p1 is not None and p0 > 0:
                rets.append(p1 / p0 - 1.0)
        avg_ret = sum(rets) / len(rets) if rets else 0.0
        index_vals.append(index_vals[-1] * (1.0 + avg_ret))
    return index_vals


def snapshot_universe() -> Tuple[Dict[str, Any], Dict[str, List[str]]]:
    index = json.loads((SNAPSHOT_DIR / "index.json").read_text(encoding="utf-8"))
    latest = index["latest"]
    snap = json.loads((SNAPSHOT_DIR / f"{latest}.json").read_text(encoding="utf-8"))
    groups: Dict[str, List[str]] = {}
    for row in snap.get("stocks", []):
        if row.get("code") and row.get("sector"):
            groups.setdefault(str(row["sector"]), []).append(str(row["code"]))
    for row in snap.get("metal", {}).get("stocks", []):
        if row.get("code"):
            groups.setdefault("上游小金属材料", []).append(str(row["code"]))
    # L3 主线应用补充（与快照 l3.apps 名称精确对齐）
    core_l3 = ("AI 办公与通用软件", "工业软件与政企", "金融 IT 与投研")
    for row in snap.get("l3", {}).get("stocks", []):
        app = row.get("app")
        if row.get("code") and app in core_l3:
            groups.setdefault(f"L3·{app}", []).append(str(row["code"]))
    return snap, {k: list(dict.fromkeys(v)) for k, v in groups.items()}


def run_event_study(
    events: List[Dict[str, Any]],
    sector_baskets: Dict[str, List[List[Tuple[str, float]]]],
    benchmark: Any,
) -> Dict[str, Any]:
    if isinstance(benchmark, dict):
        benchmarks_by_code = benchmark
    else:
        benchmarks_by_code = {DEFAULT_BENCHMARK[0]: benchmark}
    matrices: Dict[str, Any] = {}
    for sector, constituent_bars in sector_baskets.items():
        benchmark_code, benchmark_name = BENCHMARK_BY_SECTOR.get(sector, DEFAULT_BENCHMARK)
        bench_map = dict(benchmarks_by_code.get(benchmark_code, benchmarks_by_code.get(DEFAULT_BENCHMARK[0], [])))
        dates = sorted(bench_map.keys())
        if not dates:
            continue
        constituent_maps = [dict(bars) for bars in constituent_bars if bars]
        event_positions: List[int] = []
        groups: Dict[str, Dict[str, List[float]]] = {
            "all_events": {"0_1": [], "0_5": [], "0_20": []},
            "capex_up": {"0_1": [], "0_5": [], "0_20": []},
            "nvda_only": {"0_1": [], "0_5": [], "0_20": []},
            "season_clustered": {"0_1": [], "0_5": [], "0_20": []},
        }
        seasonal: Dict[str, Dict[str, List[float]]] = {}
        for event in events:
            pos = align_date(str(event.get("a_share_t0_date")), dates)
            if pos is None:
                continue
            event_positions.append(pos)
            keys = ["all_events"]
            if event.get("capex_signal") == "up":
                keys.append("capex_up")
            if event.get("company") == "NVDA":
                keys.append("nvda_only")
            season = str(event.get("season") or event.get("us_release_date", "")[:7])
            seasonal.setdefault(season, {"0_1": [], "0_5": [], "0_20": []})
            for group in keys:
                for h, key in ((1, "0_1"), (5, "0_5"), (20, "0_20")):
                    if pos + h >= len(dates):
                        continue
                    stock_ret = buy_and_hold_window_return(constituent_maps, dates[pos], dates[pos + h])
                    bench_ret = cumulative_return([bench_map[d] for d in dates], pos, pos + h)
                    val = stock_ret - bench_ret if stock_ret is not None and bench_ret is not None else None
                    if val is not None:
                        groups[group][key].append(val)
                        if group == "all_events": seasonal[season][key].append(val)
        for key in ("0_1", "0_5", "0_20"):
            groups["season_clustered"][key] = [sum(vals) / len(vals) for vals in (x[key] for x in seasonal.values()) if vals]
        legal = {1: "0_1", 5: "0_5", 20: "0_20"}
        populations: Dict[int, List[float]] = {}
        excluded = set()
        for event_pos in event_positions:
            excluded.update(range(max(0, event_pos - 5), min(len(dates), event_pos + 21)))
        for h in legal:
            candidates = list(range(0, len(dates) - h))
            non_event = [i for i in candidates if i not in excluded]
            if len(non_event) < max(30, len(event_positions)):
                non_event = candidates
            for i in non_event:
                stock_ret = buy_and_hold_window_return(constituent_maps, dates[i], dates[i + h])
                bench_ret = cumulative_return([bench_map[d] for d in dates], i, i + h)
                if stock_ret is not None and bench_ret is not None:
                    populations[h] = populations.get(h, []) + [stock_ret - bench_ret]
        matrices[sector] = {}
        for group, windows in groups.items():
            matrices[sector][group] = {}
            for key, vals in windows.items():
                h = int(key.split("_")[-1])
                row = stats(vals)
                row["benchmark"] = benchmark_name
                row.update(_placebo_fields(row["mean_car_pct"], row["n"], populations.get(h, []), h))
                matrices[sector][group][f"window_{key}"] = row
    _apply_multiple_testing(matrices)
    return matrices


def median_val(vals: List[float]) -> Optional[float]:
    clean = sorted(vals)
    if not clean:
        return None
    n = len(clean)
    return round(clean[n // 2] if n % 2 else (clean[n // 2 - 1] + clean[n // 2]) / 2.0, 2)


def compute_divergence_summary(snap: Dict[str, Any]) -> Dict[str, Any]:
    """基于最新真实快照计算各赛道与科创50的客观背离对比（零编造字段）。"""
    kc50 = next((x for x in snap.get("indices", []) if str(x.get("code")) == "000688"), {})
    kc50_d60 = finite(kc50.get("d60_pct"))
    kc50_dd52 = finite(kc50.get("dd_hi52_pct"))

    regime_map = {
        str(r.get("name")): r
        for r in (snap.get("_derived", {}).get("sector_regimes") or [])
        if r.get("name")
    }

    buckets: Dict[str, Tuple[str, Dict[str, Dict[str, Any]]]] = {}
    for row in snap.get("stocks", []):
        sec = row.get("sector")
        code = row.get("code")
        if sec and code:
            buckets.setdefault(str(sec), ("L2", {}))[1][str(code)] = row
    metal_bucket: Dict[str, Dict[str, Any]] = {}
    for row in snap.get("metal", {}).get("stocks", []):
        if row.get("code"):
            metal_bucket[str(row["code"])] = row
    if metal_bucket:
        buckets["上游小金属材料"] = ("L2", metal_bucket)
    for row in snap.get("l3", {}).get("stocks", []):
        app = row.get("app")
        code = row.get("code")
        if app and code:
            buckets.setdefault(str(app), ("L3", {}))[1][str(code)] = row

    items: List[Dict[str, Any]] = []
    for name, (layer, code_map) in buckets.items():
        members = list(code_map.values())
        d60s = [v for r in members if (v := finite(r.get("d60_pct"))) is not None]
        dd52s = [v for r in members if (v := finite(r.get("dd_hi52_pct"))) is not None]
        pes = [v for r in members if (v := finite(r.get("pe_ttm"))) is not None and v > 0]
        rs20s = [v for r in members if (v := finite(r.get("rs20_kc50_pct"))) is not None]
        avg_d60 = round(sum(d60s) / len(d60s), 2) if d60s else None
        avg_dd52 = round(sum(dd52s) / len(dd52s), 2) if dd52s else None
        excess_d60 = round(avg_d60 - kc50_d60, 2) if (avg_d60 is not None and kc50_d60 is not None) else None
        avg_rs20 = round(sum(rs20s) / len(rs20s), 2) if rs20s else None
        reg_info = regime_map.get(name, {})

        if excess_d60 is None:
            tag = "样本口径待补齐"
        elif excess_d60 <= -10:
            tag = "显著跑输科创50（超额回撤深度背离）"
        elif excess_d60 < 0:
            tag = "随大盘回调并小幅跑输"
        elif avg_d60 is not None and avg_d60 < 0:
            tag = "绝对下跌但相对科创50抗跌"
        else:
            tag = "绝对与相对均占优"

        items.append({
            "sector": name,
            "layer": layer,
            "sample_size": len(members),
            "avg_d60_pct": avg_d60,
            "kc50_d60_pct": kc50_d60,
            "excess_d60_vs_kc50_pct": excess_d60,
            "avg_dd_hi52_pct": avg_dd52,
            "avg_rs20_kc50_pct": avg_rs20,
            "median_pe_ttm": median_val(pes),
            "regime": reg_info.get("regime"),
            "breadth_ma20_pct": reg_info.get("breadth_ma20_pct"),
            "divergence_label": tag,
        })

    items.sort(key=lambda x: (0 if x["layer"] == "L2" else 1, x["excess_d60_vs_kc50_pct"] if x["excess_d60_vs_kc50_pct"] is not None else 999))
    return {
        "asof_date": snap.get("_meta", {}).get("asof_date"),
        "kc50_d60_pct": kc50_d60,
        "kc50_dd_hi52_pct": kc50_dd52,
        "note": "对比各赛道 60 日均涨跌与科创 50 贝塔及中位 PE(TTM)，仅呈现客观量价拆解，不虚构基本面归因比例。",
        "items": items,
    }


def self_test() -> None:
    dates = [f"2025-01-{i:02d}" for i in range(1, 25)]
    benchmark = [(d, 100.0 + i) for i, d in enumerate(dates)]
    stock_a = [(d, 100.0 + 2.0 * i) for i, d in enumerate(dates)]
    stock_b = [(d, 50.0 + 1.0 * i) for i, d in enumerate(dates[5:], start=5)]  # 晚上市测试
    basket = build_equal_weight_index([stock_a, stock_b], dates)
    assert len(basket) == len(dates) and basket[-1] > basket[0]
    assert align_date("2025-01-02", dates) == 1
    assert align_date("2025-01-99", dates) is None
    one = car_for_event([v for _, v in stock_a], [v for _, v in benchmark], 1, 1)
    assert one is not None and round(one, 4) == round(((104.0 / 102.0) - (102.0 / 101.0)) * 100.0, 4)
    assert stats([1.0, 3.0, 2.0])["median_car_pct"] == 2.0
    assert stats([1.0])["sample_sufficient"] is False
    assert 0.0590 <= student_t_two_sided_p(2.1264, 10) <= 0.0598
    bh = buy_and_hold_window_return([{"d0": 100.0, "d1": 120.0}, {"d0": 50.0, "d1": 55.0}], "d0", "d1")
    assert bh is not None and round(bh, 4) == 15.0
    first = stats([1.0, 2.0, 3.0]); second = stats([1.0, 2.0, 3.0])
    assert first["t_stat"] == second["t_stat"] and first["ci95_low"] == second["ci95_low"] and "p_value" in first
    clustered = {"2024Q1": [1.0, 3.0], "2024Q2": [5.0]}
    assert [sum(v) / len(v) for v in clustered.values()] == [2.0, 5.0]
    assert eastmoney_secid("000688", is_index=True) == "1.000688"
    assert exchange_prefix("000688", is_index=True) == "sh000688"
    mini_dates = [f"2025-02-{i:02d}" for i in range(1, 35)]
    mini_events = [{"a_share_t0_date": mini_dates[2], "season": "2025Q1"}, {"a_share_t0_date": mini_dates[10], "season": "2025Q2"}]
    mini_bench = [(d, 100.0 + i) for i, d in enumerate(mini_dates)]
    mini_basket = {"测试赛道": [[(d, 100.0 + 2 * i) for i, d in enumerate(mini_dates)]]}
    mini = run_event_study(mini_events, mini_basket, mini_bench)
    cell = mini["测试赛道"]["all_events"]["window_0_1"]
    for field in ("df", "p_value", "p_bh", "p_bonf", "significant_fdr_05", "placebo_mean_car_pct", "excess_over_placebo_pct", "placebo_p_value", "benchmark"):
        assert field in cell
    assert cell["p_bh"] >= cell["p_value"] and cell["p_bonf"] >= cell["p_bh"]
    print("compute_event_study self-test: PASS")


def main() -> int:
    parser = argparse.ArgumentParser(description="L1 美股财报日 -> A 股赛道 CAR 事件研究")
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--cache-dir", default=str(ROOT / ".cache/event_study"))
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return 0

    events = json.loads(EVENTS.read_text(encoding="utf-8"))
    snap, universe = snapshot_universe()
    cache = Path(args.cache_dir)
    memory: Dict[str, List[Tuple[str, float]]] = {}

    benchmarks_by_code = {
        code: fetch_kline(code, cache, memory, is_index=True)
        for code in ("000688", "000300")
    }
    if any(len(bars) < 100 for bars in benchmarks_by_code.values()):
        raise RuntimeError("基准科创50(000688)或沪深300(000300)日K不足")

    all_codes = sorted({c for codes in universe.values() for c in codes})
    print(f"拉取 {len(all_codes)} 只唯一成分股前复权日K（3线程温和节流 + 缓存复用）...")
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        futs = {pool.submit(fetch_kline, code, cache, memory, False): code for code in all_codes}
        for fut in concurrent.futures.as_completed(futs):
            _ = fut.result()

    sector_baskets: Dict[str, List[List[Tuple[str, float]]]] = {}
    sector_coverage: Dict[str, Dict[str, int]] = {}
    for sector, codes in universe.items():
        bars_list = [memory.get(c, []) for c in codes if len(memory.get(c, [])) >= 20]
        if bars_list:
            sector_baskets[sector] = bars_list
            sector_coverage[sector] = {"fetched": len(bars_list), "total": len(codes)}

    matrices = run_event_study(events, sector_baskets, benchmarks_by_code)
    divergence = compute_divergence_summary(snap)
    payload = {
        "_meta": {
            "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
            "source": "腾讯/东财前复权日K买入持有等权赛道篮子，周期股对标沪深300，其余对标科创50，零编造",
            "benchmark": "000688 科创50",
            "benchmarks": {"default": "000688 科创50", "上游小金属材料": "000300 沪深300"},
            "event_count": len(events),
            "effective_seasons": len({str(e.get("season")) for e in events if e.get("season")}),
            "signal_distribution": {s: sum(1 for e in events if e.get("capex_signal") == s) for s in ("up", "inline", "down")},
            "methodology": "精确 Student-t 分布 (df=n-1) + 跨赛道 BH-FDR / Bonferroni 多重检验校正 + 1,000 次非事件日安慰剂对照 + 窗口买入持有等权（消除日度再平衡溢价）+ 周期股对标沪深300",
            "cost_note": "信号超额收益（未扣交易佣金、印花税与滑点）",
            "bias_disclosure": "采用 2026 年现存成分回看 2024–2026，存在成分时点与幸存者偏差；下调样本为 0 无法检验下调冲击；统计结论以『按财报季独立窗口 + BH-FDR 多重检验 + 扣除安慰剂漂移』为准",
            "sector_coverage": sector_coverage,
        },
        "events": events,
        "matrices": matrices,
        "divergence_summary": divergence,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"compute_event_study: wrote {OUT} ({len(matrices)} sectors, {len(events)} events)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
