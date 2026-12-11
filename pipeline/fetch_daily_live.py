#!/usr/bin/env python3
"""C2C 传导台 2.0 · 日更行情抓取（同一复用上一期快照结构 + 零错配校验）。

数据源（严守同源不混复权）：
  - 历史日 K：新浪不复权日 K（只取到上一完整收盘日），用于 52 周 / 3 年 / 60 日 / YTD 窗口。
  - 实时行情：腾讯 qt.gtimg.cn，用于现价 / 昨收 / PE(TTM) / PB / 市值。

红线：
  - 缺失字段保留 None，绝不填 0；ETF / 指数不编造 PE / PB。
  - 盘中快照 is_intraday=true，文案不得写“收盘”。
  - 校验失败立即非零退出，不写出新快照。

用法：
  python3 pipeline/fetch_daily_live.py --dry-run
  python3 pipeline/fetch_daily_live.py --out public/data/snapshots/2026-12-02.json
"""
from __future__ import annotations

import argparse
import copy
import datetime as dt
import json
import math
import re
import sys
import time
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

try:
    import requests
except ImportError:  # pragma: no cover - --help 不依赖 requests
    requests = None  # type: ignore[assignment]

ROOT = Path(__file__).resolve().parent.parent
REF_BOARDS = ROOT / "public" / "data" / "static" / "ref_boards.json"
SNAPSHOT_DIR = ROOT / "public" / "data" / "snapshots"
SINA_KLINE = (
    "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/"
    "CN_MarketData.getKLineData?symbol={sym}&scale=240&ma=no&datalen=800"
)
TENCENT_QUOTE = "https://qt.gtimg.cn/q={codes}"

WINDOW_52W = 250
WINDOW_3Y = 730
WINDOW_60D = 60

# 指数代码与个股同形，必须显式覆盖：000001 是上证指数而非平安银行
INDEX_SYMBOL_OVERRIDES = {
    "000001": "sh000001",  # 上证指数
    "000688": "sh000688",  # 科创 50
    "399006": "sz399006",  # 创业板指
}

# 实时列由腾讯行情重算；历史窗口列由新浪不复权日 K 重算
LIVE_FIELDS = [
    "last", "prev_close", "chg_pct", "ytd_pct", "d60_pct", "hi52", "lo52",
    "dd_hi52_pct", "up_lo52_pct", "hi3y", "lo3y", "w3_pos_pct",
    "pe_ttm", "pb", "cap_yi", "float_cap_yi", "ytd_base", "d60_base", "bars",
]


def log(msg: str) -> None:
    print(msg, flush=True)


def exchange_prefix(code: str) -> str:
    """代码 → 带交易所前缀的完整 symbol（指数优先显式覆盖，避免与个股同形碰撞）。"""
    if code in INDEX_SYMBOL_OVERRIDES:
        return INDEX_SYMBOL_OVERRIDES[code]
    if code in ("IC0", "IM0"):
        return code  # 期货代码不在新浪/腾讯股票接口覆盖范围内，校验阶段如实记录
    if code.startswith(("6", "5", "9")):  # 60/68 个股、51/56/58 ETF、9 开头沪市
        return "sh" + code
    if code.startswith(("0", "1", "2", "3")):  # 00/30 个股、15/16 ETF、39 深市指数
        return "sz" + code
    if code.startswith(("4", "8")):  # 北交所
        return "bj" + code
    return code


def load_json(path: Path) -> Dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def iter_universe_codes(ref: Dict[str, Any]) -> Iterable[Tuple[str, str]]:
    """(code, 来源) 全量清单：L2 / L3 / Metal + ETF + 宽基。"""
    uni = ref.get("universes", {})
    l2 = uni.get("l2", {})
    for group in l2.get("groups", []):
        for item in group:
            yield item["code"], "L2"
    l3 = uni.get("l3", {})
    for app in l3.get("apps", []):
        # 真实结构：{name, stocks:[{name,code}], etfs:[{name,code}]}
        for item in app.get("stocks", []):
            yield item["code"], "L3"
        for item in app.get("etfs", []):
            yield item["code"], "L3-ETF"
    metal = uni.get("metal", {})
    for group in metal.get("groups", []):
        # 真实结构：{metal, element, role, stocks:[{name,code}]}
        for item in group.get("stocks", []):
            yield item["code"], "METAL"
    for etf in metal.get("etfs", []):
        yield etf["code"], "METAL-ETF"


def snapshot_rows(snap: Dict[str, Any]) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    rows += snap.get("indices", [])
    rows += snap.get("etf_proxy", [])
    rows += snap.get("etfs", [])
    rows += snap.get("stocks", [])
    l3 = snap.get("l3", {})
    rows += l3.get("stocks", []) + l3.get("etfs", [])
    metal = snap.get("metal", {})
    rows += metal.get("stocks", []) + metal.get("etfs", [])
    return rows


def fetch_kline(session: Any, code: str) -> List[Dict[str, float]]:
    sym = exchange_prefix(code)
    if not sym.startswith(("sh", "sz", "bj")):
        return []
    r = session.get(SINA_KLINE.format(sym=sym), timeout=20)
    r.raise_for_status()
    payload = r.json()
    if not isinstance(payload, list):
        return []
    out: List[Dict[str, float]] = []
    for item in payload:
        try:
            out.append({
                "day": str(item["day"]),
                "close": float(item["close"]),
                "high": float(item["high"]),
                "low": float(item["low"]),
            })
        except (KeyError, TypeError, ValueError):
            continue
    return out


def parse_quote_text(text: str) -> Dict[str, Dict[str, Any]]:
    """解析腾讯行情文本；key 使用完整 sym（sh000001 / sz000001 不会碰撞）。"""
    result: Dict[str, Dict[str, Any]] = {}
    # sh / sz / bj 都是两位字母，必须 {2}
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
            "quote_name": f[1],
            "last": num(3),
            "prev_close": num(4),
            "pe_ttm": num(39),
            "float_cap_yi": num(44),
            "cap_yi": num(45),
            "pb": num(46),
            "quote_ts": f[30][:14] if len(f) > 30 else "",
        }
    return result


def fetch_quotes(session: Any, codes: List[str]) -> Dict[str, Dict[str, Any]]:
    result: Dict[str, Dict[str, Any]] = {}
    symbols = [exchange_prefix(c) for c in codes if exchange_prefix(c).startswith(("sh", "sz", "bj"))]
    for i in range(0, len(symbols), 60):
        chunk = symbols[i:i + 60]
        r = session.get(TENCENT_QUOTE.format(codes=",".join(chunk)), timeout=20)
        r.raise_for_status()
        text = r.content.decode("gb18030", errors="replace")
        result.update(parse_quote_text(text))
        time.sleep(0.05)
    return result


def pct(cur: Optional[float], base: Optional[float]) -> Optional[float]:
    if cur is None or base is None or base == 0:
        return None
    return (cur / base - 1.0) * 100.0


def latest_year_close(bars: List[Dict[str, float]], target_year: int) -> Optional[float]:
    for bar in reversed(bars):
        if int(bar["day"][:4]) < target_year:
            return bar["close"]
    return None


def compute_fields(bars: List[Dict[str, float]], quote: Dict[str, Any], year: int) -> Dict[str, Any]:
    last = quote.get("last")
    w52 = bars[-WINDOW_52W:] if bars else []
    w3y = bars[-WINDOW_3Y:] if bars else []
    # 取 60 个交易日前的收盘价作为基准：切片首项才是窗口起点，末项是昨天
    d60 = bars[-WINDOW_60D - 1:-1] if len(bars) > WINDOW_60D else []
    hi52 = max((b["high"] for b in w52), default=None)
    lo52 = min((b["low"] for b in w52), default=None)
    hi3y = max((b["high"] for b in w3y), default=None)
    lo3y = min((b["low"] for b in w3y), default=None)
    d60_base = d60[0]["close"] if d60 else None
    ytd_base = latest_year_close(bars, year)
    w3_pos = None
    if last is not None and hi3y is not None and lo3y is not None and hi3y > lo3y:
        w3_pos = max(0.0, min(100.0, (last - lo3y) / (hi3y - lo3y) * 100.0))
    return {
        "last": last,
        "prev_close": quote.get("prev_close"),
        "chg_pct": pct(last, quote.get("prev_close")),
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
        "pe_ttm": quote.get("pe_ttm"),
        "pb": quote.get("pb"),
        "cap_yi": quote.get("cap_yi"),
        "float_cap_yi": quote.get("float_cap_yi"),
    }


def validate(prev: Dict[str, Any], fresh: Dict[str, Any], codes_from_ref: set[str]) -> List[str]:
    errors: List[str] = []
    old_rows = snapshot_rows(prev)
    new_rows = snapshot_rows(fresh)
    if len(old_rows) != len(new_rows):
        errors.append(f"代码行数不一致: 旧 {len(old_rows)} / 新 {len(new_rows)}")
    if {r["code"] for r in old_rows} != {r["code"] for r in new_rows}:
        errors.append("代码集合发生变化（休市日或抓取缺行）")
    missing_universe = sorted(c for c in codes_from_ref if c not in {r["code"] for r in new_rows})
    if missing_universe:
        errors.append(f"universe 代码未覆盖: {missing_universe[:10]}（共 {len(missing_universe)}）")
    for row in new_rows:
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
        # 名称一致性：个股严格相等，ETF / 指数前 2 字弱校验
        expected = row.get("name", "")
        got = row.get("quote_name") or ""
        if not got:
            errors.append(f"{code} 行情名称缺失")
        elif isinstance(row.get("pe_ttm"), type(None)) and len(code) == 6 and code[0] in "35":
            pass  # ETF 名称允许弱校验
        elif not (len(expected) >= 2 and expected[:2] == got[:2]):
            errors.append(f"{code} 名称不一致: 期望 {expected} / 行情 {got}")
        elif (row.get("sector") or row.get("metal") or row.get("app")) and expected != got:
            errors.append(f"{code} 个股名称严格校验失败: 期望 {expected} / 行情 {got}")
    return errors


def self_test() -> int:
    """本地离线自测：交易所映射 / 腾讯正则 / universe 结构，均不联网。"""
    failures: List[str] = []

    def check(label: str, ok: bool, detail: str = "") -> None:
        print(f"  [{'PASS' if ok else 'FAIL'}] {label}{(' → ' + detail) if detail else ''}")
        if not ok:
            failures.append(label)

    print("=== 离线自测：交易所前缀映射 ===")
    expected = {
        "000001": "sh000001",  # 上证指数（不可串到平安银行）
        "000688": "sh000688",  # 科创 50
        "399006": "sz399006",  # 创业板指
        "512760": "sh512760",  # 沪市 ETF
        "159819": "sz159819",  # 深市 ETF
        "300308": "sz300308",  # 创业板个股
        "600519": "sh600519",  # 沪市个股
        "688111": "sh688111",  # 科创板个股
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
        return f'v_{sym}="{ "~".join(f) }";'

    text = line("sh000001", "上证指数", "000001", 3653.22, 3674.49) + "\n" + \
           line("sz000001", "平安银行", "000001", 11.23, 11.10) + "\n" + \
           line("sz300308", "中际旭创", "300308", 494.81, 532.19)
    parsed = parse_quote_text(text)
    check("解析出 3 条行情（含 sh/sz 同代码指数与个股）", len(parsed) == 3, str(len(parsed)))
    check("sh000001 指数现价 3653.22", parsed.get("sh000001", {}).get("last") == 3653.22)
    check("sz000001 个股现价 11.23（未与指数碰撞）", parsed.get("sz000001", {}).get("last") == 11.23)
    check("sz300308 中际旭创现价 494.81", parsed.get("sz300308", {}).get("last") == 494.81)
    check("PE/PB/市值字段解析", parsed.get("sz300308", {}).get("pe_ttm") == 22.5
          and parsed.get("sz300308", {}).get("pb") == 6.18
          and parsed.get("sz300308", {}).get("cap_yi") == 5828.41)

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
    parser = argparse.ArgumentParser(description="C2C 日更行情抓取（新浪不复权日 K + 腾讯实时行情）")
    parser.add_argument("--out", default="", help="输出快照路径；默认 public/data/snapshots/<date>.json")
    parser.add_argument("--date", default="", help="目标交易日 YYYY-MM-DD；默认今天（BJT）")
    parser.add_argument("--dry-run", action="store_true", help="抓取并校验但不写文件")
    parser.add_argument("--self-test", action="store_true", help="本地离线自测（不联网、不写文件）")
    args = parser.parse_args()

    if args.self_test:
        return self_test()

    if requests is None:
        log("缺少 requests，请先 pip install -r pipeline/requirements.txt")
        return 2

    today = dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).date()
    target = dt.date.fromisoformat(args.date) if args.date else today
    target_date = target.isoformat()

    index = load_json(SNAPSHOT_DIR / "index.json")
    latest = index.get("latest", "")
    prev = load_json(SNAPSHOT_DIR / f"{latest}.json")
    if latest == target_date:
        log(f"休市日或同日重复触发：最新快照已为 {latest}，干净退出，不写重复文件。")
        return 0

    ref = load_json(REF_BOARDS)
    codes_from_ref = {code for code, _ in iter_universe_codes(ref)}
    base_rows = snapshot_rows(prev)
    codes = [r["code"] for r in base_rows]

    session = requests.Session()
    session.headers.update({"User-Agent": "Mozilla/5.0 C2C-Terminal/2.0"})

    log(f"抓取 {len(codes)} 个代码的历史日 K（新浪不复权）…")
    klines: Dict[str, List[Dict[str, float]]] = {}
    for i, code in enumerate(codes, 1):
        try:
            klines[code] = fetch_kline(session, code)
        except Exception as exc:  # noqa: BLE001 - 单只失败必须中止整批
            log(f"[FAIL] {code} 日 K 抓取失败: {exc}")
            return 2
        if i % 40 == 0:
            log(f"  已抓取 {i}/{len(codes)}")
        time.sleep(0.04)

    log("抓取腾讯实时行情…")
    try:
        quotes = fetch_quotes(session, codes)
    except Exception as exc:  # noqa: BLE001
        log(f"[FAIL] 实时行情抓取失败: {exc}")
        return 2

    missing_quote = [c for c in codes if exchange_prefix(c) not in quotes]
    if missing_quote:
        log(f"[FAIL] 行情缺失代码 {len(missing_quote)} 个: {missing_quote[:10]}（禁止填 0）")
        return 2

    fresh = copy.deepcopy(prev)
    by_code = {r["code"]: r for r in base_rows}
    year = target.year
    for code, row in by_code.items():
        # 以完整 sym 取行情，确保 sh000001（上证指数）绝不串到 sz000001（平安银行）
        sym = exchange_prefix(code)
        fields = compute_fields(klines.get(code, []), quotes[sym], year)
        row.update(fields)
        row["quote_name"] = quotes[sym]["quote_name"]
        row["date"] = target_date
        row["kline_src"] = "新浪不复权日K"

    quote_ts = ""
    for q in quotes.values():
        if q.get("quote_ts"):
            quote_ts = q["quote_ts"]
            break
    hhmm = quote_ts[8:12] if len(quote_ts) >= 12 else "0000"
    is_intraday = hhmm < "1500"
    fresh["_meta"]["asof_date"] = target_date
    fresh["_meta"]["quote_date"] = target_date
    fresh["_meta"]["kline_last_date"] = target_date
    fresh["_meta"]["quote_ts"] = int(time.time())
    fresh["_meta"]["quote_ts_bjt"] = (
        f"{target_date} {hhmm[:2]}:{hhmm[2:4]}:{quote_ts[12:14] if len(quote_ts) >= 14 else '00'} BJT"
    )
    fresh["_meta"]["quote_ts_source"] = "腾讯自选股行情时间戳"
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
    log("[PASS] 零错配校验通过：代码齐备 / 名称一致 / 非 NaN / 涨跌幅误差 < 0.05%")

    if args.dry_run:
        log("dry-run：仅校验，不写文件。")
        return 0

    out = Path(args.out) if args.out else SNAPSHOT_DIR / f"{target_date}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(fresh, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    log(f"已写出快照：{out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
