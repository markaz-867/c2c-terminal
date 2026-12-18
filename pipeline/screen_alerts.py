#!/usr/bin/env python3
"""C2C 3.2 三池筛选、观察池失效闭环与追加式告警账本（仅 Python 3.9 标准库）。"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import tempfile
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

try:
    from record_signals import build_invalidation, score_candidate, sector_of, unique_rows
except ImportError:
    from pipeline.record_signals import build_invalidation, score_candidate, sector_of, unique_rows

ROOT = Path(__file__).resolve().parent.parent
STATIC_DIR = ROOT / "public/data/static"
SNAPSHOT_DIR = ROOT / "public/data/snapshots"
SIGNAL_DIR = ROOT / "public/data/signals"
LEDGER = SIGNAL_DIR / "alert_ledger.jsonl"
LATEST = SIGNAL_DIR / "alerts_latest.json"
UTC8 = dt.timezone(dt.timedelta(hours=8))
_LAST_CORR_DEDUPED: List[Dict[str, Any]] = []
_LAST_CROWD_BLOCKED: List[Dict[str, Any]] = []


def num(value: Any) -> Optional[float]:
    try:
        value = float(value)
        return value if math.isfinite(value) else None
    except (TypeError, ValueError):
        return None


def load_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def snapshot_date(snap: Dict[str, Any]) -> str:
    return str((snap.get("_meta") or {}).get("asof_date") or (snap.get("_meta") or {}).get("quote_date") or "")


def parse_date(value: Any) -> Optional[dt.date]:
    try:
        return dt.date.fromisoformat(str(value)[:10])
    except (TypeError, ValueError):
        return None


def evaluate_market_gate(snap: Dict[str, Any], rules: Dict[str, Any]) -> Dict[str, Any]:
    regimes = (snap.get("_derived") or {}).get("sector_regimes") or []
    total = len(regimes)
    s0 = sum(1 for item in regimes if item.get("regime") == "S0")
    ratio = s0 / total if total else 0.0
    stock_rows = unique_rows(snap)
    stock_s0 = sum(1 for row in stock_rows if str(row.get("regime") or "S0") == "S0")
    stock_total = len(stock_rows)
    stock_ratio = stock_s0 / stock_total if stock_total else 0.0
    gate = rules.get("market_gate", {})
    indices = {str(x.get("code")): x for x in (snap.get("indices") or [])}
    wanted = [indices.get(code) for code in ("000001", "000688", "399006")]
    has_ma = any(isinstance(x, dict) and ("above_ma60" in x or "above_ma20" in x) for x in wanted)
    if has_ma:
        ma60_up = sum(1 for x in wanted if isinstance(x, dict) and x.get("above_ma60") is True)
        ma20_up = sum(1 for x in wanted if isinstance(x, dict) and x.get("above_ma20") is True)
        if ma60_up >= 2:
            mode, label, message, gross = "active", "✅ 顺风满额 1.0×", "✅ 顺风满额 1.0×（三大指数 MA60 向上）", float(gate.get("active_gross_cap", 1.0))
        elif ma60_up == 1 or ma20_up >= 2:
            mode, label, message, gross = "cautious", "⚡ 谨慎半仓 0.6×", "⚡ 谨慎半仓 0.6×（外部指数信号分化）", float(gate.get("cautious_gross_cap", 0.6))
        else:
            mode, label, message, gross = "defensive", "🛡️ 防守轻仓 0.35×", "🛡️ 防守轻仓 0.35×（三大指数 MA60 偏弱）", float(gate.get("defensive_gross_cap", 0.35))
        return {"mode": mode, "label": label, "message": message, "s0_count": s0, "total_sectors": total, "s0_ratio": round(ratio, 4), "stock_s0_count": stock_s0, "stock_total": stock_total, "stock_s0_ratio": round(stock_ratio, 4), "gross_cap": gross, "ma60_up_cnt": ma60_up, "ma20_up_cnt": ma20_up}
    if ratio >= float(gate.get("s0_ratio_defensive", 0.70)):
        mode, label = "defensive", "⚠️ 弱势防守期"
        message = f"⚠️ 弱势防守期（{s0}/{total} 赛道处于 S0，收紧筛选、仅观察不追高）"
    elif ratio >= float(gate.get("s0_ratio_cautious", 0.40)):
        mode, label = "cautious", "⚡ 谨慎观察期"
        message = f"⚡ 谨慎观察期（{s0}/{total} 赛道处于 S0）"
    else:
        mode, label = "constructive", "✅ 顺势活跃期"
        message = f"✅ 顺势活跃期（{s0}/{total} 赛道处于 S0）"
    gross = float(gate.get(f"{mode}_gross_cap", 0.35 if mode == "defensive" else 0.6 if mode == "cautious" else 1.0))
    return {"mode": mode, "label": label, "message": message, "s0_count": s0, "total_sectors": total, "s0_ratio": round(ratio, 4), "stock_s0_count": stock_s0, "stock_total": stock_total, "stock_s0_ratio": round(stock_ratio, 4), "gross_cap": gross, "ma60_up_cnt": None, "ma20_up_cnt": None}


def engine_of_sector(sector: Any) -> str:
    name = str(sector or "")
    if name in {"光模块", "电子布"}:
        return "overseas"
    if name in {"国产AI芯片", "先进封装", "光刻胶", "电子特气", "HBM"}:
        return "domestic"
    if name == "上游小金属材料":
        return "resource"
    return "app"


def _percentile(values: List[Optional[float]], value: Optional[float]) -> float:
    valid = sorted(x for x in values if x is not None)
    if value is None or not valid:
        return 50.0
    return 100.0 * sum(1 for x in valid if x <= value) / len(valid)


def trend_pullback_score(row: Dict[str, Any], universe: List[Dict[str, Any]]) -> float:
    fields = ("bias_ma20_z", "vol20_ann_pct", "rs20_kc50_pct", "rs60_kc50_pct")
    vals = {field: [num(x.get(field)) if field != "rs60_kc50_pct" else (num(x.get(field)) if num(x.get(field)) is not None else num(x.get("d60_pct"))) for x in universe] for field in fields}
    bias = 100 - _percentile(vals[fields[0]], num(row.get(fields[0])))
    vol = 100 - _percentile(vals[fields[1]], num(row.get(fields[1])))
    rs20 = 100 - _percentile(vals[fields[2]], num(row.get(fields[2])))
    rs60_value = num(row.get("rs60_kc50_pct"))
    if rs60_value is None:
        rs60_value = num(row.get("d60_pct"))
    return round(0.40 * bias + 0.25 * vol + 0.20 * rs20 + 0.15 * _percentile(vals[fields[3]], rs60_value), 2)


def _pearson(a: Any, b: Any) -> Optional[float]:
    if not isinstance(a, list) or not isinstance(b, list) or len(a) != len(b) or len(a) < 2:
        return None
    pairs = [(num(x), num(y)) for x, y in zip(a, b)]
    if any(x is None or y is None for x, y in pairs):
        return None
    xs, ys = [x for x, _ in pairs], [y for _, y in pairs]
    mx, my = sum(xs) / len(xs), sum(ys) / len(ys)
    den = math.sqrt(sum((x - mx) ** 2 for x in xs) * sum((y - my) ** 2 for y in ys))
    return sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / den if den else None


def elapsed_ratio(quote_ts: Any) -> float:
    text = str(quote_ts or "")
    try:
        hh, mm = [int(x) for x in text[11:16].split(":")]
    except (ValueError, IndexError):
        return 1.0
    minute = hh * 60 + mm
    if minute <= 570:
        elapsed = 0
    elif minute <= 690:
        elapsed = minute - 570
    elif minute <= 780:
        elapsed = 120
    elif minute <= 900:
        elapsed = 120 + minute - 780
    else:
        elapsed = 240
    return max(0.25, min(1.0, elapsed / 240.0))


def _groups(snap: Dict[str, Any]) -> Dict[str, List[Dict[str, Any]]]:
    groups: Dict[str, List[Dict[str, Any]]] = {}
    for row in unique_rows(snap):
        groups.setdefault(sector_of(row), []).append(row)
    return groups


def _score_map(snap: Dict[str, Any], tags: Dict[str, Any]) -> Dict[str, float]:
    out: Dict[str, float] = {}
    for peers in _groups(snap).values():
        for row in peers:
            score, _ = score_candidate(row, peers, tags.get(str(row.get("code")), {}))
            if score is not None:
                out[str(row.get("code"))] = round(score, 2)
    return out


def _hard_ok(row: Dict[str, Any], tag: Dict[str, Any], config: Dict[str, Any]) -> bool:
    if tag.get("track_tier") not in config.get("tiers", []):
        return False
    amount, cap, pe = num(row.get("avg_amount_20d_yi")), num(row.get("cap_yi")), num(row.get("pe_ttm"))
    if num(row.get("amount_yi")) is not None and num(row.get("amount_yi")) <= 0:
        return False
    if amount is None or amount < float(config.get("min_amount_20d_yi", 0)):
        return False
    if cap is None or cap < float(config.get("min_cap_yi", 0)):
        return False
    if config.get("exclude_losses") and pe is not None and pe < 0:
        return False
    return True


def _catalyst_reasons(sector: str, asof: dt.date, config: Dict[str, Any], ref: Dict[str, Any], status: Dict[str, Any], earnings: List[Dict[str, Any]], car: Dict[str, Any]) -> List[str]:
    reasons: List[str] = []
    window = int(config.get("catalyst_window_days", 14))
    ref_by_id = {str(x.get("id")): x for x in ref.get("catalysts", [])}
    for cid, state in (status.get("items") or {}).items():
        item = ref_by_id.get(str(cid), {})
        if item.get("sector") != sector or state.get("status") != "upcoming":
            continue
        due = parse_date(state.get("due_date"))
        if due and dt.timedelta(0) <= due - asof <= dt.timedelta(days=window) and (item.get("grade") == "F" or item.get("isKey") is True):
            reasons.append(f"催化剂 {item.get('title', cid)} 到期 {due.isoformat()}（F/关键）")
    if not config.get("use_car_gate", False):
        return reasons
    stats = ((car.get("matrices") or {}).get(sector) or {}).get("season_clustered", {}).get("window_0_20", {})
    car_value = num(stats.get("mean_car_pct"))
    if car_value is not None and car_value > float(config.get("min_sector_car_pct", 0)):
        for event in earnings:
            event_day = parse_date(event.get("a_share_t0_date") or event.get("us_release_date"))
            if event_day and -3 <= (event_day - asof).days <= 14:
                reasons.append(f"财报事件 {event.get('company_cn') or event.get('company')} 窗口 {event_day.isoformat()}，赛道 CAR {car_value:.2f}%")
                break
    return reasons


def screen_three_pools(snap: Dict[str, Any], previous_snap: Optional[Dict[str, Any]], rules: Dict[str, Any], static: Optional[Dict[str, Any]] = None, is_intraday: Optional[bool] = None) -> List[Dict[str, Any]]:
    global _LAST_CORR_DEDUPED, _LAST_CROWD_BLOCKED
    _LAST_CORR_DEDUPED = []
    _LAST_CROWD_BLOCKED = []
    static = static or {}
    tags = static.get("stock_tags") or load_json(STATIC_DIR / "stock_tags.json", {})
    ref = static.get("ref_boards") or load_json(STATIC_DIR / "ref_boards.json", {})
    status = static.get("catalyst_status") or load_json(STATIC_DIR / "catalyst_status.json", {})
    earnings = static.get("earnings") or load_json(STATIC_DIR / "l1_earnings_events.json", [])
    car = static.get("event_study_car") or load_json(STATIC_DIR / "event_study_car.json", {})
    sector_regime_map = {
        str(item.get("name")): item.get("regime", "—")
        for item in ((snap.get("_derived") or {}).get("sector_regimes") or [])
        if item.get("name")
    }
    sector_crowd_map = {
        str(item.get("name")): num(item.get("crowd_pct"))
        for item in ((snap.get("_derived") or {}).get("sector_regimes") or [])
        if item.get("name")
    }
    gate = evaluate_market_gate(snap, rules)
    scores = _score_map(snap, tags)
    trend_universe = [r for r in unique_rows(snap) if str(r.get("regime")) in ("S3", "S4") and engine_of_sector(sector_of(r)) in ("overseas", "domestic", "resource")]
    tp_scores = {str(r.get("code")): trend_pullback_score(r, trend_universe) for r in trend_universe}
    prev = {str(r.get("code")): r for r in unique_rows(previous_snap or {})}
    asof = parse_date(snapshot_date(snap)) or dt.date.today()
    intraday = bool((snap.get("_meta") or {}).get("is_intraday", False)) if is_intraday is None else is_intraday
    results: Dict[str, Dict[str, Any]] = {}
    for row in unique_rows(snap):
        code = str(row.get("code")); tag = tags.get(code, {}); sector = sector_of(row); regime = str(row.get("regime") or "S0")
        score = scores.get(code, 0.0)
        matched: List[str] = []; reasons: Dict[str, List[str]] = {}
        for pool, cfg in (rules.get("pools") or {}).items():
            if not cfg.get("enabled", True) or not _hard_ok(row, tag, cfg):
                continue
            pool_reasons: List[str] = []
            if pool == "breakout":
                if regime not in ("S2", "S3") or score < float(cfg.get("min_score", 55)):
                    continue
                last, ma20, ma60 = num(row.get("last")), num(row.get("ma20")), num(row.get("ma60"))
                if (ma20 is not None and last is not None and last < ma20) or (ma60 is not None and last is not None and last < ma60):
                    continue
                bias = num(row.get("bias_ma20_z"))
                if bias is None or bias >= float(cfg.get("max_bias_ma20_z", 1.8)):
                    continue
                if cfg.get("require_rs_positive") and not (num(row.get("rs5_kc50_pct")) is not None and num(row.get("rs5_kc50_pct")) > 0 and num(row.get("rs20_kc50_pct")) is not None and num(row.get("rs20_kc50_pct")) > 0):
                    continue
                old = prev.get(code, {}).get("regime")
                transition = (old in ("S0", "S1") and regime == "S2") or (old == "S2" and regime == "S3")
                if not transition and not (num(row.get("rs5_kc50_pct")) is not None and num(row.get("rs5_kc50_pct")) > 0 and num(row.get("rs20_kc50_pct")) is not None and num(row.get("rs20_kc50_pct")) > 0):
                    continue
                amount, avg = num(row.get("amount_yi")), num(row.get("avg_amount_20d_yi"))
                projected = amount / elapsed_ratio((snap.get("_meta") or {}).get("quote_ts_bjt")) if intraday and amount is not None else amount
                if projected is None or avg is None or projected < avg * float(cfg.get("volume_boost_ratio", 1.15)):
                    continue
                pool_reasons = [f"{regime} 状态确认，评分 {score:.2f}", f"成交额 {projected:.2f} 亿（20日均 {avg:.2f} 亿，放大 {projected / avg:.2f}x）"]
            elif pool == "trend_pullback":
                engine = engine_of_sector(sector)
                tp_score = tp_scores.get(code, 0.0)
                bias = num(row.get("bias_ma20_z"))
                if engine not in cfg.get("allowed_engines", []) or regime not in cfg.get("allowed_regimes", []) or bias is None or bias > float(cfg.get("max_bias_ma20_z", 1.0)) or tp_score < float(cfg.get("min_tp_score", 60)):
                    continue
                crowd_pct = sector_crowd_map.get(sector)
                max_crowd = float(cfg.get("max_sector_crowd_pct_for_s4", 90.0))
                if cfg.get("block_crowded_s4", True) and regime == "S4" and crowd_pct is not None and crowd_pct >= max_crowd:
                    _LAST_CROWD_BLOCKED.append({"code": code, "name": row.get("name"), "sector": sector, "regime": regime, "crowd_pct": round(crowd_pct, 1), "reason": f"S4过热且赛道拥挤度{crowd_pct:.0f}%≥{max_crowd:.0f}%"})
                    continue
                shrink = num(row.get("shrink_5_20"))
                max_shrink = cfg.get("max_shrink_5_20")
                if max_shrink is not None and shrink is not None and shrink > float(max_shrink):
                    continue
                extra = f"，缩量比 {shrink:.2f}×" if shrink is not None else ""
                crowd_note = f"，⚠️赛道高拥挤({crowd_pct:.0f}%)" if (crowd_pct is not None and crowd_pct >= max_crowd) else ""
                pool_reasons = [f"{regime} 主升回踩，V3.6 评分 {tp_score:.1f}，MA20乖离Z {bias:+.2f}{extra}{crowd_note}"]
            elif pool == "bottoming":
                dd, low, last = num(row.get("dd_hi52_pct")), num(row.get("low_10d")), num(row.get("last"))
                if regime != "S1" or dd is None or dd > float(cfg.get("max_dd_hi52_pct", -35)) or low is None or last is None or last == 0:
                    continue
                stop_distance = (last - low) / last * 100
                if stop_distance > float(cfg.get("max_stop_distance_pct", 8)):
                    continue
                pool_reasons = [f"S1 深跌回撤 {dd:.2f}%", f"现价距近10日低点 {stop_distance:.2f}%"]
            elif pool == "catalyst":
                if regime not in cfg.get("allowed_regimes", ["S3", "S4"]) or score < float(cfg.get("min_score", 55)):
                    continue
                bias = num(row.get("bias_ma20_z"))
                if bias is None or bias > float(cfg.get("max_bias_ma20_z", 1.2)):
                    continue
                pool_reasons = _catalyst_reasons(sector, asof, cfg, ref, status, earnings, car)
                if not pool_reasons:
                    continue
            matched.append(pool); reasons[pool] = pool_reasons
        if not matched:
            continue
        priority = {"trend_pullback": 0, "breakout": 1, "catalyst": 2, "bottoming": 3}
        primary = sorted(matched, key=lambda x: priority[x])[0]
        invalidation, stop = build_invalidation(row, regime)
        results[code] = {"code": code, "name": row.get("name"), "sector": sector, "sector_regime": sector_regime_map.get(sector, "—"), "sector_crowd_pct": sector_crowd_map.get(sector), "shrink_5_20": num(row.get("shrink_5_20")), "track_tier": tag.get("track_tier"), "primary_pool": primary, "matched_pools": matched, "score": score, "tp_score": tp_scores.get(code), "engine_bucket": engine_of_sector(sector), "regime": regime, "last": row.get("last"), "chg_pct": row.get("chg_pct"), "avg_amount_20d_yi": row.get("avg_amount_20d_yi"), "stop_price": stop, "invalidation": invalidation, "ret20_series": row.get("ret20_series"), "atr14_pct": row.get("atr14_pct"), "trigger_reasons": [x for pool in matched for x in reasons[pool]]}
    priority = {"trend_pullback": 0, "breakout": 1, "catalyst": 2, "bottoming": 3}
    ordered = sorted(results.values(), key=lambda x: (priority[x["primary_pool"]], -float(x.get("tp_score") if x["primary_pool"] == "trend_pullback" else x["score"]), x["code"]))
    selected: List[Dict[str, Any]] = []; sector_counts: Dict[str, int] = {}
    max_sector = int(rules.get("market_gate", {}).get("max_per_sector", 2)); max_total = int(rules.get("market_gate", {}).get("max_total_new_alerts", 6))
    for item in ordered:
        if gate["mode"] == "defensive" and item["primary_pool"] == "breakout":
            continue
        if sector_counts.get(item["sector"], 0) >= max_sector or len(selected) >= max_total:
            continue
        best_corr = None; conflict = None
        for picked in selected:
            corr = _pearson(item.get("ret20_series"), picked.get("ret20_series"))
            if corr is not None and (best_corr is None or corr > best_corr):
                best_corr, conflict = corr, picked
        if best_corr is not None and best_corr > float(rules.get("market_gate", {}).get("max_corr_with_picked", 0.78)):
            _LAST_CORR_DEDUPED.append({"code": item["code"], "name": item.get("name"), "sector": item.get("sector"), "conflict_with": conflict.get("code"), "corr": round(best_corr, 4)})
            continue
        sector_counts[item["sector"]] = sector_counts.get(item["sector"], 0) + 1
        selected.append(item)
    gross = float(gate.get("gross_cap", 1.0)); inverses = [1 / max(num(x.get("atr14_pct")) or 3.5, 1.5) for x in selected]; total_inv = sum(inverses) or 1
    for item, inv in zip(selected, inverses):
        crowd_mult = 0.75 if (item.get("sector_crowd_pct") is not None and item["sector_crowd_pct"] >= 90.0) else 1.0
        item["suggested_weight_pct"] = round(min(20.0, inv / total_inv * gross * 100 * crowd_mult), 1)
        item.pop("ret20_series", None)
    return selected


def read_ledger(path: Path = LEDGER) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        try:
            if line.strip(): out.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return out


def reconcile_watchlist(snap: Dict[str, Any], candidates: List[Dict[str, Any]], ledger: List[Dict[str, Any]], rules: Dict[str, Any], previous_snap: Optional[Dict[str, Any]] = None, snaps: Optional[Dict[str, Dict[str, Any]]] = None, dates: Optional[List[str]] = None) -> Dict[str, Any]:
    today = snapshot_date(snap) or dt.date.today().isoformat(); rows = {str(x.get("code")): x for x in unique_rows(snap)}; prev_rows = {str(x.get("code")): x for x in unique_rows(previous_snap or {})}
    active: Dict[str, Dict[str, Any]] = {}
    invalid_recent: Dict[str, str] = {}
    for event in ledger:
        code = str(event.get("code") or "")
        if event.get("event") == "new_alert" or event.get("event_type") == "new_alert":
            active[code] = dict(event)
        elif event.get("event") in ("invalidated", "invalidated_today") or event.get("event_type") in ("invalidated", "invalidated_today"):
            active.pop(code, None); invalid_recent[code] = str(event.get("date") or event.get("exit_date") or "")
    invalidated: List[Dict[str, Any]] = []; tracking: List[Dict[str, Any]] = []
    for code, entry in active.items():
        row = rows.get(code)
        if not row: continue
        last, stop = num(row.get("last")), num(entry.get("entry_stop_price", entry.get("stop_price"))); reason = ""
        if row.get("regime") == "S0": reason = "状态退回 S0 下跌趋势"
        elif stop is not None and last is not None and last < stop: reason = f"现价 {last:.2f} 跌破止损参考位 {stop:.2f}"
        elif entry.get("entry_regime") == "S2" and last is not None and num(row.get("ma20")) is not None and last < num(row.get("ma20")) and num(prev_rows.get(code, {}).get("ma20")) is not None and num(prev_rows.get(code, {}).get("last")) is not None and num(prev_rows.get(code, {}).get("last")) < num(prev_rows.get(code, {}).get("ma20")): reason = "连续 2 日收盘低于 MA20"
        elif entry.get("entry_regime") == "S3" and last is not None and num(row.get("ma60")) is not None and last < num(row.get("ma60")): reason = f"跌破 MA60（{num(row.get('ma60')):.2f}）"
        entry_date = parse_date(entry.get("date")) or parse_date(today) or dt.date.today(); days = max(0, (parse_date(today) - entry_date).days) if parse_date(today) else 0
        fill = num(entry.get("fill_price")); fill_date = entry.get("fill_date")
        if fill is None and snaps and dates:
            later = [d for d in dates if d > str(entry.get("date"))]
            if later:
                next_row = next((r for r in unique_rows(snaps[later[0]]) if str(r.get("code")) == code), {})
                fill = num(next_row.get("open")) or num(next_row.get("last"))
                if fill is not None:
                    entry["fill_price"] = fill; entry["fill_date"] = later[0]; entry["fill_status"] = "filled_next_open" if num(next_row.get("open")) is not None else "filled_next_close"
        start = fill if fill is not None else num(entry.get("entry_price", entry.get("signal_price", entry.get("last"))))
        ret = (last / start - 1) * 100 if last is not None and start not in (None, 0) else None
        if reason:
            invalidated.append({"code": code, "name": row.get("name", entry.get("name")), "date": today, "exit_date": today, "exit_price": last, "ret_pct": round(ret, 2) if ret is not None else None, "days_held": days, "exit_reason": reason})
        else:
            current = dict(entry); current.update({"code": code, "name": row.get("name", entry.get("name")), "current_price": last, "current_ret_pct": round(ret, 2) if ret is not None else None, "days_held": days, "suggested_min_hold_days": int(rules.get("market_gate", {}).get("min_hold_days", 15)), "current_regime": row.get("regime"), "invalidation": entry.get("invalidation", "—")}); tracking.append(current)
    cooldown = int(rules.get("market_gate", {}).get("cooldown_days", 3)); new_alerts = []
    for item in candidates:
        code = item["code"]
        if any(x.get("code") == code for x in tracking): continue
        last_exit = parse_date(invalid_recent.get(code)); today_day = parse_date(today)
        if last_exit and today_day and (today_day - last_exit).days <= cooldown: continue
        item = dict(item)
        item["signal_price"] = item.get("last")
        item["entry_rule"] = "intraday_signal" if bool((snap.get("_meta") or {}).get("is_intraday", False)) else "next_open"
        item["fill_price"] = None; item["fill_status"] = "intraday_preview" if item["entry_rule"] == "intraday_signal" else "pending_next_open"
        item["entry_price"] = item["signal_price"]
        new_alerts.append(item)
    gate = evaluate_market_gate(snap, rules)
    return {"asof_date": today, "is_intraday": bool((snap.get("_meta") or {}).get("is_intraday", False)), "entry_price_basis": "next_open", "market_gate": gate, "new_alerts": new_alerts, "corr_deduped": list(_LAST_CORR_DEDUPED), "crowd_blocked": list(_LAST_CROWD_BLOCKED), "invalidated_today": invalidated, "tracking_watchlist": tracking, "disclaimer": "量化观察候选，不构成投资建议"}


def _stats(ledger: List[Dict[str, Any]], dates: List[str], snaps: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    positions = {d: i for i, d in enumerate(dates)}; out = {}
    for h in (5, 20):
        values = []; wins = 0
        for event in ledger:
            if event.get("event") != "new_alert" or str(event.get("date")) == "2026-12-01": continue
            i = positions.get(str(event.get("date")))
            if i is None or i + h >= len(dates): continue
            entry_i = i + 1
            if entry_i >= len(dates): continue
            entry_row = next((r for r in unique_rows(snaps[dates[entry_i]]) if str(r.get("code")) == str(event.get("code"))), None)
            start = num(event.get("fill_price")) or (num(entry_row.get("open")) if entry_row else None) or (num(entry_row.get("last")) if entry_row else None)
            end_row = next((r for r in unique_rows(snaps[dates[i + h]]) if str(r.get("code")) == str(event.get("code"))), None); kc0 = next((num(r.get("open")) or num(r.get("last")) for r in snaps[dates[entry_i]].get("indices", []) if str(r.get("code")) == "000688"), None); kc1 = next((num(r.get("last")) for r in snaps[dates[i + h]].get("indices", []) if str(r.get("code")) == "000688"), None)
            if start in (None, 0) or not end_row or kc0 in (None, 0) or kc1 is None: continue
            excess = (num(end_row.get("last")) / start - 1) * 100 - (kc1 / kc0 - 1) * 100
            values.append(excess); wins += excess > 0
        n = len(values); out[f"T+{h}"] = {"avg_excess_kc50_pct": round(sum(values) / n, 2) if n else None, "win_rate_pct": round(wins / n * 100, 2) if n else None, "n": n, "sample_sufficient": n >= 10, "note": "" if n >= 10 else "样本积累中（n<10），暂不下统计结论"}
    return out


def run(snapshot_file: Optional[Path] = None, ephemeral_out: Optional[Path] = None, backfill: bool = False) -> Dict[str, Any]:
    rules = load_json(STATIC_DIR / "alert_rules.json", {}); tags = load_json(STATIC_DIR / "stock_tags.json", {})
    index = load_json(SNAPSHOT_DIR / "index.json", {}); entries = sorted(index.get("snapshots", []), key=lambda x: str(x.get("date"))); snaps = {str(x["date"]): load_json(SNAPSHOT_DIR / str(x["file"]), {}) for x in entries}
    if snapshot_file:
        snap = load_json(snapshot_file, {}); date = snapshot_date(snap); previous = snaps.get(max((d for d in snaps if d < date), default=""), {})
    else:
        date = str(index.get("latest") or ""); snap = snaps.get(date, {}); previous = snaps.get(max((d for d in snaps if d < date), default=""), {})
    result = reconcile_watchlist(snap, screen_three_pools(snap, previous, rules), read_ledger(), rules, previous, snaps, sorted(snaps))
    if ephemeral_out:
        ephemeral_out.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"); return result
    if backfill:
        ledger = read_ledger()
        for d in sorted(x for x in snaps if x >= "2026-12-02"):
            prev = snaps.get(max((x for x in snaps if x < d), default=""), {})
            outcome = reconcile_watchlist(snaps[d], screen_three_pools(snaps[d], prev, rules), ledger, rules, prev, snaps, sorted(snaps))
            for item in outcome["new_alerts"]:
                ledger.append(dict(item, event="new_alert", date=d, entry_price=item.get("entry_price", item.get("last")), entry_stop_price=item.get("stop_price"), entry_regime=item.get("regime")))
            for item in outcome["invalidated_today"]: ledger.append(dict(item, event="invalidated", code=item["code"]))
            result = outcome
    else:
        ledger = read_ledger()
        if date and date >= "2026-12-02":
            for item in result["new_alerts"]:
                ledger.append(dict(item, event="new_alert", date=date, entry_price=item.get("entry_price", item.get("last")), entry_stop_price=item.get("stop_price"), entry_regime=item.get("regime")))
            for item in result["invalidated_today"]:
                ledger.append(dict(item, event="invalidated", code=item["code"]))
    SIGNAL_DIR.mkdir(parents=True, exist_ok=True)
    existing = {json.dumps(x, ensure_ascii=False, sort_keys=True) for x in read_ledger()}
    with LEDGER.open("a", encoding="utf-8") as fh:
        for item in ledger:
            encoded = json.dumps(item, ensure_ascii=False, sort_keys=True)
            if encoded not in existing:
                fh.write(encoded + "\n")
                existing.add(encoded)
    final_ledger = read_ledger()
    result["history_stats"] = _stats(final_ledger, sorted(snaps), snaps)
    result["recent_history"] = list(reversed(final_ledger[-30:]))
    LATEST.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return result


def self_test() -> None:
    rules = load_json(STATIC_DIR / "alert_rules.json", {}); base = {"_meta": {"asof_date": "2026-12-14", "is_intraday": True, "quote_ts_bjt": "2026-12-14 14:30:00 BJT"}, "_derived": {"sector_regimes": [{"name": "A", "regime": "S2"}, {"name": "B", "regime": "S0"}]}, "stocks": []}
    assert evaluate_market_gate(base, rules)["mode"] == "cautious"
    index_gate = dict(base, indices=[{"code": "000001", "above_ma60": True, "above_ma20": True}, {"code": "000688", "above_ma60": True, "above_ma20": False}, {"code": "399006", "above_ma60": False, "above_ma20": False}])
    active_gate = evaluate_market_gate(index_gate, rules)
    assert active_gate["mode"] == "active" and active_gate["gross_cap"] == 1.0 and active_gate["ma60_up_cnt"] == 2
    assert abs(elapsed_ratio("2026-12-14 14:30:00 BJT") - 0.875) < 0.001
    row = {"code": "X", "name": "测试", "sector": "A", "last": 10, "prev_close": 9.5, "amount_yi": 3, "avg_amount_20d_yi": 2, "cap_yi": 100, "pe_ttm": 10, "pb": 1, "rs5_kc50_pct": 2, "rs20_kc50_pct": 2, "up_lo52_pct": 20, "w3_pos_pct": 50, "dd_hi52_pct": -10, "vol20_ann_pct": 20, "above_ma20": True, "above_ma60": True, "ma20_slope_pct": 1, "ma60_slope_pct": 1, "ma20": 9, "ma60": 8, "bias_ma20_z": 0.2, "regime": "S2"}
    base["stocks"] = [row]; base["_derived"]["sector_regimes"] = [{"name": "A", "regime": "S2"}, {"name": "B", "regime": "S1"}]
    assert "stock_s0_ratio" in evaluate_market_gate(base, rules)
    assert not _hard_ok(dict(row, amount_yi=0), {"track_tier": "core"}, rules["pools"]["breakout"])
    assert _catalyst_reasons("A", dt.date(2026, 12, 14), {"use_car_gate": False}, {}, {}, [], {"matrices": {"A": {"season_clustered": {"window_0_20": {"mean_car_pct": 5}}}}}) == []
    rules["pools"]["breakout"]["min_score"] = 50
    tags = {"X": {"track_tier": "core", "is_cyclical": False}}
    found = screen_three_pools(base, {"stocks": [dict(row, regime="S1")]}, rules, {"stock_tags": tags, "ref_boards": {}, "catalyst_status": {}, "earnings": [], "event_study_car": {}})
    assert found and found[0]["primary_pool"] == "breakout"
    assert "sector_regime" in found[0] and found[0]["sector_regime"] == "S2"
    tp_rules = json.loads(json.dumps(rules)); tp_rules["pools"]["breakout"]["enabled"] = False; tp_rules["pools"]["catalyst"]["enabled"] = False; tp_rules["pools"]["trend_pullback"]["min_tp_score"] = 0
    tp1 = dict(row, code="TP1", name="主升一号", sector="光模块", regime="S3", ret20_series=[-1, 0, 1, 2], rs60_kc50_pct=5, atr14_pct=2.0)
    tp2 = dict(row, code="TP2", name="主升二号", sector="国产AI芯片", regime="S3", ret20_series=[-1, 0.1, 1.1, 2.1], rs60_kc50_pct=4, atr14_pct=4.0)
    tp_out = screen_three_pools({"_meta": {"asof_date": "2026-12-14"}, "_derived": {"sector_regimes": [{"name": "光模块", "regime": "S3"}, {"name": "国产AI芯片", "regime": "S3"}]}, "stocks": [tp1, tp2]}, None, tp_rules, {"stock_tags": {"TP1": tags["X"], "TP2": tags["X"]}})
    assert tp_out and tp_out[0]["primary_pool"] == "trend_pullback" and tp_out[0]["suggested_weight_pct"] > 0 and _LAST_CORR_DEDUPED and _LAST_CORR_DEDUPED[0]["corr"] > 0.78
    # V3.6 双金工规则自测：S4+赛道拥挤≥90%拦截，缩量比>1.25过滤
    s4_crowded = dict(tp1, code="TP3", name="拥挤过热股", regime="S4", shrink_5_20=0.9)
    s3_spike = dict(tp1, code="TP4", name="放量砸盘股", regime="S3", shrink_5_20=1.6)
    s3_calm = dict(tp1, code="TP5", name="健康缩量股", regime="S3", shrink_5_20=0.82)
    v36_out = screen_three_pools({"_meta": {"asof_date": "2026-12-14"}, "_derived": {"sector_regimes": [{"name": "光模块", "regime": "S4", "crowd_pct": 95.0}]}, "stocks": [s4_crowded, s3_spike, s3_calm]}, None, tp_rules, {"stock_tags": {"TP3": tags["X"], "TP4": tags["X"], "TP5": tags["X"]}})
    assert [x["code"] for x in v36_out] == ["TP5"] and _LAST_CROWD_BLOCKED and _LAST_CROWD_BLOCKED[0]["code"] == "TP3"
    limited = dict(rules); limited["market_gate"] = dict(rules["market_gate"], max_per_sector=0); assert screen_three_pools(base, None, limited, {"stock_tags": tags}) == []
    ledger = [{"event": "new_alert", "date": "2026-12-13", "code": "X", "entry_price": 10, "entry_stop_price": 9.8, "entry_regime": "S2"}]
    invalid = reconcile_watchlist({"_meta": {"asof_date": "2026-12-14"}, "stocks": [dict(row, last=9.7, regime="S0")]}, [], ledger, rules)
    assert invalid["invalidated_today"] and invalid["invalidated_today"][0]["exit_reason"]
    fill_snaps = {"2026-12-13": {"_meta": {"asof_date": "2026-12-13"}, "stocks": [dict(row, code="X", last=10, open=10)]}, "2026-12-14": {"_meta": {"asof_date": "2026-12-14"}, "stocks": [dict(row, code="X", last=12, open=11, regime="S2")]}}
    filled = reconcile_watchlist(fill_snaps["2026-12-14"], [], ledger, rules, None, fill_snaps, sorted(fill_snaps))
    assert filled["tracking_watchlist"][0]["fill_price"] == 11 and filled["tracking_watchlist"][0]["fill_status"] == "filled_next_open"
    with tempfile.TemporaryDirectory(prefix="screen-alerts-selftest-") as tmp:
        snapshot_path = Path(tmp) / "snapshot.json"
        ephemeral_path = Path(tmp) / "alerts.json"
        snapshot_path.write_text(json.dumps(base, ensure_ascii=False), encoding="utf-8")
        ledger_before = LEDGER.read_bytes() if LEDGER.exists() else None
        run(snapshot_file=snapshot_path, ephemeral_out=ephemeral_path)
        ledger_after = LEDGER.read_bytes() if LEDGER.exists() else None
        assert ephemeral_path.exists() and ledger_before == ledger_after
    print("screen_alerts self-test: PASS")


def main() -> int:
    parser = argparse.ArgumentParser(); parser.add_argument("--snapshot-file"); parser.add_argument("--ephemeral-out"); parser.add_argument("--backfill-snapshots", action="store_true"); parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test: self_test(); return 0
    result = run(Path(args.snapshot_file) if args.snapshot_file else None, Path(args.ephemeral_out) if args.ephemeral_out else None, args.backfill_snapshots)
    print(f"screen_alerts: {len(result.get('new_alerts', []))} new, {len(result.get('invalidated_today', []))} invalidated, {len(result.get('tracking_watchlist', []))} tracking")
    return 0


if __name__ == "__main__": raise SystemExit(main())
