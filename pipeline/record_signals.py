#!/usr/bin/env python3
"""Append-only signal ledger and forward-return review (Python stdlib only)."""
from __future__ import annotations

import argparse
import copy
import datetime as dt
import json
import math
import tempfile
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

ROOT = Path(__file__).resolve().parent.parent
SNAPSHOT_DIR = ROOT / "public/data/snapshots"
STATIC_DIR = ROOT / "public/data/static"
SIGNAL_DIR = ROOT / "public/data/signals"
HISTORY = SIGNAL_DIR / "history.jsonl"
SUMMARY = SIGNAL_DIR / "backtest_summary.json"

REGIME_ACTION = {
    "S0": "仅观察，不新建仓", "S1": "纳入观察，防破位", "S2": "候选重点关注",
    "S3": "趋势持有 / 移动止盈跟踪", "S4": "不追高，警惕兑现风险",
}


def finite(v: Any) -> Optional[float]:
    try:
        x = float(v)
        return x if math.isfinite(x) else None
    except (TypeError, ValueError):
        return None


def rows(snap: Dict[str, Any]) -> Iterable[Dict[str, Any]]:
    """与前端 DecisionDeskSection.tsx 保持完全同构，仅纳入个股候选池（不含宽基指数与 ETF）。"""
    yield from snap.get("stocks", [])
    yield from snap.get("l3", {}).get("stocks", [])
    yield from snap.get("metal", {}).get("stocks", [])


def unique_rows(snap: Dict[str, Any]) -> List[Dict[str, Any]]:
    out: Dict[str, Dict[str, Any]] = {}
    for row in rows(snap):
        if row.get("code"):
            out[str(row["code"])] = row
    return list(out.values())


def sector_of(row: Dict[str, Any]) -> str:
    return str(row.get("sector") or ("上游小金属材料" if row.get("metal") else row.get("app") or row.get("group") or "未归属"))


def bottoming(row: Dict[str, Any]) -> bool:
    return (finite(row.get("up_lo52_pct")) is not None and finite(row.get("up_lo52_pct")) <= 15 and
            finite(row.get("days_no_new_low")) is not None and finite(row.get("days_no_new_low")) >= 10 and
            finite(row.get("vol_ratio_20_60")) is not None and finite(row.get("vol_ratio_20_60")) < .85)


def classify_regime(row: Dict[str, Any]) -> str:
    if ((finite(row.get("bias_ma20_z")) is not None and finite(row.get("bias_ma20_z")) >= 2) or
            (finite(row.get("w3_pos_pct")) is not None and finite(row.get("w3_pos_pct")) >= 90)):
        return "S4"
    if row.get("above_ma60") is True and finite(row.get("ma60_slope_pct")) is not None and finite(row.get("ma60_slope_pct")) >= 0:
        return "S3"
    if (row.get("above_ma20") is True and finite(row.get("ma20_slope_pct")) is not None and finite(row.get("ma20_slope_pct")) >= 0 and
            finite(row.get("rs5_kc50_pct")) is not None and finite(row.get("rs5_kc50_pct")) > 0):
        return "S2"
    if bottoming(row):
        return "S1"
    return "S0"


def percentile(rows_: List[Dict[str, Any]], field: str, higher: bool) -> Dict[str, float]:
    values = [(str(r.get("code")), finite(r.get(field))) for r in rows_]
    values = [(c, v) for c, v in values if v is not None]
    out: Dict[str, float] = {}
    for code, value in values:
        less = sum(1 for _, other in values if other < value)
        equal = sum(1 for _, other in values if other == value)
        p = 50.0 if len(values) <= 1 else (less + (equal - 1) / 2) / (len(values) - 1) * 100
        out[code] = p if higher else 100 - p
    return out


def dimension(row: Dict[str, Any], factors: List[Tuple[str, float, bool]], ranks: Dict[str, Dict[str, float]]) -> Optional[float]:
    avail = [(ranks[f].get(str(row.get("code"))), w) for f, w, _ in factors if ranks.get(f, {}).get(str(row.get("code"))) is not None]
    if not avail:
        return None
    total = sum(w for _, w in avail)
    return sum(v * w for v, w in avail) / total


def score_candidate(row: Dict[str, Any], peers: List[Dict[str, Any]], tag: Dict[str, Any]) -> Tuple[Optional[float], Dict[str, Optional[float]]]:
    higher = {"rs5_kc50_pct": True, "rs20_kc50_pct": True, "up_lo52_pct": True, "pe_ttm": False, "pb": False,
              "w3_pos_pct": False, "dd_hi52_pct": False, "avg_amount_20d_yi": True, "vol20_ann_pct": False}
    ranks = {f: percentile(peers, f, h) for f, h in higher.items()}
    valuation = [("pe_ttm", .15, False), ("pb", .45, False), ("w3_pos_pct", .40, False)] if tag.get("is_cyclical") else [("pe_ttm", .5, False), ("pb", .5, False)]
    subs = {
        "momentum": dimension(row, [("rs5_kc50_pct", 1, True), ("rs20_kc50_pct", 1, True), ("up_lo52_pct", 1, True)], ranks),
        "valuation": dimension(row, valuation, ranks),
        "price": dimension(row, [("w3_pos_pct", .65, False), ("dd_hi52_pct", .35, False)], ranks),
        "riskLiquidity": dimension(row, [("avg_amount_20d_yi", .55, True), ("vol20_ann_pct", .45, False)], ranks),
    }
    weighted = [(v, w) for v, w in ((subs["momentum"], .35), (subs["valuation"], .25), (subs["price"], .20), (subs["riskLiquidity"], .20)) if v is not None]
    if not weighted:
        return None, subs
    return sum(v * w for v, w in weighted) / sum(w for _, w in weighted), subs


def build_invalidation_spec(row: Dict[str, Any], regime: str, entry_price=None, post_entry_high=None) -> Dict[str, Any]:
    entry = finite(entry_price) or finite(row.get("last"))
    atr = finite(row.get("atr14_pct"))
    atr_stop = entry * (1 - 2 * atr / 100) if entry and atr is not None else None
    low = finite(row.get("low_10d")) if regime == "S1" else None
    ma20 = finite(row.get("ma20")) if regime in ("S2", "S4") else None
    ma60 = finite(row.get("ma60")) if regime == "S3" else None
    high = (finite(post_entry_high) or entry) if regime == "S3" else None
    trailing = high * (1 - 2.5 * atr / 100) if high and atr is not None else None
    primary = {"S1": low or atr_stop, "S2": atr_stop, "S4": ma20,
               "S3": max((v for v in (ma60, trailing) if v is not None), default=None)}
    return {"regime": regime, "atr14_pct": atr, "atr_stop": atr_stop, "low_10d": low,
            "ma20": ma20, "ma20_consec_days": {"S2": 2, "S4": 1}.get(regime),
            "ma60": ma60, "trailing_high": high, "trailing_stop": trailing,
            "allow_s0_exit": True, "primary_stop_price": primary.get(regime)}


def _conditions(spec: Dict[str, Any]):
    # 渲染与判定共用条件、顺序和价格，缺失的价格不生成条件。
    labels = {"low_10d": "跌破近10日低点", "atr_stop": "跌破2×ATR止损位",
              "ma20": "收盘连续2日低于 MA20" if spec.get("ma20_consec_days") == 2 else "跌破 MA20",
              "ma60": "跌破 MA60", "trailing_stop": "跌破买入后最高价回撤2.5×ATR"}
    keys = {"S1": ("low_10d", "atr_stop"), "S2": ("ma20", "atr_stop"),
            "S3": ("ma60", "trailing_stop"), "S4": ("ma20",)}
    for key in keys.get(spec["regime"], ()):
        value = spec.get(key)
        if value is not None:
            yield key, value, f"{labels[key]}（{value:.2f}）"


def render_invalidation_text(spec: Dict[str, Any]) -> str:
    parts = [label for _, _, label in _conditions(spec)]
    if spec["allow_s0_exit"]:
        parts.append("退回 S0")
    return "或".join(parts)


def evaluate_invalidation(spec: Dict[str, Any], row: Dict[str, Any], prev_row=None,
                          post_entry_high=None) -> Tuple[bool, str]:
    if spec["allow_s0_exit"] and row.get("regime", spec["regime"]) == "S0":
        return True, "退回 S0"
    last = finite(row.get("last"))
    if last is None:
        return False, ""
    if spec["regime"] == "S3":
        high = max(last, finite(post_entry_high) or spec.get("trailing_high") or last)
        spec = build_invalidation_spec(dict(spec, ma60=row.get("ma60", spec["ma60"])),
                                       "S3", post_entry_high=high)
    elif spec["regime"] in ("S2", "S4") and "ma20" in row:
        spec = dict(spec, ma20=finite(row["ma20"]))
    for key, value, label in _conditions(spec):
        if last >= value:
            continue
        if key == "ma20" and spec["ma20_consec_days"] == 2:
            prev = prev_row or {}
            price, ma = finite(prev.get("last")), finite(prev.get("ma20"))
            if price is None or ma is None or price >= ma:
                continue
        return True, label
    return False, ""


def build_invalidation(row: Dict[str, Any], regime: str) -> Tuple[str, Optional[float]]:
    spec = build_invalidation_spec(row, regime)
    return render_invalidation_text(spec), spec["primary_stop_price"]


def compute_top_candidates(snap: Dict[str, Any], stock_tags: Dict[str, Any], top_n: int = 10, track_tier: str = "core") -> List[Dict[str, Any]]:
    unique = unique_rows(snap)
    eligible_tiers = {"core"} if track_tier == "core" else ({"core", "adjacent"} if track_tier == "core_adjacent" else {"core", "adjacent", "peripheral"})
    eligible: List[Dict[str, Any]] = []
    for row in unique:
        tag = stock_tags.get(str(row.get("code")), {"track_tier": "peripheral", "is_cyclical": False})
        regime = row.get("regime") or classify_regime(row)
        if tag.get("track_tier") not in eligible_tiers: continue
        amount, cap, pe = finite(row.get("avg_amount_20d_yi")), finite(row.get("cap_yi")), finite(row.get("pe_ttm"))
        if amount is not None and amount < 1: continue
        if cap is not None and cap < 80: continue
        if pe is not None and pe < 0: continue
        if regime == "S0" and not bottoming(row): continue
        if regime == "S2" and finite(row.get("last")) is not None and finite(row.get("ma20")) is not None and row["last"] < row["ma20"]: continue
        if regime == "S3" and finite(row.get("last")) is not None and finite(row.get("ma60")) is not None and row["last"] < row["ma60"]: continue
        eligible.append(row)
    groups: Dict[str, List[Dict[str, Any]]] = {}
    for row in unique: groups.setdefault(sector_of(row), []).append(row)
    candidates: List[Dict[str, Any]] = []
    for peers in groups.values():
        for row in [x for x in eligible if x in peers]:
            tag = stock_tags.get(str(row.get("code")), {"is_cyclical": False})
            score, subs = score_candidate(row, peers, tag)
            if score is None: continue
            regime = row.get("regime") or classify_regime(row)
            invalid, _ = build_invalidation(row, regime)
            candidates.append({"code": str(row["code"]), "name": row.get("name"), "sector": sector_of(row), "score": round(score, 2),
                               "regime": regime, "last": row.get("last"), "avg_amount_20d_yi": row.get("avg_amount_20d_yi"),
                               "vol20_ann_pct": row.get("vol20_ann_pct"), "subscores": subs, "invalidation": invalid})
    candidates.sort(key=lambda x: (-x["score"], x["code"]))
    return [dict(item, rank=i) for i, item in enumerate(candidates[:top_n], 1)]


def load_snapshots() -> Tuple[List[str], Dict[str, Dict[str, Any]]]:
    index = json.loads((SNAPSHOT_DIR / "index.json").read_text(encoding="utf-8"))
    dates = sorted(str(x["date"]) for x in index.get("snapshots", []))
    snaps = {d: json.loads((SNAPSHOT_DIR / f"{d}.json").read_text(encoding="utf-8")) for d in dates if (SNAPSHOT_DIR / f"{d}.json").exists()}
    return [d for d in dates if d in snaps], snaps


def index_price(snap: Dict[str, Any], code: str, prefer_open: bool = False) -> Optional[float]:
    for row in snap.get("indices", []):
        if str(row.get("code")) == code:
            if prefer_open:
                op = finite(row.get("open"))
                if op is not None:
                    return op
            return finite(row.get("last"))
    return None


def index_close(snap: Dict[str, Any], code: str) -> Optional[float]:
    return index_price(snap, code, prefer_open=False)


def build_record(date: str, snap: Dict[str, Any], tags: Dict[str, Any], recorded_at: Optional[str] = None) -> Dict[str, Any]:
    regimes = copy.deepcopy((snap.get("_derived", {}) or {}).get("sector_regimes") or [])
    closes = {str(r["code"]): r.get("last") for r in unique_rows(snap) if r.get("code") and r.get("last") is not None}
    return {"date": date, "recorded_at": recorded_at or dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).isoformat(timespec="seconds"),
            "is_intraday": bool(snap.get("_meta", {}).get("is_intraday", False)), "kc50_close": index_close(snap, "000688"),
            "sector_regimes": regimes, "top_candidates": compute_top_candidates(snap, tags, 10), "score_mode": "full_4d" if sum(1 for r in unique_rows(snap) if finite(r.get("pe_ttm")) is not None) >= max(1, len(unique_rows(snap)) * 0.5) else "price_only_3d", "universe_closes": closes}


def read_history(path: Path = HISTORY) -> List[Dict[str, Any]]:
    if not path.exists(): return []
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            try: out.append(json.loads(line))
            except json.JSONDecodeError: pass
    return out


def dedup_history(records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    chosen: Dict[str, Dict[str, Any]] = {}
    for record in records:
        date = str(record.get("date", "")); old = chosen.get(date)
        if old is None:
            chosen[date] = record; continue
        if bool(old.get("is_intraday", False)) and not bool(record.get("is_intraday", False)):
            chosen[date] = record
        elif bool(old.get("is_intraday", False)) == bool(record.get("is_intraday", False)) and str(record.get("recorded_at", "")) > str(old.get("recorded_at", "")):
            chosen[date] = record
    return [chosen[d] for d in sorted(chosen)]


def rewrite_history_deduped(path: Path = HISTORY) -> None:
    records = dedup_history(read_history(path))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) + "\n" for r in records), encoding="utf-8")


def append_records(records: List[Dict[str, Any]], path: Path = HISTORY) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    existing = dedup_history(read_history(path))
    by_date = {str(r.get("date")): r for r in existing}
    to_append = []
    for record in sorted(records, key=lambda x: x["date"]):
        old = by_date.get(record["date"])
        if old is None or (old.get("is_intraday") is True and record.get("is_intraday") is False):
            to_append.append(record)
            by_date[record["date"]] = record
    existing.extend(to_append)
    path.write_text("".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) + "\n" for r in dedup_history(existing)), encoding="utf-8")


def forward_metrics(history: List[Dict[str, Any]], dates: List[str], snaps: Dict[str, Dict[str, Any]], horizon: int) -> Dict[str, Any]:
    date_pos = {d: i for i, d in enumerate(dates)}
    all_ret: List[float] = []; all_excess_kc: List[float] = []; all_excess_pool: List[float] = []
    for record in history:
        d = str(record.get("date")); pos = date_pos.get(d)
        if pos is None: continue
        entry_pos = pos + 1; exit_pos = pos + horizon
        if entry_pos >= len(dates) or exit_pos >= len(dates) or exit_pos <= entry_pos: continue
        entry = snaps[dates[entry_pos]]; future = snaps[dates[exit_pos]]
        future_kc = index_close(future, "000688"); start_kc = index_price(entry, "000688", prefer_open=True)
        starts = record.get("universe_closes", {})
        rets = []
        pool_rets = []
        for code, start in starts.items():
            start_row = next((r for r in unique_rows(entry) if str(r.get("code")) == str(code)), {})
            start_price = finite(start_row.get("open")) or finite(start_row.get("last"))
            end = next((r.get("last") for r in unique_rows(future) if str(r.get("code")) == str(code)), None)
            if start_price is not None and finite(end) is not None and start_price != 0:
                pool_rets.append((finite(end) / start_price - 1) * 100)
        for candidate in record.get("top_candidates", []):
            code = str(candidate.get("code")); entry_row = next((r for r in unique_rows(entry) if str(r.get("code")) == code), {})
            start = finite(entry_row.get("open")) or finite(entry_row.get("last"))
            end = next((r.get("last") for r in unique_rows(future) if str(r.get("code")) == code), None)
            if start is not None and finite(end) is not None and start != 0: rets.append((finite(end) / start - 1) * 100)
        if rets and future_kc is not None and start_kc is not None and start_kc != 0:
            avg = sum(rets) / len(rets); kc = (future_kc / start_kc - 1) * 100
            pool = sum(pool_rets) / len(pool_rets) if pool_rets else None
            all_ret.append(avg); all_excess_kc.append(avg - kc)
            if pool is not None: all_excess_pool.append(avg - pool)
    n = len(all_ret)
    return {"avg_ret_pct": round(sum(all_ret) / n, 4) if n else None, "excess_kc50_pct": round(sum(all_excess_kc) / n, 4) if n else None,
            "excess_pool_pct": round(sum(all_excess_pool) / len(all_excess_pool), 4) if all_excess_pool else None,
            "win_rate_kc50_pct": round(sum(x > 0 for x in all_excess_kc) / n * 100, 2) if n else None,
            "n": n, "sample_sufficient": n >= 10, "note": "" if n >= 10 else "样本积累中（n<10），暂不下统计结论"}


def build_summary(history: List[Dict[str, Any]], dates: List[str], snaps: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    history = dedup_history(history)
    transitions = []
    if len(dates) >= 2:
        previous = {x.get("name"): x.get("regime") for x in next((r for r in history if r.get("date") == dates[-2]), {}).get("sector_regimes", [])}
        current = next((r for r in history if r.get("date") == dates[-1]), {})
        for item in current.get("sector_regimes", []):
            old = previous.get(item.get("name")); new = item.get("regime")
            if old and new and old != new: transitions.append({"name": item["name"], "from": old, "to": new, "label": f"{old} -> {new}"})
    modes = sorted({r.get("score_mode") for r in history if r.get("score_mode")})
    by_mode = {mode: {f"T+{h}": forward_metrics([r for r in history if r.get("score_mode") == mode], dates, snaps, h) for h in (5, 20, 60)} for mode in modes}
    excluded = [{"date": d, "reason": "归档快照无 MA/量价指标，不参与 3.0 信号复盘"} for d in dates if sum(1 for r in unique_rows(snaps[d]) if r.get("above_ma20") is not None) < len(unique_rows(snaps[d])) * 0.5]
    note = "混合 full_4d 与 price_only_3d，优先比较 horizons_by_mode" if len(modes) > 1 else ""
    return {"_meta": {"generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "source": "signals/history.jsonl + real snapshot closes", "entry_price_basis": "next_open", "zero_lookahead": True},
            "excluded_dates": excluded, "horizons": {f"T+{h}": forward_metrics(history, dates, snaps, h) for h in (5, 20, 60)}, "horizons_by_mode": by_mode,
            "comparability_note": note, "regime_transitions": transitions, "recent_records": [{"date": r.get("date"), "score_mode": r.get("score_mode"), "top_candidates": r.get("top_candidates", [])[:10], "sector_regimes": r.get("sector_regimes", [])} for r in history[-30:]]}


def self_test() -> None:
    with tempfile.TemporaryDirectory() as td:
        root = Path(td); local = root / "history.jsonl"
        tags = {"000001": {"track_tier": "core", "is_cyclical": False}}
        snaps = {}
        dates = []
        for i in range(12):
            d = f"2026-01-{i + 1:02d}"; dates.append(d)
            snaps[d] = {"_meta": {"is_intraday": False}, "indices": [{"code": "000688", "last": 100 + i}],
                        "stocks": [{"code": "000001", "name": "测试", "sector": "测试", "last": 10 + i, "avg_amount_20d_yi": 2, "cap_yi": 100,
                                    "pe_ttm": 10, "pb": 1, "rs5_kc50_pct": 1, "rs20_kc50_pct": 1, "up_lo52_pct": 20,
                                    "w3_pos_pct": 50, "dd_hi52_pct": -10, "vol20_ann_pct": 20, "above_ma20": True, "above_ma60": True,
                                    "ma20_slope_pct": 1, "ma60_slope_pct": 1}]}
        snaps[dates[0]]["_derived"] = {"sector_regimes": [{"name": "测试", "layer": "L2", "regime": "S2", "raw_regime": "S2", "breadth_ma20_pct": 100, "sample_size": 1}]}
        first = build_record(dates[0], snaps[dates[0]], tags, "x"); append_records([first], local)
        append_records([first], local); assert len(read_history(local)) == 1
        assert compute_top_candidates(snaps[dates[0]], tags, 1)[0]["rank"] == 1
        assert first["sector_regimes"] == snaps[dates[0]]["_derived"]["sector_regimes"]
        assert "近10日" in build_invalidation({"low_10d": 9.0, "last": 10.0, "atr14_pct": 2.0}, "S1")[0]
        missing_ma = dict(snaps[dates[0]]); missing_ma["stocks"] = [dict(missing_ma["stocks"][0], above_ma20=None)]
        assert sum(1 for r in unique_rows(missing_ma) if r.get("above_ma20") is not None) < len(unique_rows(missing_ma)) * 0.5
        duplicate = dict(first, recorded_at="z", is_intraday=True)
        append_records([duplicate], local)
        assert len(dedup_history(read_history(local))) == 1
        snaps[dates[1]]["stocks"][0]["open"] = 20.0
        assert forward_metrics(read_history(local), dates, snaps, 5)["n"] == 1
        assert forward_metrics(read_history(local), dates, snaps, 5)["sample_sufficient"] is False
    print("record_signals self-test: PASS")


def main() -> int:
    parser = argparse.ArgumentParser(); parser.add_argument("--backfill-snapshots", action="store_true"); parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test: self_test(); return 0
    dates, snaps = load_snapshots(); tags = json.loads((STATIC_DIR / "stock_tags.json").read_text(encoding="utf-8"))
    if not dates: return 0
    if args.backfill_snapshots: targets = dates
    else:
        existing_closes = {str(r.get("date")) for r in dedup_history(read_history()) if not bool(r.get("is_intraday", False))}
        targets = [d for d in dates if d >= "2026-12-02" and d not in existing_closes]
    targets = [d for d in targets if sum(1 for r in unique_rows(snaps[d]) if r.get("above_ma20") is not None) >= len(unique_rows(snaps[d])) * 0.5]
    append_records([build_record(d, snaps[d], tags) for d in targets])
    history = dedup_history(read_history()); rewrite_history_deduped(); SUMMARY.parent.mkdir(parents=True, exist_ok=True); SUMMARY.write_text(json.dumps(build_summary(history, dates, snaps), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"record_signals: {len(targets)} snapshot(s), history={len(history)}")
    return 0


if __name__ == "__main__": raise SystemExit(main())
