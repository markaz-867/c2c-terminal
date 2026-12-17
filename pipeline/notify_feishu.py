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
from typing import Any, Dict, List

from record_signals import compute_top_candidates

ROOT = Path(__file__).resolve().parent.parent
SNAPSHOT_DIR = ROOT / "public" / "data" / "snapshots"
STATIC_DIR = ROOT / "public" / "data" / "static"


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


POOL_LABELS = {"breakout": "右侧拐点启动", "bottoming": "深跌筑底潜伏", "catalyst": "催化共振窗口"}
REGIME_LABELS = {"S0": "S0下跌", "S1": "S1筑底", "S2": "S2萌芽", "S3": "S3主升", "S4": "S4过热"}
REGIME_NOTE = "图例：S0下跌 · S1筑底 · S2萌芽 · S3主升 · S4过热 ｜ 综合分为个股四维同赛道评分(0-100) ｜ 研究监测口径，不构成投资建议"


def _fmt_regime(code: Any) -> str:
    value = str(code or "—")
    return REGIME_LABELS.get(value, value if value != "" else "—")


def _alert_elements(alerts: Dict[str, Any], mode: str) -> List[Dict[str, Any]]:
    gate = alerts.get("market_gate") or {}
    new_items = alerts.get("new_alerts") or []
    invalid = alerts.get("invalidated_today") or []
    tracking = alerts.get("tracking_watchlist") or []
    elements: List[Dict[str, Any]] = [{"tag": "div", "text": {"tag": "lark_md", "content": "**⚡ 3.2 潜力观察池（三池筛选 · 降噪闭环）**"}}]
    if new_items:
        for index, item in enumerate(new_items[:3]):
            evidence = "；".join(item.get("trigger_reasons") or [])
            pool_cn = POOL_LABELS.get(str(item.get("primary_pool") or ""), str(item.get("primary_pool") or "—"))
            sector = str(item.get("sector") or "—")
            sector_regime = item.get("sector_regime")
            sector_label = f"{sector}（赛道 {_fmt_regime(sector_regime)}）" if sector_regime and sector_regime != "—" else sector
            if index:
                elements.append({"tag": "hr"})
            content = (
                f"**{'①②③'[index]} {item.get('name')}** ({item.get('code')})　现价 **{fmt_num(item.get('last'))}**（{_color_pct(item.get('chg_pct'))}）\n"
                f"<font color='grey'>{sector_label} · {pool_cn} · 个股分 </font>**{fmt_num(item.get('score'))}**<font color='grey'> · 个股 </font>**{_fmt_regime(item.get('regime'))}**\n"
                f"📌 触发：{evidence or '—'}\n"
                f"🛑 退出：<font color='orange'>{_compact_invalidation(item.get('invalidation', '—'))}</font>"
            )
            elements.append({"tag": "div", "text": {"tag": "lark_md", "content": content}})
        if len(new_items) > 3:
            rest = []
            for item in new_items[3:]:
                rest.append(f"· **{item.get('name')}** ({item.get('code')})　{fmt_num(item.get('last'))}（{_color_pct(item.get('chg_pct'))}）· {item.get('sector') or '—'} · 个股分 **{fmt_num(item.get('score'))}** · {_fmt_regime(item.get('regime'))}")
            elements.append({"tag": "hr"})
            elements.append({"tag": "div", "text": {"tag": "lark_md", "content": f"**其余 {len(new_items) - 3} 只达标标的（进看板查看完整止损）**\n" + "\n".join(rest)}})
    else:
        elements.append({"tag": "div", "text": {"tag": "lark_md", "content": "<font color='grey'>今日无新增达标标的（严格守门，观望即策略）</font>"}})
    if invalid:
        invalid_lines = [f"· **{x.get('name')}** ({x.get('code')})：区间 {_color_pct(x.get('ret_pct'))}，<font color='orange'>{x.get('exit_reason')}</font>" for x in invalid]
        elements.extend([{"tag": "hr"}, {"tag": "div", "text": {"tag": "lark_md", "content": "**🔴 失效移出提醒**\n" + "\n".join(invalid_lines)}}])
    if tracking:
        compact = " ｜ ".join(f"{x.get('name')}({_color_pct(x.get('current_ret_pct'))} · 第{x.get('days_held', 0)}天)" for x in tracking[:8])
        elements.append({"tag": "div", "text": {"tag": "lark_md", "content": f"<font color='grey'>跟踪中（{len(tracking)} 只）：</font>{compact}"}})
    return elements


def build_card(site_url: str, mode: str = "close", alerts_file: str = "public/data/signals/alerts_latest.json") -> Dict[str, Any]:
    index = load_json(SNAPSHOT_DIR / "index.json")
    delta = load_json(SNAPSHOT_DIR / "delta_latest.json")
    latest_date = index["latest"]
    if delta.get("asof_date") != latest_date:
        raise RuntimeError(
            f"delta_latest.json 日期 ({delta.get('asof_date')}) 与 index.json 最新日期 ({latest_date}) 不一致，中止推送"
        )
    latest_meta = next((s for s in index["snapshots"] if s["date"] == latest_date), {})
    snap = load_json(SNAPSHOT_DIR / f"{latest_date}.json")

    is_intraday = bool(delta.get("is_intraday", latest_meta.get("is_intraday", False)))
    tag_txt = "盘中快照" if is_intraday else "全日收盘"
    alerts = _load_alerts(alerts_file)

    indices = delta.get("indices", [])
    sh = next((x for x in indices if x.get("code") == "000001"), None)
    sh_chg = sh.get("chg_pct") if sh else None
    if mode == "intraday":
        header_template = "orange" if alerts.get("invalidated_today") else ("indigo" if alerts.get("new_alerts") else "grey")
    else:
        header_template = "red" if (isinstance(sh_chg, (int, float)) and sh_chg > 0) else (
            "green" if (isinstance(sh_chg, (int, float)) and sh_chg < 0) else "blue"
        )

    index_by_code = {str(x.get("code")): x for x in indices}
    def index_field(code: str, fallback: str) -> Dict[str, Any]:
        item = index_by_code.get(code, {})
        return {"is_short": True, "text": {"tag": "lark_md", "content": f"**{item.get('name') or fallback}**\n{fmt_num(item.get('last'))}（{_color_pct(item.get('chg_pct'))}）"}}

    gate_data = alerts.get("market_gate") or {}
    gate_short = gate_data.get("label") or gate_data.get("message") or "—"
    if gate_data.get("s0_count") is not None and gate_data.get("total_sectors"):
        gate_short = f"{gate_short} ({gate_data.get('s0_count')}/{gate_data.get('total_sectors')} S0)"
    intraday_fields = {"tag": "div", "fields": [
        {"is_short": True, "text": {"tag": "lark_md", "content": f"**大盘闸门**\n{gate_short}"}},
        {"is_short": True, "text": {"tag": "lark_md", "content": f"**盘中信号**\n新增 <font color='blue'>**{len(alerts.get('new_alerts') or [])}**</font> ｜ 失效 <font color='orange'>**{len(alerts.get('invalidated_today') or [])}**</font> ｜ 跟踪 **{len(alerts.get('tracking_watchlist') or [])}**"}},
    ]}

    gainers = [
        f"· **{x['name']}** ({x['code']})（{x.get('tag', '')}）：{_color_pct(x.get('chg_pct'))} ｜ 距52周高 {_color_pct(x.get('dd_hi52_pct'))}"
        for x in delta.get("top_gainers", [])[:3]
    ]
    losers = [
        f"· **{x['name']}** ({x['code']})（{x.get('tag', '')}）：{_color_pct(x.get('chg_pct'))} ｜ 距52周高 {_color_pct(x.get('dd_hi52_pct'))}"
        for x in delta.get("top_losers", [])[:3]
    ]

    sectors = compute_sector_summary(snap)
    sec_line = " ｜ ".join(f"{s['sector']} {_color_pct(s['avg_chg'])}" for s in sectors)

    regimes = sector_regimes(snap)
    previous = sector_regimes(previous_snapshot(index, latest_date))
    previous_map = {x.get("name"): x.get("regime") for x in previous}
    transitions = [f"🚨 **{x.get('name')}：{previous_map[x.get('name')]} → {x.get('regime')}**" for x in regimes if x.get("name") in previous_map and previous_map[x.get("name")] != x.get("regime")]
    distribution: Dict[str, int] = {}
    for item in regimes: distribution[str(item.get("regime") or "—")] = distribution.get(str(item.get("regime") or "—"), 0) + 1
    state_line = " · ".join(f"{state}({distribution[state]})" for state in sorted(distribution, reverse=True)) or "—"
    tags = load_json(STATIC_DIR / "stock_tags.json")
    candidates = compute_top_candidates(snap, tags, 3)
    sector_regime_map = {str(x.get("name")): x.get("regime", "—") for x in regimes if x.get("name")}
    score_mode = "full_4d" if sum(1 for r in snap.get("stocks", []) if r.get("pe_ttm") is not None) >= max(1, len(snap.get("stocks", [])) * 0.5) else "price_only_3d"
    candidate_lines = [f"· **{x.get('name')}** ({x.get('code')}) ｜ {x.get('sector')}（赛道 {_fmt_regime(sector_regime_map.get(x.get('sector')))}）｜ 个股分 **{fmt_num(x.get('score'))}** ｜ 个股 **{_fmt_regime(x.get('regime'))}** ｜ {score_mode}\n  失效：{_compact_invalidation(x.get('invalidation', '—'))}" for x in candidates]
    if mode == "intraday":
        intraday_elements = [intraday_fields, *_alert_elements(alerts, mode)]
        if site_url:
            actions = [{"tag": "button", "text": {"tag": "plain_text", "content": "打开 C2C 看板 ↗"}, "type": "primary", "url": site_url}]
            for item in (alerts.get("new_alerts") or [])[:2]:
                actions.append({"tag": "button", "text": {"tag": "plain_text", "content": f"{item.get('name')} ↗"}, "type": "default", "url": f"{site_url}#code={item.get('code')}"})
            intraday_elements.append({"tag": "action", "actions": actions})
        intraday_elements.append({"tag": "note", "elements": [{"tag": "plain_text", "content": REGIME_NOTE}]})
        return {"msg_type": "interactive", "card": {"config": {"wide_screen_mode": True}, "header": {"title": {"tag": "plain_text", "content": f"C2C 传导台 14:30 盘中潜力快讯 · {latest_date}"}, "template": header_template}, "elements": intraday_elements}}
    close_fields = {"tag": "div", "fields": [
        index_field("000001", "上证指数"),
        index_field("399006", "创业板指"),
        index_field("000688", "科创50"),
        {"is_short": True, "text": {"tag": "lark_md", "content": f"**大盘闸门 · {tag_txt}**\n{gate_short}"}},
    ]}
    elements: List[Dict[str, Any]] = [
        close_fields,
        *_alert_elements(alerts, mode),
        {"tag": "hr"},
        {
            "tag": "div",
            "text": {"tag": "lark_md", "content": "**🚦 赛道择时状态总览 & 拐点提醒**\n" + ("\n".join(transitions) + "\n" if transitions else "无状态跃迁\n") + f"当前分布：{state_line}"},
        },
        {
            "tag": "div",
            "text": {"tag": "lark_md", "content": "**🎯 今日多因子候选 Top 3**\n" + ("\n".join(candidate_lines) or "—")},
        },
        {"tag": "hr"},
        {"tag": "div", "fields": [
            {"is_short": True, "text": {"tag": "lark_md", "content": "**🔥 今日领涨 Top 3**\n" + ("\n".join(gainers) or "—")}},
            {"is_short": True, "text": {"tag": "lark_md", "content": "**🧊 今日领跌 Top 3**\n" + ("\n".join(losers) or "—")}},
        ]},
        {"tag": "hr"},
        {
            "tag": "div",
            "text": {
                "tag": "lark_md",
                "content": f"**🧭 L2 八赛道均涨跌速览**\n{sec_line}",
            },
        },
        {
            "tag": "note",
            "elements": [
                {
                    "tag": "plain_text",
                    "content": (
                        f"[L] 时点：{delta.get('quote_ts_bjt', latest_date)} ｜ 时光机已沉淀 {len(index.get('snapshots', []))} 期快照 ｜ "
                        f"{REGIME_NOTE}"
                    ),
                }
            ],
        },
    ]

    if site_url:
        actions = [{
            "tag": "button",
            "text": {"tag": "plain_text", "content": "打开 C2C 看板 ↗"},
            "type": "primary",
            "url": site_url,
        }]
        if mode == "close":
            for item in (alerts.get("new_alerts") or [])[:2]:
                actions.append({"tag": "button", "text": {"tag": "plain_text", "content": f"{item.get('name')} ↗"}, "type": "default", "url": f"{site_url}#code={item.get('code')}"})
        elements.append(
            {
                "tag": "action",
                "actions": actions,
            }
        )

    return {
        "msg_type": "interactive",
        "card": {
            "config": {"wide_screen_mode": True},
            "header": {
                "title": {
                    "tag": "plain_text",
            "content": f"C2C 传导台{'日更' if mode == 'close' else '盘中快讯'} · {latest_date}（{tag_txt}）",
                },
                "template": header_template,
            },
            "elements": elements,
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
        self_alerts = Path(tempfile.gettempdir()) / "c2c-selftest-alerts.json"
        sample_item = lambda index: {"name": f"测试标的{index}", "code": f"00000{index}", "sector": "测试", "sector_regime": "S2", "primary_pool": "breakout", "score": 60 - index, "regime": "S2", "last": 12.34 + index, "chg_pct": 1.23, "trigger_reasons": ["评分 60"], "invalidation": "收盘跌破 MA20（193.16）连续2日不收回，或跌破2×ATR止损位（166.20），或退回 S0（任一触发即失效）"}
        self_alerts.write_text(json.dumps({"market_gate": {"label": "✅ 顺势活跃期"}, "new_alerts": [sample_item(i) for i in range(1, 5)], "invalidated_today": [{"name": "失效标的", "code": "000009", "ret_pct": -2.5, "exit_reason": "跌破止损"}], "tracking_watchlist": [{"name": "跟踪标的", "current_ret_pct": 0.0, "days_held": 2}]}, ensure_ascii=False), encoding="utf-8")
        payload = build_card("https://example.invalid/c2c/", "close", str(self_alerts))
        text_blob = json.dumps(payload, ensure_ascii=False)
        assert payload.get("msg_type") == "interactive" and "C2C" in text_blob
        assert "3.2" in text_blob and "#code=" in text_blob
        intraday_payload = build_card("https://example.invalid/c2c/", "intraday", str(self_alerts))
        intraday_blob = json.dumps(intraday_payload, ensure_ascii=False)
        assert "14:30 盘中潜力快讯" in intraday_blob and "三大宽基" not in intraday_blob
        for needle in ("上证", "创业板", "科创", "择时状态总览", "多因子候选 Top 3", "不构成投资建议"):
            assert needle in text_blob, needle
        for blob in (text_blob, intraday_blob):
            for needle in ("个股分", "个股 ", "赛道 ", "S2萌芽", "图例：S0下跌", "现价", "C2C", "<font color='red'>", "<font color='orange'>", "打开 C2C 看板 ↗"):
                assert needle in blob, needle
            assert chr(96) not in blob
            assert blob.count("**") % 2 == 0, "unclosed bold marker"
            assert not re.search(r"<font[^>]*>(?:(?!</font>).)*<font", blob), "nested font tag"
        assert all(mark in intraday_blob for mark in ("①", "②", "③", "其余 1 只达标标的"))
        assert _compact_invalidation(sample_item(1)["invalidation"]) == "连2日破MA20(193.16) / 破止损(166.20) / 退回S0"
        indigo_file = Path(tempfile.gettempdir()) / "c2c-selftest-indigo.json"
        indigo_file.write_text(json.dumps({"market_gate": {}, "new_alerts": [sample_item(1)], "invalidated_today": [], "tracking_watchlist": []}, ensure_ascii=False), encoding="utf-8")
        assert build_card("", "intraday", str(indigo_file))["card"]["header"]["template"] == "indigo"
        grey_file = Path(tempfile.gettempdir()) / "c2c-selftest-grey.json"
        grey_file.write_text(json.dumps({"market_gate": {}, "new_alerts": [], "invalidated_today": [], "tracking_watchlist": []}, ensure_ascii=False), encoding="utf-8")
        assert build_card("", "intraday", str(grey_file))["card"]["header"]["template"] == "grey"
        empty = Path(tempfile.gettempdir()) / "c2c-empty-alerts.json"
        empty.write_text(json.dumps({"new_alerts": [], "invalidated_today": []}), encoding="utf-8")
        assert not should_send_intraday(load_json(empty), False)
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
