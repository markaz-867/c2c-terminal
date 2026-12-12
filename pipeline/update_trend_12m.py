#!/usr/bin/env python3
"""Aggregate real daily index K-lines into a backward-compatible monthly trend JSON."""
from __future__ import annotations

import argparse
import datetime as dt
import json
import tempfile
from pathlib import Path
from typing import Any, Dict, Iterable, List, Tuple

try:
    from fetch_daily_live import http_get_bytes, exchange_prefix, TENCENT_QFQ_KLINE, EASTMONEY_QFQ_KLINE
except ImportError:  # direct import from another working directory
    from pipeline.fetch_daily_live import http_get_bytes, exchange_prefix, TENCENT_QFQ_KLINE, EASTMONEY_QFQ_KLINE

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public/data/static/trend_12m.json"
INDEXES = {"000001": "上证指数", "399006": "创业板指", "000688": "科创50"}


def parse_tencent(payload: bytes) -> List[Tuple[str, float]]:
    data = json.loads(payload.decode("utf-8")); out = []
    for item in data.get("data", {}).values():
        for key in ("qfqday", "day"):
            for bar in item.get(key, []) if isinstance(item, dict) else []:
                if len(bar) >= 3:
                    try: out.append((str(bar[0]), float(bar[2])))
                    except (TypeError, ValueError): pass
            if out: return out
    return out


def parse_eastmoney(payload: bytes) -> List[Tuple[str, float]]:
    data = json.loads(payload.decode("utf-8")); klines = data.get("data", {}).get("klines", []) if data.get("data") else []
    out = []
    for line in klines:
        parts = str(line).split(",")
        if len(parts) >= 3:
            try: out.append((parts[0], float(parts[2])))
            except (TypeError, ValueError): pass
    return out


def fetch_index(code: str, limit: int = 450) -> List[Tuple[str, float]]:
    symbol = exchange_prefix(code, is_index=True)
    try:
        out = parse_tencent(http_get_bytes(TENCENT_QFQ_KLINE.format(sym=symbol).replace("800", str(limit))))
        if out: return out
    except Exception:
        pass
    secid = ("1." if code.startswith(("0", "3")) and code == "000001" else "0.") + code
    if code == "399006": secid = "0.399006"
    if code == "000688": secid = "1.000688"
    return parse_eastmoney(http_get_bytes(EASTMONEY_QFQ_KLINE.format(secid=secid).replace("800", str(limit))))


def month_ends(bars: Iterable[Tuple[str, float]]) -> Dict[str, float]:
    grouped: Dict[str, Tuple[str, float]] = {}
    for date, close in sorted(bars, key=lambda x: x[0]):
        month = date[:7]
        if len(date) >= 10: grouped[month] = (date, float(close))
    return {month: value for month, (_, value) in grouped.items()}


def build_trend(series: Dict[str, Dict[str, float]], count: int = 13) -> Dict[str, Any]:
    all_months = sorted(set().union(*(set(x) for x in series.values())))
    window_months = all_months[-count:]
    if len(window_months) < 2:
        raise RuntimeError("有效月份不足 2 个，无法计算月度趋势")
    base_month = window_months[0]
    out_months = window_months[1:]
    normalized: Dict[str, List[Any]] = {}
    changes: Dict[str, List[Any]] = {}
    raw: Dict[str, List[Any]] = {}
    for name, values in series.items():
        base = values.get(base_month)
        prev = base
        norm_list: List[Any] = []
        chg_list: List[Any] = []
        raw_list: List[Any] = []
        for m in out_months:
            v = values.get(m)
            norm_list.append(round(v / base * 100, 2) if (v is not None and base not in (None, 0)) else None)
            chg_list.append(round((v / prev - 1) * 100, 2) if (v is not None and prev not in (None, 0)) else None)
            raw_list.append(round(v, 4) if v is not None else None)
            if v is not None:
                prev = v
        normalized[name] = norm_list
        changes[name] = chg_list
        raw[name] = raw_list
    return {
        "_meta": {
            "state": "C",
            "source": "腾讯/东财日K月末最后交易日真实收盘价聚合（0 误差，已替换原 SVG 坐标还原）",
            "window": f"{out_months[0]}..{out_months[-1]}",
            "base": f"{base_month} = 100",
        },
        "months": out_months,
        "normalized": normalized,
        "monthly_chg_pct": changes,
        "raw_close": raw,
    }


def self_test() -> None:
    bars = [("2025-01-03", 10), ("2025-01-31", 12), ("2025-02-03", 13), ("2025-02-28", 15), ("2025-03-31", 12)]
    result = build_trend({"测试": month_ends(bars)})
    assert result["months"] == ["2025-02", "2025-03"]
    assert result["_meta"]["base"] == "2025-01 = 100"
    assert result["normalized"]["测试"] == [125.0, 100.0]
    assert result["monthly_chg_pct"]["测试"] == [25.0, -20.0]
    assert set(("_meta", "months", "normalized", "monthly_chg_pct", "raw_close")) <= set(result)
    print("update_trend_12m self-test: PASS")


def main() -> int:
    parser = argparse.ArgumentParser(); parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test: self_test(); return 0
    series = {name: month_ends(fetch_index(code)) for code, name in INDEXES.items()}
    if any(len(x) < 13 for x in series.values()): raise RuntimeError("指数日K不足 13 个自然月，拒绝覆盖趋势文件")
    OUT.write_text(json.dumps(build_trend(series), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"update_trend_12m: wrote {OUT}"); return 0


if __name__ == "__main__": raise SystemExit(main())
