#!/usr/bin/env python3
"""C2C 传导台 2.0 · 飞书自定义机器人交互卡片推送脚本（零第三方依赖）。

环境变量：
  FEISHU_WEBHOOK / FEISHU_WEBHOOK_URL : 飞书群自定义机器人 Webhook URL（必填，--dry-run 可省）
  FEISHU_SECRET                       : 可选，若机器人开启「签名校验」则填写密钥（自动计算 HMAC-SHA256）
  C2C_SITE_URL                        : 可选，在线看板 URL（如 https://<user>.github.io/<repo>/），用于卡片底部直达按钮

用法：
  python3 pipeline/notify_feishu.py --dry-run
  FEISHU_WEBHOOK="https://open.feishu.cn/open-apis/bot/v2/hook/xxx" python3 pipeline/notify_feishu.py
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import json
import os
import re
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional

if __package__:
    from .record_signals import compute_top_candidates
    from .screen_alerts import build_entry_plan
else:
    from record_signals import compute_top_candidates
    from screen_alerts import build_entry_plan

ROOT = Path(__file__).resolve().parent.parent
SNAPSHOT_DIR = ROOT / "public" / "data" / "snapshots"
STATIC_DIR = ROOT / "public" / "data" / "static"
SIGNALS_DIR = ROOT / "public" / "data" / "signals"


def load_json(path: Path) -> Dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def fmt_pct(val: Any) -> str:
    if not isinstance(val, (int, float)):
        return "—"
    sign = "+" if val > 0 else ""
    return f"{sign}{val:.2f}%"


def fmt_num(val: Any, digits: int = 2) -> str:
    if not isinstance(val, (int, float)):
        return "—"
    return f"{val:,.{digits}f}"


def _color_pct(val: Any) -> str:
    if not isinstance(val, (int, float)):
        return "<font color='grey'>—</font>"
    if val > 0:
        return f"<font color='red'>+{val:.2f}%</font>"
    if val < 0:
        return f"<font color='green'>{val:.2f}%</font>"
    return "<font color='grey'>0.00%</font>"


REGIME_COLORS = {"S0": "neutral", "S1": "turquoise", "S2": "blue", "S3": "red", "S4": "orange"}


def _regime_tag(code: Any) -> str:
    value = str(code or "—")
    label = REGIME_LABELS.get(value, value)
    color = REGIME_COLORS.get(value, "neutral")
    return f"<text_tag color='{color}'>{label}</text_tag>"


def _md(content: str, align: str = "left", size: str = "normal") -> Dict[str, Any]:
    return {"tag": "markdown", "content": content, "text_align": align, "text_size": size}


def _col(elements: List[Dict[str, Any]], width: str = "weighted", weight: int = 1, align: str = "center", padding: str = "") -> Dict[str, Any]:
    result: Dict[str, Any] = {"tag": "column", "width": width, "vertical_align": align, "elements": elements}
    if width == "weighted":
        result["weight"] = weight
    if padding:
        result["padding"] = padding
    return result


def _columns(columns: List[Dict[str, Any]], background: str = "default", spacing: str = "8px") -> Dict[str, Any]:
    return {
        "tag": "column_set", "flex_mode": "none", "background_style": background,
        "horizontal_spacing": spacing, "columns": columns,
    }


def _compact_invalidation(text: str) -> str:
    raw = str(text or "—")

    def value(pattern: str) -> str:
        match = re.search(pattern, raw)
        return match.group(1) if match else "—"

    if "MA20" in raw:
        return f"连2日破MA20({value(r'MA20[（(]([^）)]+)')}) / 破止损({value(r'止损位[（(]([^）)]+)')}) / 退回S0"
    if "MA60" in raw and "回撤" in raw:
        return f"破MA60({value(r'MA60[（(]([^）)]+)')}) / 破回撤止损({value(r'回撤[^（(]*[（(]([^）)]+)')})"
    if "近10日低点" in raw:
        return f"破10日低({value(r'近10日低点[（(]([^）)]+)')}) / 破止损({value(r'止损位[（(]([^）)]+)')})"
    return re.sub(r"（任一触发即失效）|\(任一触发即失效\)", "", raw).replace("跌破", "破").strip() or "—"


def compute_sector_summary(snap: Dict[str, Any]) -> List[Dict[str, Any]]:
    """按赛道内唯一代码去重计算均涨跌（避免跨金属/跨子类重复标的多重计权）。"""
    buckets: Dict[str, Dict[str, float]] = {}
    for row in snap.get("stocks", []):
        sec = row.get("sector") or "其他"
        code = row.get("code")
        chg = row.get("chg_pct")
        if code and isinstance(chg, (int, float)):
            buckets.setdefault(sec, {})[code] = chg
    metal_map: Dict[str, float] = {}
    for row in snap.get("metal", {}).get("stocks", []):
        code = row.get("code")
        chg = row.get("chg_pct")
        if code and isinstance(chg, (int, float)):
            metal_map[code] = chg
    if metal_map:
        buckets["上游小金属"] = metal_map

    out = []
    for sec, code_map in buckets.items():
        vals = list(code_map.values())
        if vals:
            out.append({"sector": sec, "avg_chg": round(sum(vals) / len(vals), 2), "n": len(vals)})
    out.sort(key=lambda x: x["avg_chg"], reverse=True)
    return out


def sector_regimes(snap: Dict[str, Any]) -> List[Dict[str, Any]]:
    """唯一状态源：直接透传快照 _derived.sector_regimes。"""
    return list((snap.get("_derived", {}) or {}).get("sector_regimes") or [])


def previous_snapshot(index: Dict[str, Any], latest_date: str) -> Dict[str, Any]:
    dates = sorted(str(x["date"]) for x in index.get("snapshots", []) if str(x["date"]) < latest_date)
    return load_json(SNAPSHOT_DIR / f"{dates[-1]}.json") if dates else {}


def _load_alerts(path: str) -> Dict[str, Any]:
    p = Path(path)
    return load_json(p) if p.exists() else {"new_alerts": [], "invalidated_today": [], "tracking_watchlist": [], "market_gate": {"label": "—"}}


def should_send_intraday(alerts: Dict[str, Any], force_send: bool = False) -> bool:
    return bool(force_send or alerts.get("new_alerts") or alerts.get("invalidated_today"))


POOL_LABELS = {"trend_pullback": "主升回踩", "breakout": "右侧拐点启动", "bottoming": "深跌筑底潜伏", "catalyst": "催化共振窗口"}
ENGINE_LABELS = {"overseas": "出海链", "domestic": "国产链", "resource": "资源盾", "app": "AI应用"}
REGIME_LABELS = {"S0": "S0下跌", "S1": "S1筑底", "S2": "S2萌芽", "S3": "S3主升", "S4": "S4过热"}
REGIME_NOTE = "图例：S0下跌 · S1筑底 · S2萌芽 · S3主升 · S4过热 ｜ 综合分为个股四维同赛道评分(0-100) ｜ 研究监测口径，不构成投资建议"


def _fmt_regime(code: Any) -> str:
    value = str(code or "—")
    return REGIME_LABELS.get(value, value if value != "" else "—")


def _entry_plan(item: Dict[str, Any], mode: str) -> Optional[Dict[str, Any]]:
    return item.get("entry_plan") or build_entry_plan(
        item.get("last"), item.get("stop_price"), item.get("atr14_pct"), mode == "intraday"
    )


def _card_stock(item: Dict[str, Any], index: Optional[int] = None, mode: str = "close") -> Dict[str, Any]:
    name = str(item.get("name") or "—")
    prefix = f"{'①②③'[index]} " if index is not None and index < 3 else ""
    evidence = "；".join(str(x) for x in (item.get("trigger_reasons") or []))[:60] or "—"
    sector = str(item.get("sector") or "—")
    pool = POOL_LABELS.get(str(item.get("primary_pool") or ""), str(item.get("primary_pool") or "—"))
    engine = ENGINE_LABELS.get(str(item.get("engine_bucket") or ""), str(item.get("engine_bucket") or "—"))
    score = fmt_num(item.get("tp_score") if item.get("primary_pool") == "trend_pullback" and item.get("tp_score") is not None else item.get("score"))
    second_line = f"<font color='grey'>{item.get('code') or '—'} · {sector}</font> {_regime_tag(item.get('sector_regime'))} <font color='grey'>· {pool} · </font>**{score}分**"
    if item.get("engine_bucket") and item.get("suggested_weight_pct") is not None:
        second_line = f"<font color='grey'>{item.get('code') or '—'} · {sector}</font> {_regime_tag(item.get('sector_regime'))} <font color='grey'>· {engine} · {pool} · </font>**{score}分**<font color='grey'> · 建议 </font>**{fmt_num(item.get('suggested_weight_pct'), 1)}%**"
    top = _columns([
        _col([_md(f"**{prefix}{name}** {_regime_tag(item.get('regime'))}")], weight=3),
        _col([_md(f"**{fmt_num(item.get('last'))}** {_color_pct(item.get('chg_pct'))}", "right")], weight=2),
    ], "default")
    plan = _entry_plan(item, mode)
    guidance = [
        _md(f"⏰ **开仓**：{plan['action_window_short']} ｜ **区间 {fmt_num(plan['price_low'])}–{fmt_num(plan['price_high'])}**（基准 {fmt_num(plan['reference_price'])}）"),
        _md(f"📏 <font color='grey'>{plan['discipline_note']}</font>"),
    ] if plan else []
    return _columns([
        _col([
            top,
            _md(second_line),
            _md(f"📌 {evidence}"),
            *guidance,
            _md(f"🛑 <font color='orange'>{_compact_invalidation(item.get('invalidation', '—'))}</font>"),
        ], weight=1, padding="8px 10px 8px 10px")
    ], "grey")


def _card_panel(title: str, elements: List[Dict[str, Any]]) -> Dict[str, Any]:
    return {
        "tag": "collapsible_panel", "expanded": False, "padding": "8px 10px 8px 10px",
        "border": {"color": "grey", "corner_radius": "6px"},
        "header": {
            "title": _md(title), "vertical_align": "center",
            "icon": {"tag": "standard_icon", "token": "down-small-ccm_outlined", "size": "16px 16px"},
            "icon_position": "right", "icon_expanded_angle": -180,
        },
        "elements": elements,
    }


def _dynamic_panel(path: Path = STATIC_DIR / "dynamic_universe.json") -> Any:
    try:
        data = load_json(path)
    except (OSError, ValueError, TypeError):
        return None
    challengers = data.get("challengers") or []
    demotions = data.get("demotions") or []
    if not challengers and not demotions:
        return None
    lines = []
    for x in challengers[:5]:
        engine = ENGINE_LABELS.get(str(x.get("engine_bucket") or x.get("engine") or ""), str(x.get("engine_bucket") or x.get("engine") or "—"))
        score = fmt_num(x.get("tp_score") if x.get("tp_score") is not None else x.get("score"), 1)
        price = fmt_num(x.get("last", x.get("price")))
        change = _color_pct(x.get("chg_pct"))
        sec = x.get("sector") or x.get("c2c_sector_hint") or x.get("board_name") or "—"
        lines.append(_md(f"**{x.get('name') or '—'}** ({x.get('code') or '—'}) · {sec} · {engine} · {price} {change} · V3.4 {score}分"))
    if demotions:
        lines.append(_md(f"<font color='grey'>降级休眠：{len(demotions)} 只，已移出主动候选池。</font>"))
    return _card_panel(f"**🆕 动态池雷达：新晋黑马 {len(challengers)} / 休眠 {len(demotions)}（点击展开）**", lines or [_md("—")])


def _geopolitics_equip_panel(path: Path = STATIC_DIR / "semi_equip_audit.json") -> Any:
    """独立观察数据异常时不影响正式收盘卡。"""
    try:
        audit = load_json(path)
        scissors, snapshot = audit["engine_scissors"], audit["latest_snapshot"]
        engines = scissors["engines"]
        b1 = next(row for row in engines if row["key"] == "semi_equip")
        crowd, regime = b1["crowd_pct"], b1["regime"]
        flags = ("🔥" if crowd is not None and crowd >= 90 else "") + ("🔄" if regime in ("S2", "S3", "S4") else "")
        title = (f"**🧭 [O] 地缘双引擎与国产设备观察：{flags}设备{regime}·拥挤{fmt_num(crowd, 1)}%"
                 f" ｜ 20日领跑 {scissors['leader_label']}（点击展开）**")
        returns = " · ".join(f"{row['label']} {fmt_pct(row['ret20_pct'])}" for row in engines)
        spreads = " · ".join(f"{label} {fmt_pct(scissors[field])}"
                             for label, field in (("芯片材料", "spread_b_vs_a_20d"),
                                                  ("设备", "spread_b1_vs_a_20d"),
                                                  ("小金属", "spread_c_vs_a_20d")))
        windows = " · ".join(f"{m['title']} 剩 {m['days_remaining']} 天"
                             for m in scissors["upcoming_milestones"] if m["days_remaining"] >= 0)
        chains = " · ".join(f"{row['subchain']} {row['regime']} {fmt_num(row['crowd_pct'], 1)}%"
                            for row in snapshot["subchains"])
        funds = "\n".join(f"{row['code']} {row['name']} {fmt_num(row['last'], 3)} {fmt_pct(row['chg_pct'])} {row['regime']}"
                          for row in snapshot["etfs"])
        panel = _card_panel(title, [
            _md(f"**近20日 · {scissors['asof_date']}** {returns}\n相对出海链 {spreads}\n{scissors['summary_zh']}"),
            _md(f"**前瞻** {windows or '暂无'}\n近似窗口，不自动触发催化池"),
            _md(f"**子链状态与拥挤度** 设备{regime} · {fmt_num(crowd, 1)}%\n{chains}"),
            _md(f"**设备 ETF**\n{funds}"),
            _md("<font color='grey'>[O] 仅宏观与轮动观察，不构成 V3.8-Frozen 买点信号</font>"),
        ])
        for block in [panel["header"]["title"], *panel["elements"][:-1]]:
            content = block["content"]
            if content.count("**") != 2 or any(token in content for token in ("`", "full_4d", "<font")):
                return None
        return panel
    except (OSError, ValueError, TypeError, KeyError, StopIteration):
        return None


def _intel_panel(intel_path: Path = SIGNALS_DIR / "intel_latest.json", proposals_path: Path = SIGNALS_DIR / "catalyst_proposals.json") -> Any:
    intel = load_json(intel_path) if intel_path.exists() else {}
    proposals = load_json(proposals_path) if proposals_path.exists() else {}
    industry = intel.get("industry_intel") or []
    announcements = intel.get("stock_announcements") or []
    pending_items = [x for x in (proposals.get("proposals") or []) if x.get("status") == "pending_review"]
    pending = len(pending_items)
    lines: List[Dict[str, Any]] = []
    for item in industry[:3]:
        title = item.get("title_zh") or item.get("title") or "—"
        summary = str(item.get("summary_zh") or "").strip()
        impact = item.get("impact_zh") or "—"
        url = item.get("url") or ""
        link = f" [原文]({url})" if url else ""
        detail = f"{summary[:110]}..." if len(summary) > 110 else summary
        body_text = f"{detail}｜{impact}" if detail and detail != title else impact
        lines.append(_md(f"**[O] {title}**\n{body_text}{link}"))
    summaries = [x for x in announcements if x.get("risk_level") in ("positive", "neutral")]
    if summaries:
        lines.append(_md("**公告摘要**：" + "；".join(f"{x.get('name')}（{x.get('badge')}）{x.get('title')}" for x in summaries[:5])))
    if pending:
        dates = [str(x.get("event_date") or x.get("due_date") or "待确认") for x in pending_items]
        lines.append(_md(f"<font color='orange'>待人工审核催化剂提议：{pending} 条（事件日：{'、'.join(dates[:3])}）</font>"))
    if not lines:
        lines.append(_md("<font color='grey'>今日暂无可展示的硬核产业情报或公告摘要。</font>"))
    return _card_panel("**📡 C2C 硬核产业情报与公告雷达（点击展开）**", lines)


def _proposal_alert_panel(proposals_path: Path = SIGNALS_DIR / "catalyst_proposals.json") -> Any:
    if not proposals_path.exists():
        return None
    data = load_json(proposals_path)
    items = [x for x in (data.get("proposals") or []) if x.get("status") == "pending_review"]
    if not items:
        return None
    rows = []
    for x in items[:5]:
        ev_date = str(x.get("event_date") or x.get("due_date") or "待确认").replace("`", "")
        title = str(x.get("title") or "—").replace("`", "").replace("**", "")
        url = x.get("url") or ""
        link = f" [原文]({url})" if url else ""
        rows.append(f"· **{ev_date}**　{title}{link}")
    return _columns([_col([_md(f"**📅 需你确认的精确日期催化剂（{len(items)} 条）**\n" + "\n".join(rows))], weight=1, padding="8px 10px 8px 10px")], "orange")


def _announcement_alert_panel(intel_path: Path = SIGNALS_DIR / "intel_latest.json") -> Any:
    if not intel_path.exists():
        return None
    data = load_json(intel_path)
    risks = [x for x in (data.get("stock_announcements") or []) if x.get("risk_level") == "risk"]
    if not risks:
        return None
    lines = "\n".join(f"· **{x.get('name')}**（{x.get('code')}）　{x.get('title')}" for x in risks[:8])
    return _columns([_col([_md(f"**📢 持仓/观察池公告排雷提醒**\n{lines}")], weight=1, padding="8px 10px 8px 10px")], "orange")


def _stop_cushion_alert_panel(alerts: Dict[str, Any], threshold_pct: float = 2.0) -> Any:
    tracking = alerts.get("tracking_watchlist") or []
    pending_codes = {str(x.get("code")) for x in (alerts.get("pending_exits") or [])}
    warnings: List[Tuple[float, str]] = []
    for item in tracking:
        code = str(item.get("code") or "")
        if code in pending_codes:
            continue
        cur = item.get("current_price")
        stop = (item.get("invalidation_spec") or {}).get("primary_stop_price") or item.get("stop_price")
        if not isinstance(cur, (int, float)) or not isinstance(stop, (int, float)) or cur <= 0 or stop <= 0:
            continue
        cushion = (cur - stop) / cur * 100.0
        if cushion < threshold_pct:
            name = str(item.get("name") or code).replace("`", "").replace("**", "")
            warnings.append((cushion, f"· **{name}**（{code}）　现价 {fmt_num(cur)} · 主止损 {fmt_num(stop)} · 安全垫 **{cushion:+.1f}%**"))
    if not warnings:
        return None
    warnings.sort(key=lambda x: x[0])
    body = "\n".join(line for _, line in warnings[:5])
    return _columns([_col([_md(f"**⚠️ 持仓临近止损预警（安全垫 < {threshold_pct:.0f}%）**\n{body}")], weight=1, padding="8px 10px 8px 10px")], "orange")


def _card_button_row(site_url: str, items: List[Dict[str, Any]]) -> Dict[str, Any]:
    columns = []
    if site_url:
        for i, item in enumerate([{"name": "打开 C2C 看板", "code": None}, *items[:2]]):
            url = site_url if i == 0 else f"{site_url}#code={item.get('code')}"
            columns.append(_col([{
                "tag": "button",
                "text": {"tag": "plain_text", "content": f"{item.get('name')} ↗"},
                "type": "primary" if i == 0 else "default",
                "size": "small",
                "behaviors": [{"type": "open_url", "default_url": url}],
            }], width="auto"))
    return _columns(columns, "default")


def _alert_section_v2(alerts: Dict[str, Any], mode: str = "close") -> List[Dict[str, Any]]:
    new_items = alerts.get("new_alerts") or []
    invalid = alerts.get("invalidated_today") or []
    tracking = alerts.get("tracking_watchlist") or []
    if mode == "intraday":
        title = "**⚡ V3.8-Frozen 盘中预览信号（未定型 · 待收盘确认）**"
        empty = "当前盘中无新增达标信号（观望即策略）"
    else:
        title = "**⚡ V3.8-Frozen 正式买点信号（下一交易日开盘拟观察）**"
        empty = "今日无新增买点信号（下一交易日无新开仓动作，观望即策略）"
    out = [_md(title, size="notation")]
    if new_items:
        out.extend(_card_stock(x, i, mode) for i, x in enumerate(new_items[:3]))
        if len(new_items) > 3:
            remaining = []
            for x in new_items[3:]:
                line = f"**{x.get('name')}** {_regime_tag(x.get('regime'))}　**{fmt_num(x.get('last'))}** {_color_pct(x.get('chg_pct'))}　{fmt_num(x.get('score'))}分"
                plan = _entry_plan(x, mode)
                if plan:
                    line += f"　区间 {fmt_num(plan['price_low'])}–{fmt_num(plan['price_high'])}"
                remaining.append(_md(line))
            out.append(_card_panel(f"**其余 {len(remaining)} 只达标标的（点击展开）**", remaining))
    else:
        out.append(_md(f"<font color='grey'>{empty}</font>", size="notation"))
    if invalid:
        inv_lines = "\n".join(f"· **{x.get('name')}** ({x.get('code')})　区间 {_color_pct(x.get('ret_pct'))} · <font color='orange'>{x.get('exit_reason')}</font>" for x in invalid)
        out.append(_columns([_col([_md(f"**🔴 失效移出提醒**\n{inv_lines}")], weight=1, padding="8px 10px 8px 10px")], "grey"))
    if tracking:
        compact = " ｜ ".join(f"{x.get('name')}({_color_pct(x.get('current_ret_pct'))}·第{x.get('days_held', 0)}天)" for x in tracking[:8])
        out.append(_md(f"<font color='grey'>跟踪中（{len(tracking)} 只）：</font>{compact}", size="notation"))
    crowd_blocked = alerts.get("crowd_blocked") or []
    if crowd_blocked:
        names = "、".join(f"{x.get('name')}({x.get('sector')})" for x in crowd_blocked[:4])
        out.append(_md(f"<font color='orange'>🔥 V3.6 赛道拥挤度≥90% 已拦截 S4 过热标的：{names}</font>", size="notation"))
    return out


def build_card(site_url: str, mode: str = "close", alerts_file: str = "public/data/signals/alerts_latest.json", intel_file: str = "public/data/signals/intel_latest.json", proposals_file: str = "public/data/signals/catalyst_proposals.json") -> Dict[str, Any]:
    index = load_json(SNAPSHOT_DIR / "index.json")
    delta = load_json(SNAPSHOT_DIR / "delta_latest.json")
    latest_date = index["latest"]
    if delta.get("asof_date") != latest_date:
        raise RuntimeError(f"delta_latest.json 日期 ({delta.get('asof_date')}) 与 index.json 最新日期 ({latest_date}) 不一致，中止推送")
    snap = load_json(SNAPSHOT_DIR / f"{latest_date}.json")
    alerts = _load_alerts(alerts_file)
    indices = delta.get("indices", [])
    by_code = {str(x.get("code")): x for x in indices}
    sh = by_code.get("000001", {})
    sh_chg = sh.get("chg_pct")
    template = ("orange" if alerts.get("invalidated_today") else ("indigo" if alerts.get("new_alerts") else "grey")) if mode == "intraday" else ("red" if isinstance(sh_chg, (int, float)) and sh_chg > 0 else ("green" if isinstance(sh_chg, (int, float)) and sh_chg < 0 else "blue"))
    gate = alerts.get("market_gate") or {}
    gate_text = str(gate.get("label") or gate.get("message") or "—")
    gate_color = "orange" if alerts.get("invalidated_today") else ("blue" if alerts.get("new_alerts") else "neutral")
    new_items = alerts.get("new_alerts") or []
    regimes = sector_regimes(snap)
    sector_map = {str(x.get("name")): x.get("regime", "—") for x in regimes if x.get("name")}
    distribution: Dict[str, int] = {}
    for x in regimes:
        key = str(x.get("regime") or "—")
        distribution[key] = distribution.get(key, 0) + 1
    state_line = " · ".join(f"{k}({v})" for k, v in sorted(distribution.items(), reverse=True)) or "—"

    def idx(code: str, fallback: str) -> str:
        x = by_code.get(code, {})
        return f"**{x.get('name') or fallback}**\n{fmt_num(x.get('last'))} {_color_pct(x.get('chg_pct'))}"

    elements: List[Dict[str, Any]] = []
    if mode == "intraday":
        elements.append(_columns([
            _col([_md(f"**新增**\n<font color='blue'>**{len(new_items)}**</font>")], padding="6px 8px 6px 8px"),
            _col([_md(f"**失效**\n<font color='orange'>**{len(alerts.get('invalidated_today') or [])}**</font>")], padding="6px 8px 6px 8px"),
            _col([_md(f"**跟踪**\n**{len(alerts.get('tracking_watchlist') or [])}**")], padding="6px 8px 6px 8px"),
        ], "grey"))
        elements.extend(_alert_section_v2(alerts, mode))
        stop_alert = _stop_cushion_alert_panel(alerts)
        if stop_alert:
            elements.append(stop_alert)
        subtitle = "14:25 实时盘中"
        title = f"C2C 智算罗盘 · 盘中快讯 · {latest_date}"
    else:
        elements.extend([
            _columns([
                _col([_md(idx("000001", "上证"))], padding="6px 8px 6px 8px"),
                _col([_md(idx("399006", "创业板"))], padding="6px 8px 6px 8px"),
            ], "grey"),
            _columns([
                _col([_md(idx("000688", "科创50"))], padding="6px 8px 6px 8px"),
                _col([_md(f"**赛道分布**\n{state_line}")], padding="6px 8px 6px 8px"),
            ], "grey"),
        ])
        elements.extend(_alert_section_v2(alerts, mode))
        if mode == "close":
            if alerts.get("pending_exits"):
                names = "、".join(f"{x.get('name')}（{x['code']}）" for x in alerts["pending_exits"])
                elements.append(_md(f"<font color='orange'>**下一交易日开盘拟失效退出**　{names}（跌停锁死顺延）</font>"))
            announcement_alert = _announcement_alert_panel(Path(intel_file))
            if announcement_alert:
                elements.append(announcement_alert)
            stop_alert = _stop_cushion_alert_panel(alerts)
            if stop_alert:
                elements.append(stop_alert)
            proposal_alert = _proposal_alert_panel(Path(proposals_file))
            if proposal_alert:
                elements.append(proposal_alert)
        candidates = compute_top_candidates(snap, load_json(STATIC_DIR / "stock_tags.json"), 3)
        ranking = [_md("<font color='grey'>以下为全池四维综合打分参考榜，不代表 V3.8-Frozen 买点信号，请勿直接据此于下一交易日开盘下单。</font>")]
        for x in candidates[:3]:
            x = dict(x)
            x["sector_regime"] = sector_map.get(x.get("sector"), "—")
            ranking.append(_columns([
                _col([
                    _columns([
                        _col([_md(f"**{x.get('name')}** {_regime_tag(x.get('regime'))}")], weight=3),
                        _col([_md(f"**{fmt_num(x.get('score'))} 分**", "right")], weight=2),
                    ], "default"),
                    _md(f"<font color='grey'>{x.get('code') or '—'} · {x.get('sector') or '—'}</font> {_regime_tag(x.get('sector_regime'))}"),
                ], weight=1, padding="8px 10px 8px 10px")
            ], "grey"))
        elements.append(_card_panel("**📊 四维打分观察榜 Top 3（仅观察 · 非买点信号，点击展开）**", ranking))
        compare_dates = sorted(str(x.get("date")) for x in index.get("snapshots", []) if str(x.get("date")) < latest_date)
        subtitle = f"对比 {compare_dates[-1] if compare_dates else '上一交易日'} · 时光机 {len(index.get('snapshots', []))} 期"
        title = f"C2C 智算罗盘 · 收盘日报 · {latest_date}"
    if mode == "close":
        gain = [_md(f"**{x.get('name')}** {_color_pct(x.get('chg_pct'))}") for x in delta.get("top_gainers", [])[:3]]
        loss = [_md(f"**{x.get('name')}** {_color_pct(x.get('chg_pct'))}") for x in delta.get("top_losers", [])[:3]]
        sectors = compute_sector_summary(snap)
        sec_rows = [_columns([_col([_md(str(x.get("sector") or "—"))], weight=3), _col([_md(_color_pct(x.get("avg_chg")), "right")], weight=2)], "default") for x in sectors[:8]]
        elements.append(_card_panel("**🔥 领涨 / 🧊 领跌 Top 3（点击展开）**", [_columns([_col(gain or [_md("—")]), _col(loss or [_md("—")])])]))
        elements.append(_card_panel("**🧭 L2 八赛道均涨跌（点击展开）**", sec_rows or [_md("—")]))
        dynamic = _dynamic_panel()
        if dynamic:
            elements.append(dynamic)
        elements.append(_intel_panel(Path(intel_file), Path(proposals_file)))
        observation = _geopolitics_equip_panel()
        if observation:
            elements.append(observation)
    elements.append(_card_panel("**📖 状态与评分说明（点击展开）**", [_md("S0下跌 / S1筑底 / S2萌芽 / S3主升 / S4过热；第1行胶囊=个股状态、第2行胶囊=所属赛道状态；综合分为同赛道四维评分 0-100；研究监测口径不构成投资建议。")]))
    if site_url:
        elements.append(_card_button_row(site_url, new_items))
    return {
        "msg_type": "interactive",
        "card": {
            "schema": "2.0",
            "config": {"wide_screen_mode": True, "update_multi": True},
            "header": {
                "template": template,
                "title": {"tag": "plain_text", "content": title},
                "subtitle": {"tag": "plain_text", "content": subtitle},
                "text_tag_list": [{"tag": "text_tag", "text": {"tag": "plain_text", "content": gate_text}, "color": gate_color}],
            },
            "body": {"direction": "vertical", "padding": "12px 12px 12px 12px", "elements": elements},
        },
    }


def sign_feishu(secret: str, timestamp: str) -> str:
    string_to_sign = f"{timestamp}\n{secret}"
    hmac_code = hmac.new(string_to_sign.encode("utf-8"), digestmod=hashlib.sha256).digest()
    return base64.b64encode(hmac_code).decode("utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description="推送 C2C 传导台日更飞书交互卡片")
    parser.add_argument("--dry-run", action="store_true", help="仅打印卡片 JSON，不发送网络请求")
    parser.add_argument("--site-url", default="", help="覆盖在线看板 URL（默认读 C2C_SITE_URL）")
    parser.add_argument("--mode", choices=("close", "intraday"), default="close")
    parser.add_argument("--alerts-file", default="public/data/signals/alerts_latest.json")
    parser.add_argument("--force-send", action="store_true", help="盘中即使无告警也发送测试卡片")
    parser.add_argument("--self-test", action="store_true", help="离线构造并校验卡片")
    args = parser.parse_args()

    if args.self_test:
        def check_card(node: Any) -> None:
            if isinstance(node, dict):
                if node.get("tag") == "column_set":
                    assert "padding" not in node
                for child in node.values():
                    check_card(child)
            elif isinstance(node, list):
                for child in node:
                    check_card(child)
            elif isinstance(node, str):
                assert node.count("**") % 2 == 0
                assert chr(96) not in node and "full_4d" not in node
                assert not re.search(r"<font[^>]*>(?:(?!</font>).)*<font", node, re.S)

        observation = _geopolitics_equip_panel()
        assert observation and not observation["expanded"] and len(observation["elements"]) == 5
        check_card(observation)
        assert all(x in str(observation) for x in ("[O]", "159516", "561980", "不构成 V3.8-Frozen 买点信号"))
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "audit.json"
            assert _geopolitics_equip_panel(path) is None
            path.write_text("{", encoding="utf-8")
            assert _geopolitics_equip_panel(path) is None
            audit = load_json(STATIC_DIR / "semi_equip_audit.json")
            b1 = next(x for x in audit["engine_scissors"]["engines"] if x["key"] == "semi_equip")
            b1.update(regime="S2", crowd_pct=90)
            path.write_text(json.dumps(audit), encoding="utf-8")
            assert "🔥🔄设备S2" in str(_geopolitics_equip_panel(path))

        self_alerts = Path(tempfile.gettempdir()) / "c2c-selftest-alerts.json"
        sample_item = lambda index: {"name": f"测试标的{index}", "code": f"00000{index}", "sector": "光模块", "sector_regime": "S2", "primary_pool": "trend_pullback", "engine_bucket": "overseas" if index % 2 else "domestic", "suggested_weight_pct": 12.5, "tp_score": 60 - index, "score": 60 - index, "regime": "S2", "last": 12.34 + index, "chg_pct": 1.23, "trigger_reasons": ["评分 60"], "invalidation": "收盘跌破 MA20（193.16）连续2日不收回，或跌破2×ATR止损位（166.20），或退回 S0（任一触发即失效）"}
        self_alerts.write_text(json.dumps({"market_gate": {"label": "✅ 顺势活跃期"}, "pending_exits": [{"name": "待退出", "code": "000008"}], "new_alerts": [sample_item(i) for i in range(1, 5)], "crowd_blocked": [{"name": "过热股", "sector": "光模块"}], "invalidated_today": [{"name": "失效标的", "code": "000009", "ret_pct": -2.5, "exit_reason": "跌破止损"}], "tracking_watchlist": [{"name": "跟踪标的", "code": "603893", "current_price": 101.0, "stop_price": 100.0, "invalidation_spec": {"primary_stop_price": 100.0}, "current_ret_pct": 0.0, "days_held": 2}]}, ensure_ascii=False), encoding="utf-8")
        self_intel = Path(tempfile.gettempdir()) / "c2c-selftest-intel.json"
        self_proposals = Path(tempfile.gettempdir()) / "c2c-selftest-proposals.json"
        self_intel.write_text(json.dumps({"stock_announcements": [{"name": "测试标的1", "code": "000001", "risk_level": "risk", "title": "业绩预亏公告"}, {"name": "测试标的2", "code": "000002", "risk_level": "positive", "badge": "🟢 积极催化", "title": "重大合同中标"}], "industry_intel": [{"title_zh": "Blackwell 产业链", "impact_zh": "关注供需变化", "url": "https://example.invalid/intel", "state": "O"}]}, ensure_ascii=False), encoding="utf-8")
        self_proposals.write_text(json.dumps({"proposals": [{"id": "p1", "title": "英伟达财报发布", "event_date": "2027-02-25", "due_date": "2027-02-25", "status": "pending_review"}]}, ensure_ascii=False), encoding="utf-8")
        payload = build_card("https://example.invalid/c2c/", "close", str(self_alerts), str(self_intel), str(self_proposals))
        text_blob = json.dumps(payload, ensure_ascii=False)
        assert payload.get("msg_type") == "interactive" and "C2C" in text_blob
        assert payload["card"]["schema"] == "2.0" and "elements" in payload["card"]["body"]
        assert "下一交易日开盘拟失效退出" in text_blob and "待退出" in text_blob
        assert "#code=" in text_blob
        intraday_payload = build_card("https://example.invalid/c2c/", "intraday", str(self_alerts), str(self_intel), str(self_proposals))
        intraday_blob = json.dumps(intraday_payload, ensure_ascii=False)
        assert "C2C 智算罗盘 · 盘中快讯" in intraday_blob and "三大宽基" not in intraday_blob
        for needle in ("上证", "创业板", "科创", "V3.8-Frozen 正式买点信号", "下一交易日开盘(09:25–09:30)", "四维打分观察榜 Top 3（仅观察 · 非买点信号", "不代表 V3.8-Frozen 买点信号", "不构成投资建议", "collapsible_panel", "background_style", "主升回踩", "出海链", "建议", "12.5%"):
            assert needle in text_blob, needle
        for needle in ("持仓/观察池公告排雷提醒", "持仓临近止损预警", "C2C 硬核产业情报与公告雷达", "[O] Blackwell 产业链", "待人工审核催化剂提议"):
            assert needle in text_blob, needle
        assert "持仓临近止损预警" in intraday_blob
        assert "盘中预览·待收盘确认后次日开盘" in intraday_blob
        assert "V3.8-Frozen 盘中预览信号" in intraday_blob
        panel = next(el for el in payload["card"]["body"]["elements"] if "四维打分观察榜" in str(el))
        assert panel["tag"] == "collapsible_panel" and not panel["expanded"] and "🛑" not in str(panel)
        assert observation in payload["card"]["body"]["elements"]
        assert "地缘双引擎与国产设备观察" not in intraday_blob
        for card, blob in ((payload, text_blob), (intraday_payload, intraday_blob)):
            check_card(card)
            assert "C2C" in card["card"]["header"]["title"]["content"]
            assert blob.count("**区间 ") == 3 and "　区间 15.93–16.75" in blob
            for needle in ("S2萌芽", "C2C", "<text_tag color='blue'>S2萌芽</text_tag>", "<font color='red'>", "<font color='orange'>", "打开 C2C 看板 ↗"):
                assert needle in blob, needle
        assert all(mark in intraday_blob for mark in ("①", "②", "③", "其余 1 只达标标的"))
        assert _compact_invalidation(sample_item(1)["invalidation"]) == "连2日破MA20(193.16) / 破止损(166.20) / 退回S0"
        dynamic_test = Path(tempfile.gettempdir()) / "c2c-selftest-dynamic-universe.json"
        dynamic_test.write_text(json.dumps({"challengers": [{"name": "黑马", "code": "000001", "sector": "光模块", "engine": "overseas", "last": 10, "chg_pct": 2, "tp_score": 88}], "demotions": [{"code": "000002"}]}, ensure_ascii=False), encoding="utf-8")
        dynamic_blob = json.dumps(_dynamic_panel(dynamic_test), ensure_ascii=False)
        assert "动态池雷达" in dynamic_blob and "新晋黑马" in dynamic_blob and "休眠" in dynamic_blob and "出海链" in dynamic_blob
        indigo_file = Path(tempfile.gettempdir()) / "c2c-selftest-indigo.json"
        indigo_file.write_text(json.dumps({"market_gate": {}, "new_alerts": [sample_item(1)], "invalidated_today": [], "tracking_watchlist": []}, ensure_ascii=False), encoding="utf-8")
        assert build_card("", "intraday", str(indigo_file))["card"]["header"]["template"] == "indigo"
        grey_file = Path(tempfile.gettempdir()) / "c2c-selftest-grey.json"
        grey_file.write_text(json.dumps({"market_gate": {}, "new_alerts": [], "invalidated_today": [], "tracking_watchlist": []}, ensure_ascii=False), encoding="utf-8")
        assert build_card("", "intraday", str(grey_file))["card"]["header"]["template"] == "grey"
        empty = Path(tempfile.gettempdir()) / "c2c-empty-alerts.json"
        empty.write_text(json.dumps({"new_alerts": [], "invalidated_today": []}), encoding="utf-8")
        assert not should_send_intraday(load_json(empty), False)
        for mode, message in (("close", "下一交易日无新开仓动作"), ("intraday", "当前盘中无新增达标信号")):
            empty_card = build_card("", mode, str(empty))
            check_card(empty_card)
            assert message in str(empty_card)
        ambiguous_tomorrow = "\u660e\u65e5"
        assert ambiguous_tomorrow not in text_blob and ambiguous_tomorrow not in intraday_blob
        print("notify_feishu self-test: PASS")
        return 0

    site_url = args.site_url or os.environ.get("C2C_SITE_URL", "").strip()
    alerts = _load_alerts(args.alerts_file)
    if args.mode == "intraday" and not should_send_intraday(alerts, args.force_send):
        print("[SKIP] 14:30 盘中无新增潜力信号或失效警报，静默跳过推送")
        return 0
    payload = build_card(site_url, args.mode, args.alerts_file)

    if args.dry_run:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return 0

    webhook = (
        os.environ.get("FEISHU_WEBHOOK")
        or os.environ.get("FEISHU_WEBHOOK_URL")
        or ""
    ).strip()
    if not webhook:
        print("[SKIP] 未配置 FEISHU_WEBHOOK / FEISHU_WEBHOOK_URL，跳过飞书推送。")
        return 0

    secret = os.environ.get("FEISHU_SECRET", "").strip()
    if secret:
        ts = str(int(time.time()))
        payload["timestamp"] = ts
        payload["sign"] = sign_feishu(secret, ts)

    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        webhook,
        data=data,
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        body = resp.read().decode("utf-8", errors="replace")
        res = json.loads(body)
        code = res.get("code", res.get("StatusCode", -1))
        if code != 0:
            print(f"[FAIL] 飞书推送返回异常: {body}", file=sys.stderr)
            return 2
        print(f"[PASS] 飞书日更卡片推送成功: {body}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
