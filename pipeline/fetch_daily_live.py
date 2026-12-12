#!/usr/bin/env python3
"""C2C 传导台 2.0 · 日更行情抓取与历史真实日 K 回填（零第三方依赖 + 零错配校验）。

数据源（全量同源 · 前复权口径）：
  - 历史日 K：腾讯前复权日 K（web.ifzq.gtimg.cn qfqday / 指数用 day），消除 ETF 份额拆分与个股送转失真，
    用于 52 周 / 3 年 / 60 日 / YTD 窗口及历史收盘回填；按交易日精准截断（盘中 < target_date，收盘 <= target_date）。
  - 实时行情：腾讯 qt.gtimg.cn，用于现价 / 昨收 / PE(TTM) / PB / 市值。

红线：
  - 缺失字段保留 None，绝不填 0；ETF / 指数不编造 PE / PB；历史回填日不穿越今日 PE / PB。
  - 盘中快照 is_intraday=true，文案不得写“收盘”。
  - 校验失败立即非零退出，不写出新快照。

用法：
  python3 pipeline/fetch_daily_live.py --self-test
  python3 pipeline/fetch_daily_live.py --dry-run
  python3 pipeline/fetch_daily_live.py --backfill-since 2026-12-02
"""
from __future__ import annotations

import argparse
import concurrent.futures
import copy
import datetime as dt
import json
import math
import re
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

ROOT = Path(__file__).resolve().parent.parent
REF_BOARDS = ROOT / "public" / "data" / "static" / "ref_boards.json"
SNAPSHOT_DIR = ROOT / "public" / "data" / "snapshots"
TENCENT_QFQ_KLINE = (
    "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={sym},day,,,800,qfq"
)
TENCENT_QUOTE = "https://qt.gtimg.cn/q={codes}"
KLINE_SRC_LABEL = "腾讯前复权日K"
USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) C2C-Terminal/2.0"

WINDOW_52W = 250
WINDOW_3Y = 730
WINDOW_60D = 60

INDEX_SYMBOL_MAP: Dict[str, str] = {
    "000001": "sh000001",  # 上证指数（不可串到平安银行 sz000001）
    "000688": "sh000688",  # 科创50
    "399006": "sz399006",  # 创业板指
}

LIVE_FIELDS = [
    "last", "prev_close", "chg_pct", "ytd_pct", "d60_pct", "hi52", "lo52",
    "dd_hi52_pct", "up_lo52_pct", "hi3y", "lo3y", "w3_pos_pct",
    "pe_ttm", "pb", "cap_yi", "float_cap_yi", "ytd_base", "d60_base", "bars",
]


def log(msg: str) -> None:
    print(msg, flush=True)


def http_get_bytes(url: str, timeout: int = 20, retries: int = 3) -> bytes:
    last_err: Optional[Exception] = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read()
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            time.sleep(0.35 * (attempt + 1))
    raise RuntimeError(f"GET {url} failed after {retries} attempts: {last_err}")


def exchange_prefix(code: str, is_index: bool = False) -> str:
    """映射 6 位证券代码到新浪/腾讯两位交易所前缀。"""
    if is_index or code in INDEX_SYMBOL_MAP:
        return INDEX_SYMBOL_MAP.get(code, ("sh" if code.startswith("0") else "sz") + code)
    if code.startswith(("5", "6", "9")):
        return "sh" + code
    if code.startswith(("0", "1", "2", "3")):
        return "sz" + code
    if code.startswith(("4", "8")):
        return "bj" + code
    return code


def load_json(path: Path) -> Dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def iter_universe_codes(ref: Dict[str, Any]) -> Iterable[Tuple[str, str]]:
    """遍历 ref_boards.json#universes 真实结构，产出 (code, 来源)。"""
    uni = ref.get("universes", {})
    for group in uni.get("l2", {}).get("groups", []):
        for item in group:
            yield item["code"], "L2"
    for app in uni.get("l3", {}).get("apps", []):
        for item in app.get("stocks", []):
            yield item["code"], "L3"
        for item in app.get("etfs", []):
            yield item["code"], "L3-ETF"
    for group in uni.get("metal", {}).get("groups", []):
        for item in group.get("stocks", []):
            yield item["code"], "METAL"
    for etf in uni.get("metal", {}).get("etfs", []):
        yield etf["code"], "METAL-ETF"


def snapshot_rows_tagged(snap: Dict[str, Any]) -> List[Tuple[str, Dict[str, Any]]]:
    """返回 (bucket_kind, row_ref) 列表，保留原结构引用以便逐行就地更新全部 198 行。"""
    out: List[Tuple[str, Dict[str, Any]]] = []
    for r in snap.get("indices", []):
        out.append(("index", r))
    for r in snap.get("etf_proxy", []):
        out.append(("etf", r))
    for r in snap.get("etfs", []):
        out.append(("etf", r))
    for r in snap.get("stocks", []):
        out.append(("stock", r))
    l3 = snap.get("l3", {})
    for r in l3.get("stocks", []):
        out.append(("stock", r))
    for r in l3.get("etfs", []):
        out.append(("etf", r))
    metal = snap.get("metal", {})
    for r in metal.get("stocks", []):
        out.append(("stock", r))
    for r in metal.get("etfs", []):
        out.append(("etf", r))
    return out


def sync_derived_subarrays(snap: Dict[str, Any]) -> None:
    """由已更新的主数组（l3.stocks/etfs、metal.stocks/etfs）全量重建全部 7 个派生嵌套数组，杜绝旧日期残留。"""
    def dedup_by_code(rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        seen: set[str] = set()
        res: List[Dict[str, Any]] = []
        for r in rows:
            c = r.get("code")
            if c and c not in seen:
                seen.add(c)
                res.append(copy.deepcopy(r))
        return res

    l3 = snap.get("l3", {})
    if l3:
        l3_stocks = l3.get("stocks", [])
        l3_etfs = l3.get("etfs", [])
        n_apps = len(l3.get("apps", []))
        l3["stock_unique"] = dedup_by_code(l3_stocks)
        l3["etf_unique"] = dedup_by_code(l3_etfs)
        by_app_s: List[List[Dict[str, Any]]] = [[] for _ in range(n_apps)]
        for r in l3_stocks:
            idx = r.get("app_idx")
            if isinstance(idx, int) and 0 <= idx < n_apps:
                by_app_s[idx].append(copy.deepcopy(r))
        by_app_e: List[List[Dict[str, Any]]] = [[] for _ in range(n_apps)]
        for r in l3_etfs:
            idx = r.get("app_idx")
            if isinstance(idx, int) and 0 <= idx < n_apps:
                by_app_e[idx].append(copy.deepcopy(r))
        l3["by_app_stocks"] = by_app_s
        l3["by_app_etfs"] = by_app_e

    metal = snap.get("metal", {})
    if metal:
        m_stocks = metal.get("stocks", [])
        m_etfs = metal.get("etfs", [])
        n_metals = len(metal.get("metals", []))
        metal["stock_unique"] = dedup_by_code(m_stocks)
        metal["etf_unique"] = dedup_by_code(m_etfs)
        by_m: List[List[Dict[str, Any]]] = [[] for _ in range(n_metals)]
        for r in m_stocks:
            idx = r.get("metal_idx")
            if isinstance(idx, int) and 0 <= idx < n_metals:
                by_m[idx].append(copy.deepcopy(r))
        metal["by_metal_stocks"] = by_m


def fetch_kline_by_sym(sym: str) -> List[Dict[str, Any]]:
    """拉取腾讯前复权日 K（个股/ETF 取 qfqday，指数无复权取 day），按时间升序返回。"""
    if not sym.startswith(("sh", "sz", "bj")):
        return []
    raw = http_get_bytes(TENCENT_QFQ_KLINE.format(sym=sym), timeout=20)
    payload = json.loads(raw.decode("utf-8", errors="replace"))
    node = (payload.get("data") or {}).get(sym) or {}
    rows = node.get("qfqday") or node.get("day") or []
    if not isinstance(rows, list):
        return []
    out: List[Dict[str, Any]] = []
    for item in rows:
        try:
            # 腾讯格式：[day, open, close, high, low, volume, ...]
            out.append({
                "day": str(item[0]),
                "close": float(item[2]),
                "high": float(item[3]),
                "low": float(item[4]),
            })
        except (IndexError, TypeError, ValueError):
            continue
    return out


def parse_quote_text(text: str) -> Dict[str, Dict[str, Any]]:
    """解析腾讯行情返回，以完整 sym（如 sh000001 / sz000001）为 key 防碰撞。"""
    result: Dict[str, Dict[str, Any]] = {}
    for sym, body in re.findall(r'v_([a-z]{2}\d{6})="([^"]*)"', text):
        f = body.split("~")
        if len(f) < 47:
            continue

        def num(idx: int) -> Optional[float]:
            try:
                v = float(f[idx])
                return v if math.isfinite(v) else None
            except (ValueError, IndexError):
                return None

        result[sym] = {
            "quote_name": f[1].strip(),
            "last": num(3),
            "prev_close": num(4),
            "pe_ttm": num(39),
            "float_cap_yi": num(44),
            "cap_yi": num(45),
            "pb": num(46),
            "quote_ts": f[30][:14] if len(f) > 30 else "",
        }
    return result


def fetch_quotes_by_syms(syms: List[str]) -> Dict[str, Dict[str, Any]]:
    result: Dict[str, Dict[str, Any]] = {}
    valid = [s for s in syms if s.startswith(("sh", "sz", "bj"))]
    for i in range(0, len(valid), 60):
        chunk = valid[i:i + 60]
        raw = http_get_bytes(TENCENT_QUOTE.format(codes=",".join(chunk)), timeout=20)
        text = raw.decode("gb18030", errors="replace")
        result.update(parse_quote_text(text))
        time.sleep(0.05)
    return result


def pct(cur: Optional[float], base: Optional[float], digits: int = 2) -> Optional[float]:
    if cur is None or base is None or base == 0:
        return None
    return round((cur / base - 1.0) * 100.0, digits)


def latest_prior_year_close(bars: List[Dict[str, Any]], target_year: int) -> Optional[float]:
    for bar in reversed(bars):
        if int(bar["day"][:4]) < target_year:
            return bar["close"]
    return None


def compute_fields(
    bars: List[Dict[str, Any]],
    quote: Dict[str, Any],
    year: int,
    bucket_kind: str,
) -> Dict[str, Any]:
    last = quote.get("last")
    prev_close = quote.get("prev_close")
    w52 = bars[-WINDOW_52W:] if bars else []
    w3y = bars[-WINDOW_3Y:] if bars else []
    # 取距今约 60 交易日前的收盘价（d60[0]）
    d60_base = bars[-WINDOW_60D - 1]["close"] if len(bars) > WINDOW_60D else (bars[0]["close"] if bars else None)
    hi52 = max((b["high"] for b in w52), default=None)
    lo52 = min((b["low"] for b in w52), default=None)
    hi3y = max((b["high"] for b in w3y), default=None)
    lo3y = min((b["low"] for b in w3y), default=None)
    # 盘中现价若突破历史高低点，将其纳入窗口边界确保回撤 <= 0、上行 >= 0
    if last is not None:
        if hi52 is not None and last > hi52:
            hi52 = last
        if lo52 is not None and last < lo52:
            lo52 = last
        if hi3y is not None and last > hi3y:
            hi3y = last
        if lo3y is not None and last < lo3y:
            lo3y = last
    ytd_base = latest_prior_year_close(bars, year)
    w3_pos = None
    if last is not None and hi3y is not None and lo3y is not None and hi3y > lo3y:
        w3_pos = round(max(0.0, min(100.0, (last - lo3y) / (hi3y - lo3y) * 100.0)), 1)

    is_stock = bucket_kind == "stock"
    pe_val = quote.get("pe_ttm") if is_stock else None
    pb_val = quote.get("pb") if is_stock else None
    cap_val = quote.get("cap_yi") if bucket_kind != "index" else None
    fcap_val = quote.get("float_cap_yi") if bucket_kind != "index" else None
    if bucket_kind == "etf":
        # 腾讯对 ETF 常把市值放空或为 0，若 <= 0 留 None
        cap_val = cap_val if (cap_val is not None and cap_val > 0) else None
        fcap_val = fcap_val if (fcap_val is not None and fcap_val > 0) else None

    return {
        "last": last,
        "prev_close": prev_close,
        "chg_pct": pct(last, prev_close),
        "ytd_pct": pct(last, ytd_base),
        "d60_pct": pct(last, d60_base),
        "hi52": hi52,
        "lo52": lo52,
        "dd_hi52_pct": pct(last, hi52),
        "up_lo52_pct": pct(last, lo52),
        "hi3y": hi3y,
        "lo3y": lo3y,
        "w3_pos_pct": w3_pos,
        "ytd_base": ytd_base,
        "d60_base": d60_base,
        "bars": len(bars),
        "pe_ttm": pe_val,
        "pb": pb_val,
        "cap_yi": cap_val,
        "float_cap_yi": fcap_val,
    }


def norm_name(s: str) -> str:
    return re.sub(r"\s+", "", s).replace("Ａ", "A").upper()


def validate(
    prev: Dict[str, Any],
    fresh: Dict[str, Any],
    codes_from_ref: set[str],
    allow_missing_quote_name: bool = False,
) -> List[str]:
    errors: List[str] = []
    old_rows = [r for _, r in snapshot_rows_tagged(prev)]
    new_tagged = snapshot_rows_tagged(fresh)
    new_rows = [r for _, r in new_tagged]

    if len(old_rows) != len(new_rows):
        errors.append(f"代码行数不一致: 旧 {len(old_rows)} / 新 {len(new_rows)}")
    if {r["code"] for r in old_rows} != {r["code"] for r in new_rows}:
        errors.append("代码集合发生变化（抓取缺行）")
    missing_universe = sorted(c for c in codes_from_ref if c not in {r["code"] for r in new_rows})
    if missing_universe:
        errors.append(f"universe 代码未覆盖: {missing_universe[:10]}（共 {len(missing_universe)}）")

    for bucket_kind, row in new_tagged:
        code = row["code"]
        for field in LIVE_FIELDS:
            value = row.get(field)
            if value is None:
                continue
            if isinstance(value, float) and not math.isfinite(value):
                errors.append(f"{code} 字段 {field} 非有限数")
        if row.get("last") is None or row.get("prev_close") is None:
            errors.append(f"{code} 缺少现价或昨收（不可填 0）")
            continue
        calc = (row["last"] / row["prev_close"] - 1.0) * 100.0
        if row.get("chg_pct") is None or abs(calc - row["chg_pct"]) > 0.05:
            errors.append(f"{code} 涨跌幅重算误差超限: 接口 {row.get('chg_pct')} / 重算 {calc:.4f}")
        # 派生区间与百分比数学自洽校验
        hi52, lo52, hi3y, lo3y = row.get("hi52"), row.get("lo52"), row.get("hi3y"), row.get("lo3y")
        if hi52 is not None and lo52 is not None and hi52 < lo52:
            errors.append(f"{code} hi52({hi52}) < lo52({lo52})")
        if hi3y is not None and lo3y is not None and hi3y < lo3y:
            errors.append(f"{code} hi3y({hi3y}) < lo3y({lo3y})")
        if hi3y is not None and hi52 is not None and hi3y < hi52:
            errors.append(f"{code} hi3y({hi3y}) < hi52({hi52})")
        if lo3y is not None and lo52 is not None and lo3y > lo52:
            errors.append(f"{code} lo3y({lo3y}) > lo52({lo52})")
        for fld, base_key in [
            ("ytd_pct", "ytd_base"),
            ("d60_pct", "d60_base"),
            ("dd_hi52_pct", "hi52"),
            ("up_lo52_pct", "lo52"),
        ]:
            bv = row.get(base_key)
            fv = row.get(fld)
            if bv is not None and bv != 0 and fv is not None:
                expect = (row["last"] / bv - 1.0) * 100.0
                if abs(expect - fv) > 0.1:
                    errors.append(f"{code} {fld} 重算偏差超限: 值 {fv} / 重算 {expect:.2f}")
        if hi3y is not None and lo3y is not None and hi3y > lo3y and row.get("w3_pos_pct") is not None:
            expect_pos = max(0.0, min(100.0, (row["last"] - lo3y) / (hi3y - lo3y) * 100.0))
            if abs(expect_pos - row["w3_pos_pct"]) > 0.2:
                errors.append(f"{code} w3_pos_pct 重算偏差超限: 值 {row['w3_pos_pct']} / 重算 {expect_pos:.1f}")
        if bucket_kind != "stock" and (row.get("pe_ttm") is not None or row.get("pb") is not None):
            errors.append(f"{code} ({bucket_kind}) 不应含 PE/PB")
        if not allow_missing_quote_name:
            expected = norm_name(row.get("name", ""))
            got = norm_name(row.get("quote_name") or "")
            if not got:
                errors.append(f"{code} 行情名称缺失")
            elif bucket_kind == "stock" and expected[:2] != got[:2]:
                errors.append(f"{code} 个股名称校验失败: 期望 {row.get('name')} / 行情 {row.get('quote_name')}")

    # 递归遍历整个 JSON 树，确保所有派生嵌套数组（by_app_stocks / stock_unique / by_metal_stocks 等）0 残留旧日期、与主行 100% 同值
    target_day = fresh.get("_meta", {}).get("asof_date", "")
    primary_map = {r["code"]: (r.get("last"), r.get("chg_pct")) for r in new_rows if r.get("code")}

    def walk_check(obj: Any, path: str = "") -> None:
        if isinstance(obj, list):
            for idx, item in enumerate(obj):
                walk_check(item, f"{path}[{idx}]")
        elif isinstance(obj, dict):
            if "code" in obj and "last" in obj and "date" in obj:
                c = obj["code"]
                if target_day and obj.get("date") != target_day:
                    errors.append(f"嵌套对象日期过期 {path}({c}): {obj.get('date')} != {target_day}")
                if c in primary_map:
                    p_last, p_chg = primary_map[c]
                    if obj.get("last") != p_last or obj.get("chg_pct") != p_chg:
                        errors.append(f"嵌套对象与主行不一致 {path}({c}): ({obj.get('last')},{obj.get('chg_pct')}) != ({p_last},{p_chg})")
            else:
                for k, v in obj.items():
                    if k != "_meta":
                        walk_check(v, f"{path}.{k}" if path else k)

    walk_check(fresh)
    return errors


def build_historical_snapshot(
    prev_template: Dict[str, Any],
    klines_by_sym: Dict[str, List[Dict[str, Any]]],
    day_str: str,
) -> Optional[Dict[str, Any]]:
    """基于新浪不复权历史日 K 构建指定历史交易日收盘快照（估值字段严格留空 None）。"""
    snap = copy.deepcopy(prev_template)
    year = int(day_str[:4])
    for bucket_kind, row in snapshot_rows_tagged(snap):
        sym = exchange_prefix(row["code"], is_index=(bucket_kind == "index"))
        all_bars = klines_by_sym.get(sym, [])
        upto = [b for b in all_bars if b["day"] <= day_str]
        if len(upto) < 2:
            return None
        cur_bar = upto[-1]
        prev_bar = upto[-2]
        pseudo_quote = {
            "last": cur_bar["close"],
            "prev_close": prev_bar["close"],
            "pe_ttm": None,
            "pb": None,
            "cap_yi": None,
            "float_cap_yi": None,
        }
        fields = compute_fields(upto, pseudo_quote, year, bucket_kind)
        row.update(fields)
        row["date"] = day_str
        row["kline_src"] = KLINE_SRC_LABEL

    sync_derived_subarrays(snap)
    snap["_meta"]["asof_date"] = day_str
    snap["_meta"]["quote_date"] = day_str
    snap["_meta"]["kline_last_date"] = day_str
    snap["_meta"]["kline_sources"] = {KLINE_SRC_LABEL: len(klines_by_sym)}
    snap["_meta"]["window_caliber"] = (
        f"52周/3年/60日/YTD 历史窗口均截至 {day_str}（{KLINE_SRC_LABEL}历史收盘回填，消除送转/ETF拆分失真；历史 PE/PB/市值留空不穿越）。"
    )
    snap["_meta"]["quote_ts"] = 0
    snap["_meta"]["quote_ts_bjt"] = f"{day_str} 15:00:00 BJT（收盘回填）"
    snap["_meta"]["quote_ts_source"] = f"{KLINE_SRC_LABEL}历史收盘"
    snap["_meta"]["quote_kind"] = f"{day_str} 全日收盘快照（由{KLINE_SRC_LABEL}回填；历史 PE/PB/市值无历史源、如实留空不穿越）"
    snap["_meta"]["is_intraday"] = False
    snap["_meta"]["state"] = "[L] LIVE 历史收盘回填快照（独立于 C2C 账本）"
    return snap


def self_test() -> int:
    """本地离线自测：交易所映射 / 腾讯正则 / universe 结构，均不联网。"""
    failures: List[str] = []

    def check(label: str, ok: bool, detail: str = "") -> None:
        print(f"  [{'PASS' if ok else 'FAIL'}] {label}{(' → ' + detail) if detail else ''}")
        if not ok:
            failures.append(label)

    print("=== 离线自测：交易所前缀映射 ===")
    expected = {
        "000001": "sh000001",
        "000688": "sh000688",
        "399006": "sz399006",
        "512760": "sh512760",
        "159819": "sz159819",
        "300308": "sz300308",
        "600519": "sh600519",
        "688111": "sh688111",
    }
    for code, want in expected.items():
        got = exchange_prefix(code)
        check(f"exchange_prefix({code}) == {want}", got == want, got)

    print("=== 离线自测：腾讯行情正则解析（两位交易所字母） ===")

    def line(sym: str, name: str, code: str, last: float, prev: float) -> str:
        f = [""] * 47
        f[0], f[1], f[2], f[3], f[4] = "1", name, code, str(last), str(prev)
        f[30] = "20261201155924"
        f[39], f[44], f[45], f[46] = "22.50", "5492.08", "5828.41", "6.18"
        return f'v_{sym}="{"~".join(f)}";'

    text = "\n".join([
        line("sh000001", "上证指数", "000001", 3653.22, 3674.49),
        line("sz000001", "平安银行", "000001", 11.23, 11.10),
        line("sz300308", "中际旭创", "300308", 494.81, 532.19),
    ])
    parsed = parse_quote_text(text)
    check("解析出 3 条行情（含 sh/sz 同代码指数与个股）", len(parsed) == 3, str(len(parsed)))
    check("sh000001 指数现价 3653.22", parsed.get("sh000001", {}).get("last") == 3653.22)
    check("sz000001 个股现价 11.23（未与指数碰撞）", parsed.get("sz000001", {}).get("last") == 11.23)
    check("sz300308 中际旭创现价 494.81", parsed.get("sz300308", {}).get("last") == 494.81)
    check(
        "PE/PB/市值字段解析",
        parsed.get("sz300308", {}).get("pe_ttm") == 22.5
        and parsed.get("sz300308", {}).get("pb") == 6.18
        and parsed.get("sz300308", {}).get("cap_yi") == 5828.41,
    )

    print("=== 离线自测：universe 结构与数量 ===")
    ref = load_json(REF_BOARDS)
    codes = {code for code, _ in iter_universe_codes(ref)}
    check("universe 唯一代码 >= 120", len(codes) >= 120, str(len(codes)))
    check("universe 含沪市 ETF 515230", "515230" in codes)
    check("universe 含深市 ETF 159819", "159819" in codes)
    check("universe 含小金属个股 601600", "601600" in codes)

    if failures:
        print(f"[FAIL] 离线自测失败 {len(failures)} 项：{failures}")
        return 1
    print("[PASS] 离线自测全部通过")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="C2C 日更行情抓取与历史日 K 回填（新浪不复权日 K + 腾讯实时行情）")
    parser.add_argument("--out", default="", help="输出快照路径；默认 public/data/snapshots/<date>.json")
    parser.add_argument("--date", default="", help="目标交易日 YYYY-MM-DD；默认按腾讯行情时间戳自动判定")
    parser.add_argument("--backfill-since", default="", help="用同批新浪日K回填 >= 该日期且 < 今日的历史收盘快照（如 2026-12-02）")
    parser.add_argument("--force", action="store_true", help="强制覆盖已有同日快照")
    parser.add_argument("--dry-run", action="store_true", help="抓取并校验但不写文件")
    parser.add_argument("--self-test", action="store_true", help="本地离线自测（不联网、不写文件）")
    args = parser.parse_args()

    if args.self_test:
        return self_test()

    index = load_json(SNAPSHOT_DIR / "index.json")
    latest = index.get("latest", "")
    prev = load_json(SNAPSHOT_DIR / f"{latest}.json")
    ref = load_json(REF_BOARDS)
    codes_from_ref = {code for code, _ in iter_universe_codes(ref)}

    tagged = snapshot_rows_tagged(prev)
    unique_syms = sorted({exchange_prefix(r["code"], is_index=(k == "index")) for k, r in tagged})

    log(f"抓取 {len(unique_syms)} 个唯一标的的腾讯实时行情…")
    quotes = fetch_quotes_by_syms(unique_syms)
    missing_quote = [s for s in unique_syms if s not in quotes]
    if missing_quote:
        log(f"[FAIL] 行情缺失 {len(missing_quote)} 个: {missing_quote[:10]}")
        return 2

    # 以 sh000001 腾讯行情时间戳判定真实交易日，避免休市日误写空快照
    sh_ts = quotes.get("sh000001", {}).get("quote_ts", "")
    quote_day = f"{sh_ts[:4]}-{sh_ts[4:6]}-{sh_ts[6:8]}" if len(sh_ts) >= 8 else ""
    hhmm_now = sh_ts[8:12] if len(sh_ts) >= 12 else "1500"
    now_is_intraday = hhmm_now < "1500"
    prev_is_intraday = bool(prev.get("_meta", {}).get("is_intraday", False))
    target_date = args.date or quote_day or dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).date().isoformat()
    can_upgrade_to_close = (latest == target_date and prev_is_intraday and not now_is_intraday)
    if latest == target_date and not can_upgrade_to_close and not args.force and not args.backfill_since:
        log(f"休市日或同日重复触发：最新快照已为 {latest} 全日收盘（行情日 {quote_day}），干净退出。")
        return 0
    if can_upgrade_to_close:
        log(f"检测到 {target_date} 已有盘中快照，现已收盘（{hhmm_now}），自动升级为全日收盘快照…")

    log(f"并发抓取 {len(unique_syms)} 个唯一标的的{KLINE_SRC_LABEL}…")
    klines_by_sym: Dict[str, List[Dict[str, Any]]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        future_map = {pool.submit(fetch_kline_by_sym, sym): sym for sym in unique_syms}
        for fut in concurrent.futures.as_completed(future_map):
            sym = future_map[fut]
            try:
                klines_by_sym[sym] = fut.result()
            except Exception as exc:  # noqa: BLE001
                log(f"[FAIL] {sym} 日 K 抓取失败: {exc}")
                return 2

    # 1) 构建今日实时快照（就地更新 fresh 全部 198 行，绝不漏跨赛道重复行）
    fresh = copy.deepcopy(prev)
    year = int(target_date[:4])
    hhmm = sh_ts[8:12] if len(sh_ts) >= 12 else "1500"
    sec = sh_ts[12:14] if len(sh_ts) >= 14 else "00"
    is_intraday = hhmm < "1500"
    for bucket_kind, row in snapshot_rows_tagged(fresh):
        sym = exchange_prefix(row["code"], is_index=(bucket_kind == "index"))
        # 盘中只用截至上一完整收盘日（< target_date），已收盘则纳入当日完整日 K（<= target_date）
        bars = [
            b for b in klines_by_sym.get(sym, [])
            if (b["day"] < target_date if is_intraday else b["day"] <= target_date)
        ]
        fields = compute_fields(bars, quotes[sym], year, bucket_kind)
        row.update(fields)
        row["quote_name"] = quotes[sym]["quote_name"]
        row["date"] = target_date
        row["kline_src"] = KLINE_SRC_LABEL

    sync_derived_subarrays(fresh)
    kline_last_day = max(
        (b["day"] for b in klines_by_sym.get("sh000001", []) if (b["day"] < target_date if is_intraday else b["day"] <= target_date)),
        default=target_date,
    )
    fresh["_meta"]["asof_date"] = target_date
    fresh["_meta"]["quote_date"] = target_date
    fresh["_meta"]["kline_last_date"] = kline_last_day
    fresh["_meta"]["kline_sources"] = {KLINE_SRC_LABEL: len(unique_syms)}
    fresh["_meta"]["window_caliber"] = (
        f"52周/3年/60日/YTD 历史窗口均截至 {kline_last_day}（{KLINE_SRC_LABEL}，消除送转/ETF拆分失真）；"
        + (f"现价/涨跌为 {target_date} 盘中快照，不混算收盘。" if is_intraday else f"现价/涨跌为 {target_date} 全日收盘。")
    )
    fresh["_meta"]["quote_ts"] = int(time.time())
    fresh["_meta"]["quote_ts_bjt"] = f"{target_date} {hhmm[:2]}:{hhmm[2:4]}:{sec} BJT"
    fresh["_meta"]["quote_ts_source"] = "腾讯实时行情时间戳"
    fresh["_meta"]["is_intraday"] = is_intraday
    fresh["_meta"]["quote_kind"] = (
        f"抓取时点 {target_date} {hhmm[:2]}:{hhmm[2:4]} BJT；"
        + ("当日尚未全日收盘，属盘中快照，非全日收盘价" if is_intraday else "全日收盘行情")
    )
    fresh["_meta"]["state"] = "[L] LIVE 行情快照（独立于 C2C 账本）"

    errors = validate(prev, fresh, codes_from_ref)
    if errors:
        log("[FAIL] 零错配校验未通过，中止写盘：")
        for e in errors[:30]:
            log("  - " + e)
        return 2
    log(f"[PASS] {target_date} 零错配校验通过（{len(unique_syms)} 唯一代码 / 198 行，is_intraday={is_intraday}）")

    # 2) 可选：基于同批新浪日 K 回填历史真实交易日收盘快照
    backfill_snaps: List[Tuple[str, Dict[str, Any]]] = []
    if args.backfill_since:
        sh_days = [
            b["day"]
            for b in klines_by_sym.get("sh000001", [])
            if args.backfill_since <= b["day"] < target_date
        ]
        for day_str in sh_days:
            out_day = SNAPSHOT_DIR / f"{day_str}.json"
            if out_day.exists() and not args.force:
                continue
            hist_snap = build_historical_snapshot(prev, klines_by_sym, day_str)
            if not hist_snap:
                log(f"[WARN] {day_str} 历史日 K 不足，跳过")
                continue
            h_errs = validate(prev, hist_snap, codes_from_ref, allow_missing_quote_name=True)
            if h_errs:
                log(f"[WARN] {day_str} 回填校验有告警，跳过: {h_errs[:3]}")
                continue
            backfill_snaps.append((day_str, hist_snap))
        log(f"[PASS] 准备回填 {len(backfill_snaps)} 个真实历史收盘日: {[d for d, _ in backfill_snaps]}")

    if args.dry_run:
        log("dry-run：仅校验，不写文件。")
        return 0

    for day_str, hist_snap in backfill_snaps:
        p = SNAPSHOT_DIR / f"{day_str}.json"
        p.write_text(json.dumps(hist_snap, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        log(f"已写出历史收盘快照：{p.name}")

    out = Path(args.out) if args.out else SNAPSHOT_DIR / f"{target_date}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(fresh, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    log(f"已写出最新快照：{out.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
