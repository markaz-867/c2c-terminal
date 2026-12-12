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
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any, Dict, List

from record_signals import classify_regime, compute_top_candidates, sector_of, unique_rows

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
    """Use snapshot derived regimes when present; otherwise calculate from current rows."""
    derived = snap.get("_derived", {}) or {}
    if derived.get("sector_regimes"):
        return derived["sector_regimes"]
    buckets: Dict[str, List[Dict[str, Any]]] = {}
    for row in unique_rows(snap):
        if str(row.get("code")) not in {"000001", "000688", "399006"}:
            buckets.setdefault(sector_of(row), []).append(row)
    out = []
    for name, members in sorted(buckets.items()):
        states = [r.get("regime") or classify_regime(r) for r in members]
        state = max(states, key=lambda x: {"S0": 0, "S1": 1, "S2": 2, "S3": 3, "S4": 4}.get(x, 0)) if states else "S0"
        breadth = [r.get("above_ma20") is True for r in members]
        out.append({"name": name, "regime": state, "breadth_ma20_pct": round(sum(breadth) / len(breadth) * 100, 2) if breadth else None})
    return out


def previous_snapshot(index: Dict[str, Any], latest_date: str) -> Dict[str, Any]:
    dates = sorted(str(x["date"]) for x in index.get("snapshots", []) if str(x["date"]) < latest_date)
    return load_json(SNAPSHOT_DIR / f"{dates[-1]}.json") if dates else {}


def build_card(site_url: str) -> Dict[str, Any]:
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

    indices = delta.get("indices", [])
    sh = next((x for x in indices if x.get("code") == "000001"), None)
    sh_chg = sh.get("chg_pct") if sh else None
    header_template = "red" if (isinstance(sh_chg, (int, float)) and sh_chg > 0) else (
        "green" if (isinstance(sh_chg, (int, float)) and sh_chg < 0) else "blue"
    )

    idx_lines = [
        f"**{x['name']}**：{fmt_num(x.get('last'))}（**{fmt_pct(x.get('chg_pct'))}**）"
        for x in indices
    ]

    gainers = [
        f"· **{x['name']}** `{x['code']}`（{x.get('tag', '')}）：{fmt_pct(x.get('chg_pct'))} ｜ 距52周高 {fmt_pct(x.get('dd_hi52_pct'))}"
        for x in delta.get("top_gainers", [])[:3]
    ]
    losers = [
        f"· **{x['name']}** `{x['code']}`（{x.get('tag', '')}）：{fmt_pct(x.get('chg_pct'))} ｜ 距52周高 {fmt_pct(x.get('dd_hi52_pct'))}"
        for x in delta.get("top_losers", [])[:3]
    ]

    sectors = compute_sector_summary(snap)
    sec_line = " ｜ ".join(f"{s['sector']} **{fmt_pct(s['avg_chg'])}**" for s in sectors)

    regimes = sector_regimes(snap)
    previous = sector_regimes(previous_snapshot(index, latest_date))
    previous_map = {x.get("name"): x.get("regime") for x in previous}
    transitions = [f"🚨 **{x.get('name')}：{previous_map[x.get('name')]} → {x.get('regime')}**" for x in regimes if x.get("name") in previous_map and previous_map[x.get("name")] != x.get("regime")]
    distribution: Dict[str, int] = {}
    for item in regimes: distribution[str(item.get("regime") or "—")] = distribution.get(str(item.get("regime") or "—"), 0) + 1
    state_line = " · ".join(f"{state}({distribution[state]})" for state in sorted(distribution, reverse=True)) or "—"
    tags = load_json(STATIC_DIR / "stock_tags.json")
    candidates = compute_top_candidates(snap, tags, 3)
    candidate_lines = [f"· **{x.get('name')}** `{x.get('code')}` ｜ {x.get('sector')} ｜ 分数 **{fmt_num(x.get('score'))}** ｜ {x.get('regime')} ｜ 20日均额 {fmt_num(x.get('avg_amount_20d_yi'))}亿\n  失效：{x.get('invalidation', '—')}" for x in candidates]

    elements: List[Dict[str, Any]] = [
        {
            "tag": "div",
            "text": {
                "tag": "lark_md",
                "content": (
                    f"**📊 三大宽基（{tag_txt} · 对比 {delta.get('compare_base', '前收')}）**\n"
                    + "\n".join(idx_lines)
                ),
            },
        },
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
        {
            "tag": "div",
            "text": {
                "tag": "lark_md",
                "content": "**🔥 今日领涨 Top 3**\n" + ("\n".join(gainers) or "—"),
            },
        },
        {
            "tag": "div",
            "text": {
                "tag": "lark_md",
                "content": "**🧊 今日领跌 Top 3**\n" + ("\n".join(losers) or "—"),
            },
        },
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
                        "研究监测口径，不构成投资建议"
                    ),
                }
            ],
        },
    ]

    if site_url:
        elements.append(
            {
                "tag": "action",
                "actions": [
                    {
                        "tag": "button",
                        "text": {"tag": "plain_text", "content": "打开在线 C2C 传导台 ↗"},
                        "type": "primary",
                        "url": site_url,
                    }
                ],
            }
        )

    return {
        "msg_type": "interactive",
        "card": {
            "config": {"wide_screen_mode": True},
            "header": {
                "title": {
                    "tag": "plain_text",
                    "content": f"C2C 传导台日更 · {latest_date}（{tag_txt}）",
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
    parser.add_argument("--self-test", action="store_true", help="离线构造并校验卡片")
    args = parser.parse_args()

    if args.self_test:
        payload = build_card("")
        text_blob = json.dumps(payload, ensure_ascii=False)
        assert payload.get("msg_type") == "interactive" and "C2C" in text_blob
        for needle in ("上证", "创业板", "科创", "择时状态总览", "多因子候选 Top 3", "不构成投资建议"):
            assert needle in text_blob, needle
        print("notify_feishu self-test: PASS")
        return 0

    site_url = args.site_url or os.environ.get("C2C_SITE_URL", "").strip()
    payload = build_card(site_url)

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
