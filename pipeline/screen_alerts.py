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
    from record_signals import (build_invalidation_spec, evaluate_invalidation, render_invalidation_text,
                                index_price, score_candidate, sector_of, unique_rows)
except ImportError:
    from pipeline.record_signals import (build_invalidation_spec, evaluate_invalidation, render_invalidation_text,
                                index_price, score_candidate, sector_of, unique_rows)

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


def build_entry_plan(last: Any, stop_price: Any, atr14_pct: Any, is_intraday: bool = False) -> Optional[Dict[str, Any]]:
    """只读执行提示，不参与筛选、仓位或结算。"""
    ref = num(last)
    if ref is None or ref <= 0:
        return None
    atr = num(atr14_pct)
    band_pct = round(min(0.5 * atr, 3.0), 2) if atr is not None and atr > 0 else 2.5
    price_high = round(ref * (1.0 + band_pct / 100.0), 2)
    raw_low = ref * (1.0 - band_pct / 100.0)
    stop = num(stop_price)
    if stop is not None and stop > 0:
        stop_floor = stop * 1.005
        if stop_floor <= ref:
            price_low = round(max(stop_floor, raw_low), 2)
        else:
            price_low = round(min(ref, max(stop, raw_low)), 2)
        abort_below = round(stop, 2)
    else:
        price_low = round(raw_low, 2)
        abort_below = None
    price_low = min(price_low, round(ref, 2))
    price_high = max(price_high, round(ref, 2))
    if is_intraday:
        execution_stage = "intraday_preview"
        action_window = "盘中预览（未落账）· 待 16:50 收盘确认后，于下一交易日开盘执行"
        action_window_short = "盘中预览·待收盘确认后次日开盘"
    else:
        execution_stage = "confirmed_close"
        action_window = "下一交易日开盘（09:25 竞价 / 09:30 开盘）"
        action_window_short = "下一交易日开盘(09:25–09:30)"
    discipline_note = f"高开超+{band_pct:.1f}%不追高"
    if abort_below is not None:
        discipline_note = f"低开破止损({abort_below:.2f})放弃 · {discipline_note}"
    return {
        "execution_stage": execution_stage, "action_window": action_window,
        "action_window_short": action_window_short, "reference_price": round(ref, 2),
        "price_low": price_low, "price_high": price_high, "band_pct": band_pct,
        "abort_below": abort_below, "no_chase_above_pct": band_pct,
        "discipline_note": discipline_note,
    }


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
        item = ref_by_id.get(str(cid), state)
        if item.get("sector") != sector or state.get("status") not in ("upcoming", "approved"):
            continue
        if not (state.get("date_precision") == "day" and state.get("event_date") and state.get("source_url")):
            continue
        due = parse_date(state.get("event_date"))
        if due and dt.timedelta(0) <= due - asof <= dt.timedelta(days=window) and (item.get("grade") == "F" or item.get("isKey") is True):
            reasons.append(f"催化剂 {item.get('title', cid)} 到期 {due.isoformat()}（F/关键）")
    if not reasons or not config.get("use_car_gate", False):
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
        if not num(row.get("last")):
            continue
        spec = build_invalidation_spec(row, regime, entry_price=row["last"], post_entry_high=row["last"])
        if evaluate_invalidation(spec, row, prev.get(code), post_entry_high=row["last"])[0]:
            continue
        invalidation, stop = render_invalidation_text(spec), spec["primary_stop_price"]
        results[code] = {"code": code, "name": row.get("name"), "sector": sector, "sector_regime": sector_regime_map.get(sector, "—"), "sector_crowd_pct": sector_crowd_map.get(sector), "shrink_5_20": num(row.get("shrink_5_20")), "track_tier": tag.get("track_tier"), "primary_pool": primary, "matched_pools": matched, "score": score, "tp_score": tp_scores.get(code), "engine_bucket": engine_of_sector(sector), "regime": regime, "last": row.get("last"), "chg_pct": row.get("chg_pct"), "avg_amount_20d_yi": row.get("avg_amount_20d_yi"), "stop_price": stop,
                         "entry_plan": build_entry_plan(row.get("last"), stop, row.get("atr14_pct"), intraday),
                         "invalidation": invalidation, "invalidation_spec": spec, "ret20_series": row.get("ret20_series"), "atr14_pct": row.get("atr14_pct"), "trigger_reasons": [x for pool in matched for x in reasons[pool]]}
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


def is_limit_down_locked(code: str, row: Dict[str, Any]) -> bool:
    limit = 0.198 if str(code).startswith(("688", "689", "300", "301")) else 0.098
    prev, op, last = (num(row.get(k)) for k in ("prev_close", "open", "last"))
    return bool(prev and prev > 0 and op is not None and last is not None
                and op <= prev * (1 - limit + 0.002) and last <= op * 1.001)


def _row(snap, code):
    return next((r for r in unique_rows(snap) if str(r.get("code")) == code), {})


def _position(entry, snap, previous_snap, snaps, dates):
    """从正式收盘序列恢复持仓，避免依赖上次运行的进程状态或写入盘中预览。"""
    code, today = str(entry["code"]), snapshot_date(snap)
    signal_date = entry["date"]
    signal = _row(snaps.get(signal_date, {}), code)
    regime = entry.get("entry_regime") or entry.get("regime")
    fill, filled = num(entry.get("fill_price")), entry.get("fill_date")
    high = num(entry.get("post_entry_high"))
    pending = entry.get("pending_exit_from")
    reason = entry.get("pending_exit_reason")
    original = entry.get("invalidation_spec") or signal or entry
    prev = signal
    current = dict(entry)
    for day in [d for d in dates if signal_date < d < today] + [today]:
        if day <= signal_date or (filled and day < filled):
            continue
        daily = snap if day == today else snaps[day]
        row = _row(daily, code)
        if day == today and previous_snap is not None:
            prev = _row(previous_snap, code)
        last = num(row.get("last"))
        preview = bool((daily.get("_meta") or {}).get("is_intraday"))
        if not fill:
            fill = num(row.get("open")) or (None if preview else last)
            if not fill:
                prev = row
                continue
            filled = day
            current["fill_status"] = "filled_next_open" if num(row.get("open")) else "filled_next_close"
        filled = filled or day
        days = (parse_date(day) - parse_date(filled)).days
        current.update(fill_price=fill, fill_date=filled, days_held=days,
                       current_price=last, current_regime=row.get("regime"),
                       current_ret_pct=round((last / fill - 1) * 100, 2) if last is not None else None)
        if preview:
            continue
        if pending and day > pending and day > filled:
            price = num(row.get("open")) or last
            if price and not is_limit_down_locked(code, row):
                return {"code": code, "name": entry.get("name") or row.get("name"),
                        "primary_pool": entry.get("primary_pool"), "signal_date": signal_date,
                        "fill_price": fill, "fill_date": filled, "trigger_date": pending,
                        "date": day, "exit_date": day, "exit_price": price, "exit_basis": "next_open",
                        "days_held": days, "exit_reason": reason, "ret_pct": round((price / fill - 1) * 100, 2)}
        high = max(high or fill, last or fill)
        # 入场 ATR 和低点固定，均线逐日取当日值。
        inputs = dict(original, ma20=row.get("ma20"), ma60=row.get("ma60"))
        if "atr14_pct" not in inputs:
            inputs["atr14_pct"] = row.get("atr14_pct")
        if "low_10d" not in inputs:
            inputs["low_10d"] = row.get("low_10d")
        spec = build_invalidation_spec(inputs, regime, fill, high)
        current.update(post_entry_high=high, invalidation_spec=spec,
                       stop_price=spec["primary_stop_price"], invalidation=render_invalidation_text(spec))
        if not pending:
            triggered, reason = evaluate_invalidation(spec, row, prev, high)
            if triggered:
                pending = day
                current.update(pending_exit_from=day, pending_exit_reason=reason, exit_status="pending_next_open")
        prev = row
    return current


def reconcile_watchlist(snap: Dict[str, Any], candidates: List[Dict[str, Any]], ledger: List[Dict[str, Any]], rules: Dict[str, Any], previous_snap: Optional[Dict[str, Any]] = None, snaps: Optional[Dict[str, Dict[str, Any]]] = None, dates: Optional[List[str]] = None) -> Dict[str, Any]:
    today = snapshot_date(snap)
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
        position = _position(entry, snap, previous_snap, snaps or {}, dates or sorted(snaps or {}))
        if position.get("exit_date"):
            invalidated.append(position)
            invalid_recent[code] = position["exit_date"]
        else:
            position["suggested_min_hold_days"] = int(rules.get("market_gate", {}).get("min_hold_days", 15))
            tracking.append(position)
    pending = [x for x in tracking if x.get("pending_exit_from")]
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
    return {"asof_date": today, "is_intraday": bool((snap.get("_meta") or {}).get("is_intraday", False)), "entry_price_basis": "next_open", "market_gate": gate, "new_alerts": new_alerts, "corr_deduped": list(_LAST_CORR_DEDUPED), "crowd_blocked": list(_LAST_CROWD_BLOCKED), "pending_exits": pending, "invalidated_today": invalidated, "tracking_watchlist": tracking, "disclaimer": "量化观察候选，不构成投资建议"}


def _stats(ledger: List[Dict[str, Any]], dates: List[str], snaps: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    positions = {d: i for i, d in enumerate(dates)}
    # 同一代码可多次入池，旧账本无 signal_date 时按事件顺序配对。
    exits, active, out = {}, {}, {}
    for event in ledger:
        code = str(event.get("code"))
        if event.get("event") == "new_alert":
            active[code] = event["date"]
        elif event.get("event") == "invalidated":
            exits[code, event.get("signal_date") or active.get(code)] = event
            active.pop(code, None)
    for h in (5, 20):
        values, returns, early = [], [], 0
        for event in ledger:
            if event.get("event") != "new_alert" or event["date"] == "2026-12-01":
                continue
            i = positions.get(event["date"])
            if i is None or i + h >= len(dates):
                continue
            code, target = str(event["code"]), dates[i + h]
            closed = exits.get((code, event["date"]), {})
            exit_day = closed.get("exit_date")
            use_exit = bool(exit_day and exit_day <= target)
            entry_day = event.get("fill_date") or closed.get("fill_date") or dates[i + 1]
            if entry_day > target:
                continue
            entry = _row(snaps[entry_day], code)
            start = num(event.get("fill_price")) or num(closed.get("fill_price")) or num(entry.get("open")) or num(entry.get("last"))
            end = num(closed.get("exit_price")) if use_exit else num(_row(snaps[target], code).get("last"))
            kc0 = index_price(snaps[entry_day], "000688", prefer_open=True)
            kc1 = index_price(snaps.get(exit_day if use_exit else target, {}), "000688", prefer_open=use_exit)
            if not start or end is None or not kc0 or kc1 is None:
                continue
            returns.append((end / start - 1) * 100)
            values.append(returns[-1] - (kc1 / kc0 - 1) * 100)
            early += int(use_exit)
        n = len(values)
        out[f"T+{h}"] = {
            "caliber": "alerts_only_with_early_exit", "closed_early_n": early,
            "avg_ret_pct": round(sum(returns) / n, 2) if n else None,
            "avg_excess_kc50_pct": round(sum(values) / n, 2) if n else None,
            "win_rate_pct": round(sum(v > 0 for v in values) / n * 100, 2) if n else None,
            "n": n, "sample_sufficient": n >= 10,
            "note": "" if n >= 10 else "样本积累中（n<10），暂不下统计结论"}
    return out


def _validate_replay(ledger, snaps, dates):
    for event in ledger:
        if event["event"] == "invalidated":
            if not event["exit_date"] > event["fill_date"]:
                raise AssertionError(f"T+1 违规：{event}")
        elif event["event"] == "new_alert":
            i, code = dates.index(event["date"]), event["code"]
            row = _row(snaps[dates[i]], code)
            prev = _row(snaps[dates[i - 1]], code) if i else None
            if evaluate_invalidation(event["invalidation_spec"], row, prev, row["last"])[0]:
                raise AssertionError(f"入池即失效：{event}")


def run(snapshot_file: Optional[Path] = None, ephemeral_out: Optional[Path] = None,
        backfill: bool = False, rebuild_ledger: bool = False, *, signal_dir: Path = SIGNAL_DIR) -> Dict[str, Any]:
    if rebuild_ledger and (snapshot_file or ephemeral_out or backfill):
        raise ValueError("--rebuild-ledger 仅支持独立执行")
    rules = json.loads((STATIC_DIR / "alert_rules.json").read_text(encoding="utf-8"))
    index = json.loads((SNAPSHOT_DIR / "index.json").read_text(encoding="utf-8"))
    snaps = {}
    for item in index["snapshots"]:
        if item.get("is_intraday"):
            continue
        daily = json.loads((SNAPSHOT_DIR / item["file"]).read_text(encoding="utf-8"))
        if not (daily.get("_meta") or {}).get("is_intraday"):
            if snapshot_date(daily) != item["date"]:
                raise ValueError(f"快照日期与索引不符：{item['file']}")
            snaps[item["date"]] = daily
    dates = sorted(snaps)
    ledger_path, latest_path = signal_dir / LEDGER.name, signal_dir / LATEST.name
    ledger = [] if rebuild_ledger else read_ledger(ledger_path)
    initial = len(ledger)
    if (backfill or rebuild_ledger) and not ephemeral_out:
        since = max((x["date"] for x in ledger), default="")
        work = [snaps[d] for d in dates if d >= "2026-12-02" and d > since]
        if not work and backfill:
            return load_json(latest_path, {})
    else:
        work = [load_json(snapshot_file, {}) if snapshot_file else snaps[dates[-1]]]
    if not work:
        raise ValueError("没有可回放的正式快照")
    for snap in work:
        date = snapshot_date(snap)
        if not date or (not ephemeral_out and (snap.get("_meta") or {}).get("is_intraday")):
            raise ValueError("正式账本仅接受有日期的收盘快照")
        previous = snaps.get(max((d for d in dates if d < date), default=""), {})
        candidates = screen_three_pools(snap, previous, rules)
        result = reconcile_watchlist(snap, candidates, ledger, rules, previous, snaps, dates)
        if not ephemeral_out and date >= "2026-12-02":
            for item in result["new_alerts"]:
                ledger.append(dict(item, event="new_alert", date=date, entry_stop_price=item["stop_price"],
                                   entry_regime=item["regime"]))
            for item in result["invalidated_today"]:
                ledger.append(dict(item, event="invalidated"))
    result["history_stats"] = _stats(ledger, dates, snaps)
    result["recent_history"] = list(reversed(ledger[-30:]))
    payload = json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    if ephemeral_out:
        ephemeral_out.write_text(payload, encoding="utf-8")
        return result
    signal_dir.mkdir(parents=True, exist_ok=True)
    if rebuild_ledger:
        _validate_replay(ledger, snaps, dates)
        with tempfile.TemporaryDirectory(dir=signal_dir) as tmp:
            staged = Path(tmp) / ledger_path.name
            staged.write_text("".join(json.dumps(x, ensure_ascii=False, sort_keys=True) + "\n" for x in ledger), encoding="utf-8")
            for path in (ledger_path, latest_path):
                if path.exists():
                    path.with_suffix(path.suffix + ".bak").write_bytes(path.read_bytes())
            staged.replace(ledger_path)
    else:
        with ledger_path.open("a", encoding="utf-8") as fh:
            for event in ledger[initial:]:
                fh.write(json.dumps(event, ensure_ascii=False, sort_keys=True) + "\n")
    latest_path.write_text(payload, encoding="utf-8")
    return result


def self_test() -> None:
    assert build_entry_plan(0, None, None) is None and build_entry_plan("nan", None, None) is None
    close = build_entry_plan(100, 98, 10)
    assert close["execution_stage"] == "confirmed_close" and "09:25" in close["action_window"]
    assert (close["band_pct"], close["price_low"], close["price_high"]) == (3.0, 98.49, 103)
    assert close["discipline_note"] == "低开破止损(98.00)放弃 · 高开超+3.0%不追高"
    preview = build_entry_plan(100, None, 2, True)
    assert preview["execution_stage"] == "intraday_preview" and "16:50" in preview["action_window"]
    assert (preview["band_pct"], preview["price_low"], preview["price_high"]) == (1, 99, 101)
    assert preview["discipline_note"] == "高开超+1.0%不追高"
    assert build_entry_plan(100, 99.9, None)["price_low"] == 99.9
    assert build_entry_plan(100, 101, 0)["price_low"] == 100
    assert build_entry_plan(100, None, None)["band_pct"] == 2.5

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
    ref = {"catalysts": [{"id": "a", "sector": "A", "grade": "F"}]}
    state = {"status": "upcoming", "due_date": "2026-12-31", "date_precision": "quarter"}
    def reasons():
        return _catalyst_reasons("A", dt.date(2026, 12, 22), {}, ref, {"items": {"a": state}}, [], {})
    assert not reasons()
    state.update(date_precision="day", event_date="2026-12-23", due_date="2027-12-31")
    assert not reasons()
    state["source_url"] = "https://example.invalid/source"
    assert reasons() and "2026-12-23" in reasons()[0]
    state["date_precision"] = "month"
    assert not reasons()

    s2 = build_invalidation_spec(dict(row, atr14_pct=3, ma20=9.9), "S2")
    below = dict(row, last=9.8, ma20=9.9)
    assert math.isclose(s2["primary_stop_price"], 9.4) and "连续2日" in render_invalidation_text(s2)
    assert not evaluate_invalidation(s2, below, dict(below, ma20=9.7))[0]
    assert evaluate_invalidation(s2, below, below)[0]
    assert evaluate_invalidation(s2, dict(below, last=9.3))[0]
    s3 = build_invalidation_spec(dict(tp1, high_20d=30), "S3")
    assert s3["trailing_high"] == 10 and s3["primary_stop_price"] == 9.5
    assert not evaluate_invalidation(s3, tp1)[0]
    assert evaluate_invalidation(s3, tp1, post_entry_high=11)[0]
    assert not evaluate_invalidation(s3, dict(tp1, last=9), post_entry_high=9)[0]
    assert not screen_three_pools(dict(base, stocks=[dict(tp1, ma60=11)]), None, tp_rules,
                                  {"stock_tags": {"TP1": tags["X"]}})

    ledger = [{"event": "new_alert", "date": "2026-12-13", "code": "X", "entry_price": 10,
               "entry_stop_price": 9.9, "entry_regime": "S2", "invalidation_spec": s2}]
    dates = [(dt.date(2026, 12, 13) + dt.timedelta(days=i)).isoformat() for i in range(21)]
    snaps = {d: {"_meta": {"asof_date": d}, "stocks": [dict(row, open=10)],
                 "indices": [{"code": "000688", "open": 100, "last": 120}]} for d in dates}
    snaps[dates[1]]["stocks"] = [dict(row, open=10, last=9.7, regime="S0")]
    locked = dict(row, open=8.73, last=8.73, prev_close=9.7)
    assert is_limit_down_locked("600176", locked) and not is_limit_down_locked("688981", locked)
    assert is_limit_down_locked("301001", dict(locked, open=7.76, last=7.76))
    snaps[dates[2]]["stocks"] = [locked]
    snaps[dates[3]]["stocks"] = [dict(row, open=9, last=9.5)]
    snaps[dates[3]]["indices"][0]["open"] = 102
    def check(i):
        return reconcile_watchlist(snaps[dates[i]], [], ledger, rules, snaps[dates[i-1]], snaps, dates)
    for i in (1, 2):
        outcome = check(i)
        assert not outcome["invalidated_today"]
        pending = outcome["pending_exits"][0]
        assert pending["pending_exit_from"] == dates[1] and pending["exit_status"] == "pending_next_open"
    exit_item = check(3)["invalidated_today"][0]
    assert exit_item["exit_date"] == dates[3] > exit_item["fill_date"] == exit_item["trigger_date"] == dates[1]
    assert exit_item["exit_basis"] == "next_open" and exit_item["exit_price"] == 9 and exit_item["ret_pct"] == -10
    ledger.append(dict(exit_item, event="invalidated"))
    for h in _stats(ledger, dates, snaps).values():
        assert h["n"] == h["closed_early_n"] == 1 and h["avg_excess_kc50_pct"] == -12
        assert h["caliber"] == "alerts_only_with_early_exit" and h["win_rate_pct"] == 0
    fill_snaps = {"2026-12-13": {"_meta": {"asof_date": "2026-12-13"}, "stocks": [dict(row, code="X", last=10, open=10)]}, "2026-12-14": {"_meta": {"asof_date": "2026-12-14"}, "stocks": [dict(row, code="X", last=12, open=11, regime="S2")]}}
    filled = reconcile_watchlist(fill_snaps["2026-12-14"], [], ledger[:1], rules, None, fill_snaps, sorted(fill_snaps))
    assert filled["tracking_watchlist"][0]["fill_price"] == 11 and filled["tracking_watchlist"][0]["fill_status"] == "filled_next_open"
    with tempfile.TemporaryDirectory(prefix="screen-alerts-selftest-") as tmp:
        snapshot_path = Path(tmp) / "snapshot.json"
        ephemeral_path = Path(tmp) / "alerts.json"
        snapshot_path.write_text(json.dumps(base, ensure_ascii=False), encoding="utf-8")
        ledger_before = LEDGER.read_bytes() if LEDGER.exists() else None
        preview = run(snapshot_file=snapshot_path, ephemeral_out=ephemeral_path)
        assert "history_stats" in preview and "recent_history" in preview
        replay = run(rebuild_ledger=True, signal_dir=Path(tmp))
        assert not replay["is_intraday"] and (Path(tmp) / LATEST.name).exists()
        _validate_replay(ledger, snaps, dates)
        for invalid in (dict(ledger[1], exit_date=dates[1]), dict(ledger[0], invalidation_spec=build_invalidation_spec({"low_10d": 11}, "S1"))):
            try:
                _validate_replay([invalid], snaps, dates)
            except AssertionError:
                continue
            raise AssertionError("未拦截违规回放记录")
        ledger_after = LEDGER.read_bytes() if LEDGER.exists() else None
        assert ephemeral_path.exists() and ledger_before == ledger_after
    print("screen_alerts self-test: PASS")


def main() -> int:
    parser = argparse.ArgumentParser(); parser.add_argument("--snapshot-file"); parser.add_argument("--ephemeral-out"); parser.add_argument("--backfill-snapshots", action="store_true"); parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--rebuild-ledger", action="store_true", help="备份后按正式收盘快照重建预警账本")
    args = parser.parse_args()
    if args.self_test: self_test(); return 0
    result = run(Path(args.snapshot_file) if args.snapshot_file else None, Path(args.ephemeral_out) if args.ephemeral_out else None, args.backfill_snapshots, args.rebuild_ledger)
    print(f"screen_alerts: {len(result.get('new_alerts', []))} new, {len(result.get('invalidated_today', []))} invalidated, {len(result.get('tracking_watchlist', []))} tracking")
    return 0


if __name__ == "__main__": raise SystemExit(main())
