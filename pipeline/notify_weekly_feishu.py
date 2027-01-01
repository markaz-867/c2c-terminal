#!/usr/bin/env python3
"""C2C 传导台 · 每周策略复盘飞书 Card JSON 2.0 推送脚本（纯 Python 标准库）。

职责：
1. 自动从环境变量或本地未入库文件 `.local_cron.env` 读取 `FEISHU_WEBHOOK` / `FEISHU_SECRET` / `C2C_SITE_URL`；
2. 聚合最新实盘预警账本、跟踪持仓、U5/U6 影子实验对照、情报雷达待审清单及周度复盘 Markdown 报告；
3. 按 C2C 手机 15 汉字窄屏排版规范渲染飞书 Card JSON 2.0 周报卡片，严守零反引号、零嵌套 `<font>`、粗体成对、无 `column_set` padding 等铁律；
4. 支持 `--self-test`（离线全量结构校验）与 `--dry-run`（仅打印 JSON 不推送）。
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    from notify_feishu import (
        _card_panel,
        _geopolitics_equip_panel,
        fmt_pct,
        _col,
        _color_pct,
        _columns,
        _compact_invalidation,
        _md,
        _regime_tag,
        fmt_num,
        load_json,
        sign_feishu,
    )
except ImportError:
    from pipeline.notify_feishu import (
        _card_panel,
        _geopolitics_equip_panel,
        fmt_pct,
        _col,
        _color_pct,
        _columns,
        _compact_invalidation,
        _md,
        _regime_tag,
        fmt_num,
        load_json,
        sign_feishu,
    )

ROOT = Path(__file__).resolve().parent.parent
SIGNALS_DIR = ROOT / "public" / "data" / "signals"
STATIC_DIR = ROOT / "public" / "data" / "static"
ENV_FILE = ROOT / ".local_cron.env"
BJT = dt.timezone(dt.timedelta(hours=8))
FREEZE_START_DATE = "2026-12-23"
DEFAULT_SITE_URL = "https://markaz-867.github.io/c2c-terminal/"


def _read_json(path: Path, fallback: Any) -> Any:
    if not path.exists():
        return fallback
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return fallback


def _read_jsonl(path: Path) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    out: List[Dict[str, Any]] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            out.append(json.loads(line))
        except Exception:
            continue
    return out


def load_local_env() -> Dict[str, str]:
    env = dict(os.environ)
    if ENV_FILE.exists():
        for raw in ENV_FILE.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and not env.get(k):
                env[k] = v
    env.setdefault("C2C_SITE_URL", DEFAULT_SITE_URL)
    return env


def sanitize_feishu_md(text: str) -> str:
    """严守飞书 Card 2.0 铁律：清零反引号、嵌套 font、不闭合粗体与工程内部词。"""
    s = str(text or "")
    s = s.replace("`", "")
    s = s.replace("alert_ledger.jsonl", "实盘预警账本")
    s = s.replace("history.jsonl", "候选复盘日志")
    s = s.replace("full_4d", "全维实盘")
    s = s.replace("price_only_3d", "纯价量回填")
    # 剥离任何可能被写进 markdown 的裸 font 标签避免嵌套
    s = re.sub(r"</?font[^>]*>", "", s)
    # 若粗体标记为奇数，去掉全部 ** 防止解析失败
    if s.count("**") % 2 != 0:
        s = s.replace("**", "")
    return s.strip()


def extract_report_highlights(report_text: str) -> Tuple[List[str], List[str]]:
    """从周报 Markdown 提取「核心结论/下周建议」要点与精简全文摘要。"""
    conclusions: List[str] = []
    summary_lines: List[str] = []
    in_focus = False
    for raw in (report_text or "").splitlines():
        line = raw.strip()
        if not line or line.startswith("---"):
            continue
        if line.startswith("#"):
            heading = sanitize_feishu_md(line.lstrip("#").strip())
            in_focus = any(k in heading for k in ("结论", "建议", "下周", "行动", "摘要"))
            if heading:
                summary_lines.append(f"**{heading}**")
            continue
        if line.startswith("|") and set(line.replace("|", "").replace("-", "").replace(":", "").strip()) == set():
            continue
        cleaned = sanitize_feishu_md(re.sub(r"^[-*•]\s+", "", line))
        if not cleaned:
            continue
        if in_focus and len(conclusions) < 4 and not cleaned.startswith("|"):
            conclusions.append(cleaned[:95])
        if not cleaned.startswith("|") and len(summary_lines) < 18:
            summary_lines.append(cleaned[:110])
    return conclusions, summary_lines


def count_independent_live_signals(ledger: List[Dict[str, Any]], freeze_start: str = FREEZE_START_DATE) -> int:
    """按 U6 协议统计自冻结日以来的独立实盘信号数（同日同赛道只计 1 笔）。"""
    keys = set()
    for ev in ledger:
        if ev.get("event") != "new_alert":
            continue
        d = str(ev.get("date") or "")
        if d >= freeze_start:
            sec = str(ev.get("sector") or ev.get("code") or "")
            keys.add((d, sec))
    return len(keys)


def build_weekly_card(
    site_url: str,
    report_path: Optional[Path] = None,
    gate_pass_text: str = "33/33 PASS",
    gate_ok: bool = True,
    signals_dir: Path = SIGNALS_DIR,
    static_dir: Path = STATIC_DIR,
    is_test: bool = False,
) -> Dict[str, Any]:
    today = dt.datetime.now(BJT).date().isoformat()
    alerts = _read_json(signals_dir / "alerts_latest.json", {})
    ledger = _read_jsonl(signals_dir / "alert_ledger.jsonl")
    intel = _read_json(signals_dir / "intel_latest.json", {})
    proposals = _read_json(signals_dir / "catalyst_proposals.json", {})
    cat_status = _read_json(static_dir / "catalyst_status.json", {})
    efficacy = _read_json(static_dir / "signal_efficacy_audit.json", {})

    asof = str(alerts.get("asof_date") or today)
    live_n = count_independent_live_signals(ledger)
    unlocked = live_n >= 30
    tag_text = f"解锁 V3.9 评审 ({live_n}/30)" if unlocked else f"冻结样本 {live_n}/30 笔"
    tag_color = "green" if unlocked else "blue"

    gate = alerts.get("market_gate") or {}
    gate_label = sanitize_feishu_md(str(gate.get("label") or "—"))
    tracking = alerts.get("tracking_watchlist") or []
    pending_exits = alerts.get("pending_exits") or []
    risk_anns = [x for x in (intel.get("stock_announcements") or []) if x.get("risk_level") == "risk"]
    pending_props = [x for x in (proposals.get("proposals") or []) if x.get("status") == "pending_review"]
    overdue_cats = sum(1 for v in (cat_status.get("items") or {}).values() if isinstance(v, dict) and v.get("status") == "overdue_review")

    report_text = report_path.read_text(encoding="utf-8") if (report_path and report_path.exists()) else ""
    conclusions, summary_lines = extract_report_highlights(report_text)

    elements: List[Dict[str, Any]] = []

    # 1. 顶部 KPI 概览卡（手机窄屏 3 列 + 2 列）
    gate_color = "green" if gate_ok else "red"
    elements.append(
        _columns(
            [
                _col([_md(f"**实盘样本**\n<font color='blue'>**{live_n}/30 笔**</font>")], padding="6px 8px 6px 8px"),
                _col([_md(f"**永久门禁**\n<font color='{gate_color}'>**{sanitize_feishu_md(gate_pass_text)}**</font>")], padding="6px 8px 6px 8px"),
                _col([_md(f"**跟踪持仓**\n**{len(tracking)} 只**")], padding="6px 8px 6px 8px"),
            ],
            "grey",
        )
    )
    elements.append(
        _columns(
            [
                _col([_md(f"**大盘闸门**\n{gate_label}")], padding="6px 8px 6px 8px"),
                _col([_md(f"**待办体检**\n风险公告 {len(risk_anns)} · 待审 {len(pending_props)} · 逾期 {overdue_cats}")], padding="6px 8px 6px 8px"),
            ],
            "grey",
        )
    )

    if pending_exits:
        names = "、".join(f"{x.get('name')}（{x.get('code')}）" for x in pending_exits[:5])
        elements.append(_md(f"<font color='orange'>**下一交易日开盘拟失效退出**　{sanitize_feishu_md(names)}（跌停锁死顺延）</font>"))

    # 2. 跟踪持仓灰底子卡片（与日更卡保持同一套高颜值视觉语言）
    elements.append(_md(f"**👁️ 当前跟踪持仓明细（{len(tracking)} 只）**", size="notation"))
    if tracking:
        for item in tracking[:5]:
            name = sanitize_feishu_md(str(item.get("name") or "—"))
            code = sanitize_feishu_md(str(item.get("code") or "—"))
            sector = sanitize_feishu_md(str(item.get("sector") or "—"))
            in_date = str(item.get("date") or "—")[5:]
            fill_px = fmt_num(item.get("fill_price") or item.get("entry_price"))
            cur_px = fmt_num(item.get("current_price"))
            reg = item.get("current_regime") or item.get("regime") or "—"
            ret_md = _color_pct(item.get("current_ret_pct"))
            inv_text = sanitize_feishu_md(_compact_invalidation(str(item.get("invalidation") or "—")))
            elements.append(
                _columns(
                    [
                        _col(
                            [
                                _columns(
                                    [
                                        _col([_md(f"**{name}** {_regime_tag(reg)}")], weight=3),
                                        _col([_md(f"**{ret_md}**", "right")], weight=2),
                                    ],
                                    "default",
                                ),
                                _md(f"<font color='grey'>{code} · {sector} · {in_date}入池 · {fill_px}→{cur_px}</font>"),
                                _md(f"🛑 <font color='orange'>{inv_text}</font>"),
                            ],
                            weight=1,
                            padding="8px 10px 8px 10px",
                        )
                    ],
                    "grey",
                )
            )
    else:
        elements.append(_md("<font color='grey'>当前跟踪观察池为空，严守门禁、观望即策略。</font>", size="notation"))

    # 3. 本周核心结论与下周动作
    elements.append(_md("**🧭 本周核心结论与下周建议**", size="notation"))
    if conclusions:
        bullet_md = "\n".join(f"· {line}" for line in conclusions[:4])
    else:
        bullet_md = "· 规则维持 V3.8-Frozen 冻结，满 30 笔独立实盘信号前不调生产参数\n· 持续通过 U11 记录个人执行偏差并按周导出核对\n· 仅对精确到单日且有官方出处的催化剂执行审核入日历"
    elements.append(_columns([_col([_md(bullet_md)], weight=1, padding="8px 10px 8px 10px")], "grey"))

    # 4. 折叠面板：U5/U6 影子实验 S1 vs 冻结版对照
    shadow = (efficacy.get("shadow_experiments") or {}).get("c2c") or {}
    oos_f = (shadow.get("oos") or {}).get("frozen") or {}
    oos_s1 = (shadow.get("oos") or {}).get("s1") or {}
    full_f = (shadow.get("full") or {}).get("frozen") or {}
    full_s1 = (shadow.get("full") or {}).get("s1") or {}
    shadow_lines: List[Dict[str, Any]] = []
    if full_f and full_s1:
        shadow_lines.append(
            _md(
                f"**全周期 C2C 116 池**：冻结版 +{fmt_num(full_f.get('total_ret_pct'), 1)}%（回撤 {fmt_num(full_f.get('max_dd_pct'), 1)}%，Sharpe {fmt_num(full_f.get('sharpe'), 2)}）"
                f" vs S1 影子版 +{fmt_num(full_s1.get('total_ret_pct'), 1)}%（回撤 {fmt_num(full_s1.get('max_dd_pct'), 1)}%，Sharpe {fmt_num(full_s1.get('sharpe'), 2)}）"
            )
        )
    if oos_f and oos_s1:
        shadow_lines.append(
            _md(
                f"**冻结样本外 OOS**：冻结版 +{fmt_num(oos_f.get('total_ret_pct'), 1)}%（Sharpe {fmt_num(oos_f.get('sharpe'), 2)}）"
                f" vs S1 影子版 +{fmt_num(oos_s1.get('total_ret_pct'), 1)}%（Sharpe {fmt_num(oos_s1.get('sharpe'), 2)}）"
            )
        )
    u5_text = sanitize_feishu_md((efficacy.get("u5_verdict") or {}).get("verdict_text") or "U5 双池蒙特卡洛审计已归档。")
    shadow_lines.append(_md(f"<font color='grey'>U5 复核：{u5_text}（S1 仅并行观察，不入生产）</font>"))
    elements.append(_card_panel("**🧪 U5 蒙特卡洛与 U6 影子版 S1 对照（点击展开）**", shadow_lines))

    # 5. 折叠面板：情报排雷与待审催化剂
    intel_lines: List[Dict[str, Any]] = []
    if risk_anns:
        for ann in risk_anns[:4]:
            intel_lines.append(_md(f"🔴 **{sanitize_feishu_md(ann.get('name'))}**（{ann.get('code')}）{sanitize_feishu_md(ann.get('title'))}"))
    else:
        intel_lines.append(_md("<font color='grey'>跟踪池近期无风险警示公告。</font>"))
    if pending_props:
        for prop in pending_props[:4]:
            ev_date = sanitize_feishu_md(prop.get("event_date") or prop.get("due_date") or "待确认")
            prompt_note = sanitize_feishu_md(prop.get("review_prompt") or "")
            suffix = f" · {prompt_note}" if prompt_note else ""
            intel_lines.append(_md(f"📅 需你确认（**{ev_date}**）：{sanitize_feishu_md(prop.get('title'))}{suffix}"))
    else:
        intel_lines.append(_md("<font color='grey'>暂无需要人工确认的精确日期催化剂（非单日新闻已自动过滤归档）。</font>"))
    health_errs = ((intel.get("_meta") or {}).get("source_health") or {}).get("errors") or []
    intel_lines.append(_md(f"<font color='grey'>情报源异常数：{len(health_errs)} · 逾期未核旧催化：{overdue_cats} 条</font>"))
    elements.append(_card_panel("**📡 公告排雷与待审催化剂体检（点击展开）**", intel_lines))

    observation = _geopolitics_equip_panel(static_dir / "semi_equip_audit.json")
    lines = observation["elements"][:-1] if observation else []
    physical = _read_json(static_dir / "physical_ai_audit.json", {})
    try:
        stress = physical["correlation_and_hedge"]["stress_20d"]["overseas"]
        lines.append(_md(f"**EXP-08 物理 AI** 出海链20日跌幅 ≥ 10% 的 {int(stress['windows'])} 个历史窗口"
                         f" · 相对缓冲 {fmt_pct(stress['hedge_spread_pct'])}"
                         f" · 胜率 {fmt_num(stress['positive_buffer_win_rate_pct'], 1)}%"))
    except (KeyError, TypeError, ValueError):
        pass
    if lines:
        lines.append(_md("<font color='grey'>[O] 仅宏观与轮动观察，不构成 V3.8-Frozen 买点信号</font>"))
        elements.append(_card_panel("**🧭 [O] 地缘剪刀差与 EXP-08/09 独立观察池周结（点击展开）**", lines))

    # 6. 折叠面板：完整周报摘要与合规声明
    full_lines = [_md("\n".join(summary_lines[:14]))] if summary_lines else []
    full_lines.append(_md("<font color='grey'>以上复盘严格遵循 V3.8-Frozen 量化研究监测与纪律验证口径，不构成任何投资建议。</font>"))
    elements.append(_card_panel("**📄 本期周报摘要与合规声明（点击展开）**", full_lines))

    # 7. 底部按钮
    if site_url:
        elements.append(
            _columns(
                [
                    _col(
                        [
                            {
                                "tag": "button",
                                "text": {"tag": "plain_text", "content": "打开 C2C 看板 ↗"},
                                "type": "primary_filled",
                                "width": "fill",
                                "behaviors": [{"type": "open_url", "default_url": site_url}],
                            }
                        ],
                        weight=1,
                    )
                ],
                "default",
            )
        )

    title_prefix = "C2C 智算罗盘 · 每周复盘（试跑预览）" if is_test else "C2C 智算罗盘 · 每周复盘"
    return {
        "msg_type": "interactive",
        "card": {
            "schema": "2.0",
            "config": {"wide_screen_mode": True, "update_multi": True},
            "header": {
                "template": "indigo" if gate_ok else "orange",
                "title": {"tag": "plain_text", "content": f"{title_prefix} · {asof}"},
                "subtitle": {"tag": "plain_text", "content": f"V3.8-Frozen 冻结纪律体检 · 报告日 {today}"},
                "text_tag_list": [{"tag": "text_tag", "text": {"tag": "plain_text", "content": tag_text}, "color": tag_color}],
            },
            "body": {"direction": "vertical", "padding": "12px 12px 12px 12px", "elements": elements},
        },
    }


def validate_card_2_0(payload: Dict[str, Any]) -> None:
    """强制校验飞书 Card JSON 2.0 全部红线。"""
    blob = json.dumps(payload, ensure_ascii=False)
    assert payload.get("msg_type") == "interactive"
    assert payload["card"]["schema"] == "2.0"
    assert "C2C" in payload["card"]["header"]["title"]["content"]
    assert "`" not in blob, "Card contains backtick"
    assert blob.count("**") % 2 == 0, "Unclosed bold markers"
    assert not re.search(r"<font[^>]*>(?:(?!</font>).)*<font", blob), "Nested font tags"
    assert "full_4d" not in blob and "jsonl" not in blob, "Engineering term leaked"

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            if node.get("tag") == "column_set":
                assert "padding" not in node, "column_set must not have padding"
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for x in node:
                walk(x)

        elif isinstance(node, str):
            assert node.count("**") % 2 == 0

    walk(payload)


def send_feishu(payload: Dict[str, Any], webhook: str, secret: str = "") -> str:
    body_obj = dict(payload)
    if secret:
        ts = str(int(time.time()))
        body_obj["timestamp"] = ts
        body_obj["sign"] = sign_feishu(secret, ts)
    data = json.dumps(body_obj, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        webhook,
        data=data,
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(req, timeout=15) as resp:
        text = resp.read().decode("utf-8", errors="replace")
        res = json.loads(text)
        code = res.get("code", res.get("StatusCode", -1))
        if code != 0:
            raise RuntimeError(f"飞书推送返回异常: {text}")
        return text


def self_test() -> int:
    with tempfile.TemporaryDirectory(prefix="c2c-weekly-feishu-") as td:
        tmp = Path(td)
        rep = tmp / "weekly.md"
        rep.write_text("# 周报\n## 本周核心结论与下周建议\n- 维持 `V3.8-Frozen` 冻结\n- 严查 `alert_ledger.jsonl` 无违规\n", encoding="utf-8")
        card = build_weekly_card(DEFAULT_SITE_URL, rep, "33/33 PASS", True, is_test=True)
        validate_card_2_0(card)
        blob = json.dumps(card, ensure_ascii=False)
        panel = next(x for x in card["card"]["body"]["elements"] if "独立观察池周结" in str(x))
        assert not panel["expanded"]
        assert all(x in str(panel) for x in ("[O]", "159516", "561980", "物理 AI", "相对缓冲", "近似窗口", "不构成"))
        missing = build_weekly_card(DEFAULT_SITE_URL, rep, "PASS", True, static_dir=tmp)
        validate_card_2_0(missing)
        assert "独立观察池周结" not in str(missing)
        assert "C2C 智算罗盘 · 每周复盘" in blob and "collapsible_panel" in blob and "打开 C2C 看板 ↗" in blob
    print("notify_weekly_feishu self-test: PASS")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="推送 C2C 每周策略复盘飞书 Card 2.0 卡片")
    parser.add_argument("--report", default="", help="周度复盘 Markdown 报告路径")
    parser.add_argument("--gate-status", default="33/33 PASS", help="门禁检查汇总文案")
    parser.add_argument("--gate-failed", action="store_true", help="标记门禁存在失败项")
    parser.add_argument("--dry-run", action="store_true", help="仅校验并打印卡片 JSON，不发送")
    parser.add_argument("--is-test", action="store_true", help="标题标注试跑预览")
    parser.add_argument("--self-test", action="store_true", help="运行离线自测")
    args = parser.parse_args()

    if args.self_test:
        return self_test()

    env = load_local_env()
    site_url = env.get("C2C_SITE_URL", DEFAULT_SITE_URL).strip()
    report_path = Path(args.report) if args.report else None
    payload = build_weekly_card(
        site_url=site_url,
        report_path=report_path,
        gate_pass_text=args.gate_status,
        gate_ok=not args.gate_failed,
        is_test=args.is_test,
    )
    validate_card_2_0(payload)

    if args.dry_run:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return 0

    webhook = (env.get("FEISHU_WEBHOOK") or env.get("FEISHU_WEBHOOK_URL") or "").strip()
    if not webhook:
        print("[SKIP] 未配置 FEISHU_WEBHOOK，跳过飞书周报推送。")
        return 0
    secret = env.get("FEISHU_SECRET", "").strip()
    res = send_feishu(payload, webhook, secret)
    print(f"[PASS] 飞书每周策略复盘卡片推送成功: {res}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
