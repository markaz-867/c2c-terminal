#!/usr/bin/env python3
"""C2C 传导台 2.0 · 日更行情抓取与历史真实日 K 回填（零第三方依赖 + 零错配校验）。

数据源：
  - 历史日 K：腾讯前复权日 K（web.ifzq.gtimg.cn qfqday / 指数用 day），消除 ETF 份额拆分与个股送转失真，
    用于 52 周 / 3 年 / 60 日 / YTD 窗口及历史收盘回填；按交易日精准截断（盘中 < target_date，收盘 <= target_date）。
  - 股指期货：东财中金所日 K 和实时行情，新浪备选，独立于主表。
  - 实时行情：腾讯 qt.gtimg.cn，用于现价 / 昨收 / PE(TTM) / PB / 市值。

红线：
  - 缺失字段保留 None，绝不填 0；ETF / 指数不编造 PE / PB；历史回填日不穿越今日 PE / PB。
  - 盘中快照 is_intraday=true，文案不得写“收盘”。
  - 校验失败立即非零退出，不写出新快照。

用法：
  python3 pipeline/fetch_daily_live.py --self-test
  python3 pipeline/fetch_daily_live.py --refresh-futures-date 2026-12-24 --dry-run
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
EASTMONEY_QFQ_KLINE = (
    "https://push2his.eastmoney.com/api/qt/stock/kline/get?secid={secid}"
    "&klt=101&fqt=1&end=20500101&lmt=800"
)
FUTURES_SPEC = [("IC0", "IC主力连续", "220.ICM"), ("IM0", "IM主力连续", "220.IMM")]
FUTURES_KLINE = (
    "https://push2his.eastmoney.com/api/qt/stock/kline/get?secid={secid}"
    "&fields1=f1,f2,f3&fields2=f51,f52,f53,f54,f55,f56,f57&klt=101&fqt=0&lmt=800&end=20500101"
)
FUTURES_QUOTE = (
    "https://push2.eastmoney.com/api/qt/stock/get?secid={secid}"
    "&fields=f43,f44,f45,f46,f47,f48,f57,f58,f60,f170,f86"
)
SINA_FUTURES_KLINE = (
    "https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_{code}=/"
    "InnerFuturesNewService.getDailyKLine?symbol={code}"
)
SINA_FUTURES_QUOTE = "https://hq.sinajs.cn/list=nf_IC0,nf_IM0"
TENCENT_QUOTE = "https://qt.gtimg.cn/q={codes}"
KLINE_SRC_LABEL = "腾讯前复权日K"
EASTMONEY_KLINE_SRC_LABEL = "东方财富前复权日K"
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
    "ma20", "ma60", "ma20_slope_pct", "ma60_slope_pct", "above_ma20", "above_ma60",
    "bias_ma20_pct", "bias_ma20_z", "days_no_new_low", "vol_ratio_20_60", "low_10d", "high_20d",
    "amount_yi", "avg_amount_20d_yi", "turnover_pct", "vol20_ann_pct", "atr14_pct",
    "limit_up_60d", "rs5_kc50_pct", "rs20_kc50_pct", "ret20_series", "regime", "raw_regime", "regime_confirmed",
]


def log(msg: str) -> None:
    print(msg, flush=True)


def http_get_bytes(url: str, timeout: int = 20, retries: int = 3) -> bytes:
    last_err: Optional[Exception] = None
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            if "sina" in url:
                req.add_header("Referer", "https://finance.sina.com.cn/")
            with opener.open(req, timeout=timeout) as resp:
                payload = resp.read()
            time.sleep(0.15)
            return payload
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            time.sleep(0.15)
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


REGIME_ACTIONS = {
    "S0": "仅观察，不新建仓",
    "S1": "纳入观察，防破位",
    "S2": "候选重点关注",
    "S3": "趋势持有 / 移动止盈跟踪",
    "S4": "不追高，警惕兑现风险",
}


def finite(value: Any) -> Optional[float]:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def mean(values: Iterable[Optional[float]]) -> Optional[float]:
    nums = [v for v in values if v is not None and math.isfinite(v)]
    return sum(nums) / len(nums) if nums else None


def stddev(values: Iterable[float]) -> Optional[float]:
    nums = [v for v in values if math.isfinite(v)]
    if len(nums) < 2:
        return None
    avg = sum(nums) / len(nums)
    return math.sqrt(sum((v - avg) ** 2 for v in nums) / len(nums))


def determine_regime(fields: Dict[str, Any], breadth_ma20_pct: Optional[float] = None) -> str:
    """按规格优先级 S4→S3→S2→S1→S0，所有输入缺失都保持为不可触发。"""
    bias_z = finite(fields.get("bias_ma20_z"))
    w3_pos = finite(fields.get("w3_pos_pct"))
    above_ma60 = fields.get("above_ma60") is True
    above_ma20 = fields.get("above_ma20") is True
    ma60_slope = finite(fields.get("ma60_slope_pct"))
    ma20_slope = finite(fields.get("ma20_slope_pct"))
    rs5 = finite(fields.get("rs5_kc50_pct"))
    up_lo52 = finite(fields.get("up_lo52_pct"))
    no_new_low = finite(fields.get("days_no_new_low"))
    vol_ratio = finite(fields.get("vol_ratio_20_60"))
    is_sector = breadth_ma20_pct is not None

    if (bias_z is not None and bias_z >= 2.0) or (w3_pos is not None and w3_pos >= 90.0) or (
        is_sector and above_ma60 and breadth_ma20_pct is not None and breadth_ma20_pct >= 80.0
    ):
        return "S4"
    if (above_ma60 and ma60_slope is not None and ma60_slope >= 0.0) and (
        not is_sector or (breadth_ma20_pct is not None and breadth_ma20_pct >= 55.0)
    ):
        return "S3"
    if (above_ma20 and ma20_slope is not None and ma20_slope >= 0.0 and rs5 is not None and rs5 > 0.0) and (
        not is_sector or (breadth_ma20_pct is not None and breadth_ma20_pct >= 40.0)
    ):
        return "S2"
    strict_bottom = up_lo52 is not None and up_lo52 <= 15.0 and no_new_low is not None and no_new_low >= 10.0 and vol_ratio is not None and vol_ratio < 0.85
    sector_repair = is_sector and breadth_ma20_pct is not None and breadth_ma20_pct >= 35.0 and ma20_slope is not None and ma20_slope >= -0.5
    if strict_bottom or sector_repair:
        return "S1"
    if (not above_ma60 and ma60_slope is not None and ma60_slope < 0.0) and (
        not is_sector or (breadth_ma20_pct is not None and breadth_ma20_pct < 30.0)
    ):
        return "S0"
    return "S0"


def confirm_regime(raw_series: List[str]) -> Tuple[str, str, bool]:
    if not raw_series:
        return "S0", "S0", True
    raw_today = raw_series[-1]
    if len(raw_series) < 2:
        return raw_today, raw_today, True
    confirmed = raw_series[0]
    for idx in range(1, len(raw_series)):
        if raw_series[idx] == raw_series[idx - 1]:
            confirmed = raw_series[idx]
    return confirmed, raw_today, confirmed == raw_today


def estimate_amount_yi(bar: Dict[str, Any], code: str = "") -> Optional[float]:
    if code in ("IC0", "IM0"):
        return None  # 期货不可套用股票手数估算成交额
    close = finite(bar.get("close"))
    volume_raw = finite(bar.get("volume_hand"))
    if close is None or volume_raw is None:
        return None
    # 腾讯日K成交量：主板/创业板为手（×100股），科创板（688/689）直接为股（×1股）
    multiplier = 1.0 if code.startswith(("688", "689")) else 100.0
    amount = close * volume_raw * multiplier / 1e8
    return round(amount, 4) if math.isfinite(amount) else None


def parse_tencent_kline_payload(raw: bytes, sym: str) -> List[Dict[str, Any]]:
    payload = json.loads(raw.decode("utf-8", errors="replace"))
    node = (payload.get("data") or {}).get(sym) or {}
    rows = node.get("qfqday") or node.get("day") or []
    if not isinstance(rows, list):
        return []
    out: List[Dict[str, Any]] = []
    for item in rows:
        try:
            # 腾讯格式：[day, open, close, high, low, volume_hand, amount, ...]
            bar = {
                "day": str(item[0]),
                "open": float(item[1]),
                "close": float(item[2]),
                "high": float(item[3]),
                "low": float(item[4]),
                "volume_hand": float(item[5]),
                "source": KLINE_SRC_LABEL,
            }
            amount = finite(item[6]) if len(item) > 6 else None
            if amount is not None and amount > 0:
                # 接口金额口径可能为元/万元，估算时仍以成交量作为统一保底口径。
                bar["amount_yi"] = amount / 1e8 if amount > 1e6 else amount / 1e4
            out.append(bar)
        except (IndexError, TypeError, ValueError):
            continue
    return out


def eastmoney_secid(sym: str) -> Optional[str]:
    if sym.startswith("sh"):
        return f"1.{sym[2:]}"
    if sym.startswith("sz"):
        return f"0.{sym[2:]}"
    return None


def parse_eastmoney_kline_payload(raw: bytes) -> List[Dict[str, Any]]:
    payload = json.loads(raw.decode("utf-8", errors="replace"))
    rows = ((payload.get("data") or {}).get("klines") or [])
    if not isinstance(rows, list):
        return []
    out: List[Dict[str, Any]] = []
    for line in rows:
        try:
            parts = str(line).split(",")
            # 东方财富列：day,open,close,high,low,vol,amount,...
            bar = {
                "day": parts[0],
                "open": float(parts[1]),
                "close": float(parts[2]),
                "high": float(parts[3]),
                "low": float(parts[4]),
                "volume_hand": float(parts[5]),
                "amount_yi": float(parts[6]) / 1e8,
                "source": EASTMONEY_KLINE_SRC_LABEL,
            }
            if not math.isfinite(bar["amount_yi"]):
                bar.pop("amount_yi")
            out.append(bar)
        except (IndexError, TypeError, ValueError):
            continue
    return out


def parse_eastmoney_futures_kline(payload: bytes) -> List[Dict[str, Any]]:
    return [dict(bar, source="东财中金所日K") for bar in parse_eastmoney_kline_payload(payload)]


def parse_sina_futures_kline(payload: bytes) -> List[Dict[str, Any]]:
    text = payload.decode("gbk", errors="replace")
    rows = json.loads(text[text.index("["):text.rindex("]") + 1])
    return [
        {"day": r["d"], "open": float(r["o"]), "close": float(r["c"]),
         "high": float(r["h"]), "low": float(r["l"]), "volume_hand": finite(r.get("v")),
         "amount_yi": None, "source": "新浪中金所日K"}
        for r in rows
    ]


def valid_futures_prices(row: Dict[str, Any]) -> bool:
    low, high, opening, last = (finite(row.get(k)) or 0 for k in ("low", "high", "open", "last"))
    return 0 < low <= opening <= high and low <= last <= high


def parse_eastmoney_futures_quote(payload: bytes) -> Optional[Dict[str, Any]]:
    data = json.loads(payload).get("data") or {}

    def scaled(key: str, scale: float = 10.0) -> Optional[float]:
        value = finite(data.get(key))
        return value / scale if value is not None else None

    quote = {"last": scaled("f43"), "high": scaled("f44"), "low": scaled("f45"),
             "open": scaled("f46"), "prev_close": scaled("f60"), "chg_pct": scaled("f170", 100),
             "amount_yi": scaled("f48", 1e8), "volume_hand": finite(data.get("f47")),
             "code": data.get("f57")}
    if data.get("f86"):
        timestamp = dt.datetime.fromtimestamp(int(data["f86"]), dt.timezone(dt.timedelta(hours=8)))
        quote["date"] = timestamp.date().isoformat()
    return quote if valid_futures_prices(quote) else None


def parse_sina_futures_quotes(payload: bytes) -> Dict[str, Dict[str, Any]]:
    out = {}
    for code, line in re.findall(r'hq_str_nf_(IC0|IM0)\s*=\s*"([^"]*)"', payload.decode("gbk", errors="replace")):
        parts = line.split(",")
        if len(parts) < 37:
            continue
        # 索引 5 金额单位以及 13/14 列结算价口径不确定，昨收统一由日 K 提供。
        quote = {"open": finite(parts[0]), "high": finite(parts[1]), "low": finite(parts[2]),
                 "last": finite(parts[3]), "volume_hand": finite(parts[4]),
                 "amount_yi": None, "date": parts[36].strip()}
        if valid_futures_prices(quote):
            out[code] = quote
    return out


def fetch_eastmoney_kline_by_sym(sym: str) -> List[Dict[str, Any]]:
    secid = eastmoney_secid(sym)
    if not secid:
        return []
    raw = http_get_bytes(EASTMONEY_QFQ_KLINE.format(secid=secid), timeout=20)
    return parse_eastmoney_kline_payload(raw)


def fetch_kline_by_sym(sym: str) -> List[Dict[str, Any]]:
    """腾讯前复权日 K 主源，单只失败或返回空时自动降级东方财富前复权日 K。"""
    if not sym.startswith(("sh", "sz", "bj")):
        return []
    try:
        rows = parse_tencent_kline_payload(
            http_get_bytes(TENCENT_QFQ_KLINE.format(sym=sym), timeout=20), sym,
        )
        if rows:
            return rows
    except Exception as primary_exc:  # noqa: BLE001
        log(f"[WARN] {sym} 腾讯前复权日K失败，切换东方财富：{primary_exc}")
    try:
        rows = fetch_eastmoney_kline_by_sym(sym)
        if rows:
            log(f"[PASS] {sym} 已使用东方财富前复权日K容灾")
        return rows
    except Exception as fallback_exc:  # noqa: BLE001
        log(f"[FAIL] {sym} 东方财富前复权日K也失败：{fallback_exc}")
        return []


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
            "amount_yi": (num(37) / 10000.0) if num(37) is not None else None,
            "turnover_pct": num(38),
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
    benchmark_bars: Optional[List[Dict[str, Any]]] = None,
    code: str = "",
    _confirm: bool = True,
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

    closes = [finite(b.get("close")) for b in bars]
    close_nums = [v for v in closes if v is not None]
    latest_close = last if last is not None else (close_nums[-1] if close_nums else None)

    def moving_average(window: int, end: Optional[int] = None) -> Optional[float]:
        values = close_nums[: len(close_nums) if end is None else end]
        if len(values) < window:
            return None
        return sum(values[-window:]) / window

    ma20 = moving_average(20)
    ma60 = moving_average(60)
    ma20_prev5 = moving_average(20, len(close_nums) - 5) if len(close_nums) >= 25 else None
    ma60_prev10 = moving_average(60, len(close_nums) - 10) if len(close_nums) >= 70 else None
    ma20_slope_pct = pct(ma20, ma20_prev5)
    ma60_slope_pct = pct(ma60, ma60_prev10)
    above_ma20 = latest_close is not None and ma20 is not None and latest_close >= ma20
    above_ma60 = latest_close is not None and ma60 is not None and latest_close >= ma60
    bias_ma20_pct = pct(latest_close, ma20)
    recent_std = stddev(close_nums[-20:]) if len(close_nums) >= 20 else None
    bias_ma20_z = (
        round((latest_close - ma20) / recent_std, 4)
        if latest_close is not None and ma20 is not None and recent_std not in (None, 0)
        else None
    )

    days_no_new_low = None
    if len(bars) >= 2:
        streak = 0
        for idx in range(len(bars) - 1, 0, -1):
            current_low = finite(bars[idx].get("low"))
            prior_lows = [finite(b.get("low")) for b in bars[max(0, idx - 10):idx]]
            prior_lows = [v for v in prior_lows if v is not None]
            if current_low is None or not prior_lows or current_low <= min(prior_lows):
                break
            streak += 1
        days_no_new_low = streak

    volumes = [finite(b.get("volume_hand")) for b in bars]
    vol20 = mean(volumes[-20:]) if len(volumes) >= 20 else None
    vol60 = mean(volumes[-60:]) if len(volumes) >= 60 else None
    vol_ratio_20_60 = round(vol20 / vol60, 4) if vol20 is not None and vol60 not in (None, 0) else None

    historical_amounts: List[Optional[float]] = []
    for bar in bars[-20:]:
        amount = finite(bar.get("amount_yi"))
        historical_amounts.append(amount if amount is not None and amount >= 0 else estimate_amount_yi(bar, code))
    avg_amt_raw = mean(historical_amounts)
    avg_amount_20d_yi = round(avg_amt_raw, 4) if avg_amt_raw is not None else None
    avg_amt5_raw = mean(historical_amounts[-5:]) if len(historical_amounts) >= 5 else None
    shrink_5_20 = round(avg_amt5_raw / avg_amt_raw, 4) if avg_amt5_raw is not None and avg_amt_raw not in (None, 0) else None
    amount_yi = finite(quote.get("amount_yi"))
    if amount_yi is None and bars:
        amount_yi = estimate_amount_yi(bars[-1], code)
    elif amount_yi is not None:
        amount_yi = round(amount_yi, 4)

    returns = [
        (close_nums[i] / close_nums[i - 1] - 1.0)
        for i in range(1, len(close_nums))
        if close_nums[i - 1] != 0
    ]
    ret20 = returns[-20:] if len(returns) >= 20 else returns
    vol20_ann_pct = round((stddev(ret20) or 0.0) * math.sqrt(252.0) * 100.0, 2) if len(ret20) >= 2 else None

    atr_values: List[float] = []
    for idx in range(max(1, len(bars) - 14), len(bars)):
        high = finite(bars[idx].get("high"))
        low = finite(bars[idx].get("low"))
        previous = finite(bars[idx - 1].get("close"))
        if high is not None and low is not None and previous is not None:
            atr_values.append(max(high - low, abs(high - previous), abs(low - previous)))
    atr14_pct = round(sum(atr_values) / len(atr_values) / latest_close * 100.0, 2) if atr_values and latest_close not in (None, 0) else None
    low_values = [finite(b.get("low")) for b in bars[-10:]]
    high_values = [finite(b.get("high")) for b in bars[-20:]]
    low_10d = round(min(v for v in low_values if v is not None), 4) if len(bars) >= 10 and any(v is not None for v in low_values) else None
    high_20d = round(max(v for v in high_values if v is not None), 4) if len(bars) >= 20 and any(v is not None for v in high_values) else None

    threshold = 19.8 if code.startswith(("300", "688")) else 9.8
    limit_up_60d = None
    if len(bars) >= 2:
        up_count = 0
        for idx in range(max(1, len(bars) - 60), len(bars)):
            prev_bar_close = finite(bars[idx - 1].get("close"))
            bar_close = finite(bars[idx].get("close"))
            if prev_bar_close not in (None, 0) and bar_close is not None and (bar_close / prev_bar_close - 1.0) * 100.0 >= threshold:
                up_count += 1
        limit_up_60d = up_count

    def aligned_return(window: int, own: List[Dict[str, Any]], benchmark: List[Dict[str, Any]]) -> Optional[float]:
        own_map = {str(b.get("day")): finite(b.get("close")) for b in own}
        bench_map = {str(b.get("day")): finite(b.get("close")) for b in benchmark}
        common = sorted(set(own_map) & set(bench_map))
        if len(common) <= window:
            return None
        end_day = common[-1]
        start_day = common[-window - 1]
        own_start, own_end = own_map[start_day], own_map[end_day]
        bench_start, bench_end = bench_map[start_day], bench_map[end_day]
        own_ret = pct(own_end, own_start)
        bench_ret = pct(bench_end, bench_start)
        return round(own_ret - bench_ret, 2) if own_ret is not None and bench_ret is not None else None

    rs5_kc50_pct = aligned_return(5, bars, benchmark_bars or [])
    rs20_kc50_pct = aligned_return(20, bars, benchmark_bars or [])
    regime_fields = {
        "bias_ma20_z": bias_ma20_z,
        "w3_pos_pct": w3_pos,
        "above_ma60": above_ma60,
        "above_ma20": above_ma20,
        "ma60_slope_pct": ma60_slope_pct,
        "ma20_slope_pct": ma20_slope_pct,
        "rs5_kc50_pct": rs5_kc50_pct,
        "up_lo52_pct": pct(last, lo52),
        "days_no_new_low": days_no_new_low,
        "vol_ratio_20_60": vol_ratio_20_60,
    }

    raw_today = determine_regime(regime_fields)
    if _confirm and len(bars) >= 2:
        prior_series: List[str] = []
        last_bar_idx = len(bars) - 1
        last_prior_idx = last_bar_idx - 1 if (bars and latest_close is not None and abs(bars[-1]["close"] - latest_close) < 1e-6) else last_bar_idx
        for end in range(max(1, last_prior_idx - 3), last_prior_idx + 1):
            prefix = bars[:end + 1]
            prior = compute_fields(
                prefix,
                {"last": prefix[-1].get("close"), "prev_close": prefix[-2].get("close")},
                year,
                bucket_kind,
                benchmark_bars=benchmark_bars,
                code=code,
                _confirm=False,
            )
            prior_series.append(str(prior.get("regime", "S0")))
        regime, raw_regime, regime_confirmed = confirm_regime(prior_series + [raw_today])
    else:
        regime, raw_regime, regime_confirmed = raw_today, raw_today, True
    open_val = finite(quote.get("open"))
    if open_val is None and bars:
        open_val = finite(bars[-1].get("open"))
    return {
        "last": last,
        "open": round(open_val, 4) if open_val is not None else None,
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
        "ma20": round(ma20, 4) if ma20 is not None else None,
        "ma60": round(ma60, 4) if ma60 is not None else None,
        "ma20_slope_pct": ma20_slope_pct,
        "ma60_slope_pct": ma60_slope_pct,
        "above_ma20": above_ma20 if ma20 is not None else None,
        "above_ma60": above_ma60 if ma60 is not None else None,
        "bias_ma20_pct": bias_ma20_pct,
        "bias_ma20_z": bias_ma20_z,
        "days_no_new_low": days_no_new_low,
        "vol_ratio_20_60": vol_ratio_20_60,
        "low_10d": low_10d,
        "high_20d": high_20d,
        "amount_yi": amount_yi,
        "avg_amount_20d_yi": avg_amount_20d_yi,
        "shrink_5_20": shrink_5_20,
        "turnover_pct": finite(quote.get("turnover_pct")),
        "vol20_ann_pct": vol20_ann_pct,
        "atr14_pct": atr14_pct,
        "limit_up_60d": limit_up_60d,
        "rs5_kc50_pct": rs5_kc50_pct,
        "rs20_kc50_pct": rs20_kc50_pct,
        "ret20_series": [round(v, 4) for v in ret20],
        "regime": regime,
        "raw_regime": raw_regime,
        "regime_confirmed": regime_confirmed,
    }


FuturesHistory = Dict[str, List[Dict[str, Any]]]


def futures_history(code: str, secid: str, target_date: str, intraday: bool,
                    cache: FuturesHistory) -> List[Dict[str, Any]]:
    for url, parse in (
        (FUTURES_KLINE.format(secid=secid), parse_eastmoney_futures_kline),
        (SINA_FUTURES_KLINE.format(code=code), parse_sina_futures_kline),
    ):
        try:
            # 同批历史回填只请求一次，各日单独截断，不向缓存追加盘中 bar。
            if url not in cache:
                cache[url] = []
                cache[url] = parse(http_get_bytes(url, timeout=6, retries=1))
            bars = sorted((b for b in cache[url]
                           if b["day"] < target_date or (not intraday and b["day"] == target_date)),
                          key=lambda b: b["day"])
            if not bars or (not intraday and (len(bars) < 2 or bars[-1]["day"] != target_date)):
                raise ValueError("缺目标日或昨收")
            for i, bar in enumerate(bars):
                if (dt.date.fromisoformat(bar["day"]).isoformat() != bar["day"]
                        or (i and bars[i-1]["day"] == bar["day"])
                        or not valid_futures_prices(dict(bar, last=bar["close"]))):
                    raise ValueError(f"无效日K {bar['day']}")
            return bars
        except Exception as exc:
            log(f"[WARN] {code} {parse.__name__}: {exc}")
    raise ValueError("双源均无有效日K")


def fetch_futures_rows(target_date: str, is_intraday: bool, *,
                       history: Optional[FuturesHistory] = None) -> List[Dict[str, Any]]:
    if history is None:
        history = {}
    rows = []
    sina_quotes = None
    for code, name, secid in FUTURES_SPEC:
        try:
            bars = futures_history(code, secid, target_date, is_intraday, history)
            if is_intraday:
                try:
                    raw = http_get_bytes(FUTURES_QUOTE.format(secid=secid), timeout=6, retries=1)
                    quote = parse_eastmoney_futures_quote(raw)
                    if not quote or quote.get("date", target_date) != target_date:
                        raise ValueError("实时行情为空或日期不符")
                    if quote.get("code") and quote["code"] not in (secid.split(".")[1], code):
                        raise ValueError("合约代码不符")
                except Exception as exc:
                    log(f"[WARN] {code} 东财实时行情: {exc}，尝试新浪")
                    if sina_quotes is None:
                        sina_quotes = parse_sina_futures_quotes(http_get_bytes(SINA_FUTURES_QUOTE, timeout=6, retries=1))
                    quote = sina_quotes.get(code)
                    if not quote or quote["date"] != target_date:
                        raise ValueError("新浪实时行情为空或日期不符")
                # 用盘中行情构造唯一的当日 bar，均线、极值和火花线均截至该时点。
                bars.append({**quote, "day": target_date, "close": quote["last"]})
            today = bars[-1]
            fields = compute_fields(bars, {**today, "last": today["close"], "prev_close": bars[-2]["close"]},
                                    int(target_date[:4]), "future", code=code)
            rows.append({**fields, "code": code, "name": name, "date": target_date,
                         "high": today["high"], "low": today["low"], "limit_up_60d": None,
                         "kline_src": bars[-2]["source"], "asof_note": ""})
        except Exception as exc:
            log(f"[WARN] {code} 股指期货刷新失败，跳过期货组: {exc}")
            return []
    errors = validate_futures(rows, target_date)
    if errors:
        log(f"[WARN] 跳过期货组: {errors}")
        return []
    return rows


def validate_futures(rows: Any, day: str) -> List[str]:
    if (not isinstance(rows, list) or len(rows) != 2 or not all(isinstance(r, dict) for r in rows)
            or sorted(str(r.get("code")) for r in rows) != ["IC0", "IM0"]):
        return ["期货组须包含 IC0 / IM0 各一条"]
    errors = []
    for row in rows:
        code = row["code"]
        prices = [row.get(k) for k in ("hi3y", "hi52", "last", "lo52", "lo3y", "prev_close")]
        if row.get("date") != day or not all(type(v) in (int, float) and math.isfinite(v) and v > 0 for v in prices):
            errors.append(f"{code} 日期或价格无效")
            continue
        hi3, hi, last, lo, lo3, prev = prices
        if not hi3 >= hi >= last >= lo >= lo3:
            errors.append(f"{code} 区间异常")
        expected = {"chg_pct": pct(last, prev), "dd_hi52_pct": pct(last, hi), "up_lo52_pct": pct(last, lo),
                    "ytd_pct": pct(last, finite(row.get("ytd_base"))), "d60_pct": pct(last, finite(row.get("d60_base"))),
                    "w3_pos_pct": round((last - lo3) / (hi3 - lo3) * 100, 1) if hi3 > lo3 else None}
        for key, value in expected.items():
            if row.get(key) != value:
                errors.append(f"{code} {key} 重算不符")
    return errors


def build_sources_meta(source_counts: Dict[str, int]) -> List[str]:
    return [
        f"历史日 K：腾讯/东财双源前复权（QFQ），本轮源计数 {json.dumps(source_counts, ensure_ascii=False)}，严禁不复权混源",
        "实时行情：腾讯行情源；历史字段缺失保留 None，不穿越未来数据。",
    ]


def compute_sector_crowding(
    groups: List[Tuple[str, str, List[Dict[str, Any]]]],
    klines_by_sym: Optional[Dict[str, List[Dict[str, Any]]]] = None,
    cutoff_date: Optional[str] = None,
) -> Dict[str, float]:
    """V3.6 广发/兴业金工：计算各赛道成交额占比在近 250 个交易日的滚动分位数（0~100）。"""
    if not klines_by_sym:
        return {}
    by_day_sec: Dict[str, Dict[str, float]] = {}
    by_day_tot: Dict[str, float] = {}
    seen_code_day: Dict[str, set[str]] = {}
    for _, name, rows in groups:
        for row in rows:
            code = str(row.get("code") or "")
            if not code:
                continue
            sym = exchange_prefix(code, is_index=False)
            bars = klines_by_sym.get(sym) or []
            for b in bars[-260:]:
                d = str(b.get("day") or "")
                if not d or (cutoff_date and d > cutoff_date):
                    continue
                amt = finite(b.get("amount_yi"))
                if amt is None or amt < 0:
                    amt = estimate_amount_yi(b, code) or 0.0
                sec_map = by_day_sec.setdefault(d, {})
                sec_map[name] = sec_map.get(name, 0.0) + amt
                seen = seen_code_day.setdefault(d, set())
                if code not in seen:
                    seen.add(code)
                    by_day_tot[d] = by_day_tot.get(d, 0.0) + amt
    days = sorted(by_day_tot)[-250:]
    if len(days) < 60:
        return {}
    out: Dict[str, float] = {}
    for _, name, _ in groups:
        shares: List[float] = []
        for d in days:
            tot = by_day_tot.get(d, 0.0)
            shares.append(by_day_sec.get(d, {}).get(name, 0.0) / tot if tot > 1e-6 else 0.0)
        cur = shares[-1]
        out[name] = round(sum(1 for x in shares if x <= cur) / len(shares) * 100.0, 1)
    return out


def build_sector_regimes(
    snap: Dict[str, Any],
    prev_sector_regimes: Optional[List[Dict[str, Any]]] = None,
    klines_by_sym: Optional[Dict[str, List[Dict[str, Any]]]] = None,
    cutoff_date: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """由已计算的唯一标的生成 L2 八赛道 + L3 七应用等权状态摘要。"""
    groups: List[Tuple[str, str, List[Dict[str, Any]]]] = []
    l2_rows = snap.get("stocks", [])
    for sector in [
        "光模块", "先进封装", "光刻胶", "国产AI芯片", "HBM", "电子特气", "电子布",
    ]:
        rows = [r for r in l2_rows if r.get("sector") == sector]
        if rows:
            groups.append(("L2", sector, rows))
    metal_rows = snap.get("metal", {}).get("stocks", [])
    if metal_rows:
        groups.append(("L2", "上游小金属材料", metal_rows))

    l3 = snap.get("l3", {})
    for idx, app in enumerate(l3.get("apps", [])):
        rows = list((l3.get("by_app_stocks") or [[]])[idx]) if idx < len(l3.get("by_app_stocks") or []) else []
        if rows:
            groups.append(("L3", app.get("name", f"应用 {idx + 1}"), rows))

    crowd_map = compute_sector_crowding(groups, klines_by_sym, cutoff_date)
    regimes: List[Dict[str, Any]] = []
    for layer, name, rows in groups:
        valid_rows = [r for r in rows if r.get("last") is not None]
        breadth = round(
            sum(1 for r in valid_rows if r.get("above_ma20") is True) / len(valid_rows) * 100.0,
            1,
        ) if valid_rows else None
        avg_chg = mean(r.get("chg_pct") for r in valid_rows)
        avg_drawdown = mean(r.get("dd_hi52_pct") for r in valid_rows)
        avg_ma20_slope = mean(r.get("ma20_slope_pct") for r in valid_rows)
        avg_ma60_slope = mean(r.get("ma60_slope_pct") for r in valid_rows)
        avg_rs5 = mean(r.get("rs5_kc50_pct") for r in valid_rows)
        avg_bias_z = mean(r.get("bias_ma20_z") for r in valid_rows)
        avg_pos = mean(r.get("w3_pos_pct") for r in valid_rows)
        state = determine_regime({
            "bias_ma20_z": avg_bias_z,
            "w3_pos_pct": avg_pos,
            "above_ma60": bool(valid_rows) and sum(1 for r in valid_rows if r.get("above_ma60") is True) / len(valid_rows) >= 0.5,
            "above_ma20": bool(valid_rows) and breadth is not None and breadth >= 50.0,
            "ma60_slope_pct": avg_ma60_slope,
            "ma20_slope_pct": avg_ma20_slope,
            "rs5_kc50_pct": avg_rs5,
            "up_lo52_pct": mean(r.get("up_lo52_pct") for r in valid_rows),
            "days_no_new_low": mean(r.get("days_no_new_low") for r in valid_rows),
            "vol_ratio_20_60": mean(r.get("vol_ratio_20_60") for r in valid_rows),
        }, breadth)
        raw_state = state
        prior = next((x for x in (prev_sector_regimes or []) if x.get("name") == name), None)
        confirmed = raw_state if not prior or prior.get("raw_regime") == raw_state else prior.get("regime", raw_state)
        regimes.append({
            "name": name,
            "layer": layer,
            "breadth_ma20_pct": breadth,
            "avg_chg_pct": round(avg_chg, 2) if avg_chg is not None else None,
            "avg_drawdown_pct": round(avg_drawdown, 2) if avg_drawdown is not None else None,
            "regime": confirmed,
            "raw_regime": raw_state,
            "regime_confirmed": confirmed == raw_state,
            "action": REGIME_ACTIONS[confirmed],
            "invalidation": {"S1": "跌破近10日低点或2×ATR止损位，或状态退回 S0（任一触发即失效）", "S2": "收盘跌破 MA20 连续2日不收回，或跌破2×ATR止损位，或退回 S0（任一触发即失效）", "S3": "跌破 MA60 或跌破20日高回撤2.5×ATR（任一触发即失效）", "S4": "过热警戒态不建议新建仓；偏离回落或跌破 MA20 触发止盈", "S0": "S0 左侧下跌趋势仅作观察，未达入场确认条件"}[confirmed],
            "sample_size": len(valid_rows),
            "crowd_pct": crowd_map.get(name),
            "crowd_alert": bool(crowd_map.get(name) is not None and crowd_map[name] >= 90.0),
        })
    return regimes


def sync_sector_regimes(
    snap: Dict[str, Any],
    prev_sector_regimes: Optional[List[Dict[str, Any]]] = None,
    klines_by_sym: Optional[Dict[str, List[Dict[str, Any]]]] = None,
    cutoff_date: Optional[str] = None,
) -> None:
    derived = snap.setdefault("_derived", {})
    derived["sector_regimes"] = build_sector_regimes(snap, prev_sector_regimes, klines_by_sym=klines_by_sym, cutoff_date=cutoff_date)
    regimes = {item["name"]: item["regime"] for item in derived["sector_regimes"]}
    derived["regime"] = regimes


def norm_name(s: str) -> str:
    clean = re.sub(r"\s+", "", s).replace("Ａ", "A").upper()
    # 剥离 A 股交易所临时前缀（除息 XD / 除权 XR / 除权除息 DR / ST / *ST / S*ST）与科创板后缀（-U/-W/-UW）
    clean = re.sub(r"^(?:S?\*?ST|XD|XR|DR)+", "", clean)
    clean = re.sub(r"-(?:UW|U|W)$", "", clean)
    return clean


def validate(
    prev: Dict[str, Any],
    fresh: Dict[str, Any],
    codes_from_ref: set[str],
    allow_missing_quote_name: bool = False,
) -> List[str]:
    errors: List[str] = []
    meta = fresh.get("_meta", {})
    if "futures" in fresh:
        errors.extend(validate_futures(fresh["futures"], meta.get("asof_date", "")))
    if str(meta.get("asof_date", "")) > "2026-12-01":
        def scan(value: Any, path: str = "_meta") -> None:
            if isinstance(value, dict):
                for key, child in value.items():
                    if key != "asof_date": scan(child, f"{path}.{key}")
            elif isinstance(value, list):
                for idx, child in enumerate(value): scan(child, f"{path}[{idx}]")
            elif isinstance(value, str):
                if "新浪不复权" in value: errors.append(f"元数据 {path} 残留新浪不复权")
                if "2026-12-01" in value: errors.append(f"元数据 {path} 残留归档日期 2026-12-01")
        scan(meta)
    for bucket_kind, row in snapshot_rows_tagged(fresh):
        if bucket_kind == "stock":
            a1 = finite(row.get("amount_yi"))
            a20 = finite(row.get("avg_amount_20d_yi"))
            if a1 is not None and a20 is not None and a1 > 0.2 and (a20 / a1 > 25.0 or a1 / max(a20, 1e-9) > 25.0):
                errors.append(f"{row.get('code')} 成交额量纲异常: amount_yi={a1}, avg_amount_20d_yi={a20}")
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
    prev_sector_regimes: Optional[List[Dict[str, Any]]] = None,
) -> Optional[Dict[str, Any]]:
    """基于前复权历史日 K 构建指定历史交易日收盘快照（估值字段严格留空 None）。"""
    snap = copy.deepcopy(prev_template)
    snap.pop("futures", None)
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
        benchmark = [b for b in klines_by_sym.get("sh000688", []) if b["day"] <= day_str]
        fields = compute_fields(upto, pseudo_quote, year, bucket_kind, benchmark_bars=benchmark, code=row["code"])
        row.update(fields)
        row["date"] = day_str
        row["kline_src"] = (upto[-1].get("source") if upto else KLINE_SRC_LABEL)

    sync_derived_subarrays(snap)
    sync_sector_regimes(snap, prev_sector_regimes)
    snap["_meta"]["asof_date"] = day_str
    snap["_meta"]["quote_date"] = day_str
    snap["_meta"]["kline_last_date"] = day_str
    source_counts: Dict[str, int] = {}
    for bars in klines_by_sym.values():
        source = (bars[-1].get("source") if bars else KLINE_SRC_LABEL)
        source_counts[source] = source_counts.get(source, 0) + 1
    snap["_meta"]["kline_sources"] = source_counts
    snap["_meta"]["sources"] = build_sources_meta(source_counts)
    snap["_meta"]["reuse_caliber"] = f"截至 {day_str}（asof_date）与 {day_str}（kline_last_date）的腾讯/东财前复权日 K（同源 QFQ，消除送转/拆分失真）。"
    snap["_meta"]["l3_caliber"] = f"L3 口径截至 {day_str}，仅使用当期快照可得字段。"
    snap["_meta"]["no_fabrication"] = f"截至 {day_str} 缺失字段保留 None，不穿越未来数据。"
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
        f[37], f[38] = "123456.0", "2.35"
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
    check(
        "成交额/换手率字段解析",
        parsed.get("sz300308", {}).get("amount_yi") == 12.3456
        and parsed.get("sz300308", {}).get("turnover_pct") == 2.35,
    )

    print("=== 离线自测：东财容灾解析与新指标公式 ===")
    eastmoney_raw = json.dumps({"data": {"klines": [
        "2026-12-10,10,11,12,9,100000,1100000,0,0,0",
        "2026-12-11,11,12,13,10,120000,1440000,0,0,0",
    ]}}).encode()
    em_bars = parse_eastmoney_kline_payload(eastmoney_raw)
    check("东财 kline 列解析为 2 根前复权 K", len(em_bars) == 2)
    check("东财 amount 转为亿元", em_bars[-1].get("amount_yi") == 0.0144)

    formula_bars = []
    for i in range(80):
        close = 100.0 + i * 0.5
        formula_bars.append({
            "day": f"2026-01-{i + 1:02d}", "open": close, "close": close,
            "high": close + 1, "low": close - 1, "volume_hand": 10000,
            "source": KLINE_SRC_LABEL,
        })
    formula = compute_fields(
        formula_bars,
        {"last": 140.0, "prev_close": 139.0, "amount_yi": 2.0, "turnover_pct": 1.2},
        2026,
        "stock",
        benchmark_bars=formula_bars,
        code="300001",
    )
    check("MA20/MA60 与斜率为有限数", all(
        formula.get(k) is not None and math.isfinite(float(formula[k]))
        for k in ("ma20", "ma60", "ma20_slope_pct", "ma60_slope_pct")
    ))
    check("20 日收益率数组最多 20 个且保留 4 位", len(formula.get("ret20_series", [])) == 20 and all(
        round(v, 4) == v for v in formula.get("ret20_series", [])
    ))
    check("创业板涨停阈值计数可计算", formula.get("limit_up_60d") == 0)
    check("low_10d/high_20d 计算", formula.get("low_10d") == 134.0 and formula.get("high_20d") == 140.5)

    print("=== 离线自测：S0–S4 优先级与边界 ===")
    base_state = {
        "bias_ma20_z": 0.0, "w3_pos_pct": 50.0, "above_ma60": False,
        "above_ma20": False, "ma60_slope_pct": -1.0, "ma20_slope_pct": -1.0,
        "rs5_kc50_pct": -1.0, "up_lo52_pct": 10.0, "days_no_new_low": 10,
        "vol_ratio_20_60": 1.0,
    }
    s0 = determine_regime({**base_state, "up_lo52_pct": 20.0, "days_no_new_low": 0})
    s1 = determine_regime({**base_state, "ma60_slope_pct": 0.0, "vol_ratio_20_60": 0.7})
    s2 = determine_regime({**base_state, "above_ma20": True, "ma20_slope_pct": 0.1, "rs5_kc50_pct": 1.0})
    s3 = determine_regime({**base_state, "above_ma60": True, "ma60_slope_pct": 0.1})
    s4 = determine_regime({**base_state, "bias_ma20_z": 2.0})
    check("S0 边界", s0 == "S0", s0)
    check("S1 边界", s1 == "S1", s1)
    check("S1 严格 AND：单缩量不筑底", determine_regime({**base_state, "up_lo52_pct": 20.0, "days_no_new_low": 0, "vol_ratio_20_60": 0.7}) == "S0")
    check("两日防抖单日尖刺", confirm_regime(["S0", "S1", "S0"])[0] == "S0")
    check("两日防抖连续切换", confirm_regime(["S0", "S1", "S1"])[0] == "S1")
    meta_prev = {"_meta": {"asof_date": "2026-12-01"}}
    meta_fresh = {"_meta": {"asof_date": "2026-12-02", "reuse_caliber": "洁净", "sources": ["新浪不复权"]}}
    check("元数据残留门禁", any("新浪不复权" in e for e in validate(meta_prev, meta_fresh, set(), allow_missing_quote_name=True)))
    check("S2 边界", s2 == "S2", s2)
    check("S3 边界", s3 == "S3", s3)
    check("S4 优先级覆盖 S3", s4 == "S4", s4)

    print("=== 离线自测：全树零过期递归校验 ===")
    old = load_json(SNAPSHOT_DIR / "2026-12-11.json")
    clean_old = copy.deepcopy(old)
    clean_old["_meta"]["reuse_caliber"] = "截至 2026-12-11 的腾讯/东财前复权日 K。"
    clean_old["_meta"]["l3_caliber"] = "L3 口径截至 2026-12-11。"
    clean_old["_meta"]["no_fabrication"] = "截至 2026-12-11 缺失字段保留 None。"
    clean_old["_meta"]["sources"] = build_sources_meta({"腾讯/东财": 1})
    check("洁净归档全树日期与元数据通过校验", not validate(clean_old, clean_old, set(), allow_missing_quote_name=True))

    print("=== 离线自测：股指期货双源与时点 ===")
    from unittest.mock import patch

    day = "2026-12-24"
    start = dt.date.fromisoformat(day) - dt.timedelta(days=365)
    daily = []
    lines = []
    for i in range(367):
        date = (start + dt.timedelta(days=i)).isoformat()
        price = 1000 + i if i <= 365 else 9000
        daily.append(dict(d=date, o=price-1, c=price, h=price+2, l=price-2, v=30))
        lines.append(f"{date},{price-1},{price},{price+2},{price-2},30,350000000")
    em_k = json.dumps({"data": {"klines": lines}}).encode()
    sina_k = ("var _IC0=(" + json.dumps(daily[::-1]) + ");").encode()
    em_q = json.dumps({"data": dict(f43=13700, f44=13800, f45=13500, f46=13600,
                                    f47=30, f48=250000000, f60=13000, f170=123)}).encode()
    parts = ["1360", "1380", "1350", "1370", "30", "999"] + [""] * 30 + [day, "主力"]
    parts[13:15] = ["1300", "1310"]
    sina_q = "".join(f'var hq_str_nf_{c}="{",".join(parts)}";' for c, _, _ in FUTURES_SPEC).encode("gbk")
    q = parse_eastmoney_futures_quote(em_q)
    check("东财期货报价倍率", q is not None and [q[k] for k in ("last", "high", "low", "open", "prev_close", "chg_pct", "amount_yi")]
          == [1370, 1380, 1350, 1360, 1300, 1.23, 2.5])
    check("新浪 GBK 双合约解析", set(parse_sina_futures_quotes(sina_q)) == {"IC0", "IM0"})

    def fixture(url: str, **kwargs: Any) -> bytes:
        if "eastmoney" in url:
            return em_k if "kline" in url else em_q
        return sina_q if url == SINA_FUTURES_QUOTE else sina_k

    def fallback(url: str, **kwargs: Any) -> bytes:
        return b'{"data":null}' if "eastmoney" in url else fixture(url)

    for source, reader in (("东财", fixture), ("新浪", fallback)):
        with patch(__name__ + ".http_get_bytes", side_effect=reader), patch(__name__ + ".log"):
            history: FuturesHistory = {}
            live = fetch_futures_rows(day, True, history=history)
            closed = fetch_futures_rows(day, False, history=history)
            prior = fetch_futures_rows("2026-12-23", False, history=history)
            check(source + "历史批量回填无串日", len(prior) == 2 and prior[0]["last"] == 1364)
        check(source + "双合约日K与实时", len(closed) == len(live) == 2
              and all(r["kline_src"].startswith(source) for r in closed + live))
        for r in closed:
            check(r["code"] + " 收盘 PIT 与区间", (r["last"], r["prev_close"], r["hi52"], r["lo52"], r["hi3y"], r["lo3y"])
                  == (1365, 1364, 1367, 1114, 1367, 998))
            check(r["code"] + " 涨跌、YTD、60日及分位", r["chg_pct"] == pct(1365, 1364)
                  and r["ytd_pct"] == pct(1365, 1007) and r["d60_pct"] == pct(1365, 1305)
                  and r["w3_pos_pct"] == round(367 / 369 * 100, 1))
            check(r["code"] + " 成交额口径", r["amount_yi"] == r["avg_amount_20d_yi"] == (3.5 if source == "东财" else None))
        for r in live:
            check(r["code"] + " 盘中覆盖当日日K、昨收与走势", r["bars"] == 366 and r["hi52"] == 1380
                  and r["prev_close"] == 1364 and r["chg_pct"] == pct(1370, 1364)
                  and len(r["ret20_series"]) == 20 and r["ret20_series"][-1] == round(1370/1364-1, 4))
    with patch(__name__ + ".http_get_bytes", side_effect=OSError), patch(__name__ + ".log"):
        check("双源均失败时跳过期货", fetch_futures_rows(day, False) == [])
    sample = load_json(SNAPSHOT_DIR / f"{day}.json")
    enriched = {**sample, "futures": closed}
    tagged = snapshot_rows_tagged(enriched)
    check("期货校验与主表守恒", not validate(sample, enriched, set()) and len(tagged) == 198
          and len({exchange_prefix(r["code"], kind == "index") for kind, r in tagged}) == 157)
    if closed:
        for key, bad in (("code", "IM0"), ("date", "2026-12-25"), ("last", 0), ("hi3y", 1), ("chg_pct", 42)):
            broken = {**sample, "futures": [{**closed[0], key: bad}, closed[1]]}
            check("拦截异常期货 " + key, bool(validate(sample, broken, set())))

    print("=== 离线自测：universe 结构与数量 ===")
    ref = load_json(REF_BOARDS)
    codes = {code for code, _ in iter_universe_codes(ref)}
    check("universe 唯一代码 >= 120", len(codes) >= 120, str(len(codes)))
    check("universe 含沪市 ETF 515230", "515230" in codes)
    check("universe 含深市 ETF 159819", "159819" in codes)
    check("universe 含小金属个股 601600", "601600" in codes)
    check("除权除息前缀归一 XD财富趋", norm_name("XD财富趋")[:2] == norm_name("财富趋势")[:2])
    check("除权除息前缀归一 *ST/XR/DR", norm_name("DR中际旭创")[:2] == "中际" and norm_name("*ST示例")[:2] == "示例")

    if failures:
        print(f"[FAIL] 离线自测失败 {len(failures)} 项：{failures}")
        return 1
    print("[PASS] 离线自测全部通过")
    return 0


def refresh_futures_date(day: str, dry_run: bool) -> int:
    path = SNAPSHOT_DIR / f"{day}.json"
    if (not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day) or day == "2026-12-01"
            or path.is_symlink() or not path.is_file()):
        log("[FAIL] 仅可补刷已存在的非冻结日期快照")
        return 2
    old = load_json(path)
    meta = old["_meta"]
    if meta["asof_date"] != day or meta.get("is_intraday") or len(snapshot_rows_tagged(old)) != 198:
        log("[FAIL] 仅支持日期一致、主表完整的收盘快照，无法还原历史盘中时点")
        return 2
    rows = fetch_futures_rows(day, False)
    if len(rows) != 2:
        return 2
    fresh = {**old, "futures": rows}
    codes = {code for code, _ in iter_universe_codes(load_json(REF_BOARDS))}
    errors = validate(old, fresh, codes, allow_missing_quote_name=meta.get("quote_ts") == 0)
    if errors:
        log(f"[FAIL] 补刷校验失败: {errors[:3]}")
        return 2
    if not dry_run:
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(fresh, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
        tmp.replace(path)
    log(f"[PASS] {day} 期货校验通过，" + ("未写盘" if dry_run else "已写盘"))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="C2C 日更行情抓取与历史日 K 回填（腾讯/东财双源前复权日 K + 腾讯实时行情）")
    parser.add_argument("--refresh-futures-date", metavar="YYYY-MM-DD", help="仅补刷指定已有收盘快照的 IC0 / IM0")
    parser.add_argument("--out", default="", help="输出快照路径；默认 public/data/snapshots/<date>.json")
    parser.add_argument("--date", default="", help="目标交易日 YYYY-MM-DD；默认按腾讯行情时间戳自动判定")
    parser.add_argument("--backfill-since", default="", help="用同批日K回填 >= 该日期且 < 今日的历史收盘快照（如 2026-12-02）")
    parser.add_argument("--force", action="store_true", help="强制覆盖已有同日快照")
    parser.add_argument("--dry-run", action="store_true", help="抓取并校验但不写文件")
    parser.add_argument("--self-test", action="store_true", help="本地离线自测（不联网、不写文件）")
    args = parser.parse_args()

    if args.self_test:
        return self_test()
    if args.refresh_futures_date is not None:
        return refresh_futures_date(args.refresh_futures_date, args.dry_run)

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
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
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
    fresh.pop("futures", None)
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
        fields = compute_fields(
            bars,
            quotes[sym],
            year,
            bucket_kind,
            benchmark_bars=[b for b in klines_by_sym.get("sh000688", []) if b["day"] <= target_date],
            code=row["code"],
        )
        row.update(fields)
        row["quote_name"] = quotes[sym]["quote_name"]
        row["date"] = target_date
        row["kline_src"] = (bars[-1].get("source") if bars else KLINE_SRC_LABEL)

    futures_history_cache: FuturesHistory = {}
    futures = fetch_futures_rows(target_date, is_intraday, history=futures_history_cache)
    if len(futures) == 2:
        fresh["futures"] = futures
    sync_derived_subarrays(fresh)
    previous_sector = (prev.get("_derived", {}) or {}).get("sector_regimes")
    sync_sector_regimes(fresh, previous_sector, klines_by_sym=klines_by_sym, cutoff_date=target_date)
    kline_last_day = max(
        (b["day"] for b in klines_by_sym.get("sh000001", []) if (b["day"] < target_date if is_intraday else b["day"] <= target_date)),
        default=target_date,
    )
    fresh["_meta"]["asof_date"] = target_date
    fresh["_meta"]["quote_date"] = target_date
    fresh["_meta"]["kline_last_date"] = kline_last_day
    source_counts: Dict[str, int] = {}
    for sym in unique_syms:
        source = (klines_by_sym.get(sym) or [{}])[-1].get("source", KLINE_SRC_LABEL)
        source_counts[source] = source_counts.get(source, 0) + 1
    fresh["_meta"]["kline_sources"] = source_counts
    fresh["_meta"]["sources"] = build_sources_meta(source_counts)
    fresh["_meta"]["reuse_caliber"] = f"截至 {target_date}（asof_date）与 {kline_last_day}（kline_last_date）的腾讯/东财前复权日 K（同源 QFQ，消除送转/拆分失真）。"
    fresh["_meta"]["l3_caliber"] = f"L3 口径截至 {target_date}，仅使用当期快照可得字段。"
    fresh["_meta"]["no_fabrication"] = f"截至 {target_date} 缺失字段保留 None，不穿越未来数据。"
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

    # 2) 可选：基于同批前复权日 K 顺时回填历史真实交易日收盘快照（串联两日赛道确认防抖）
    backfill_snaps: List[Tuple[str, Dict[str, Any]]] = []
    if args.backfill_since:
        sh_days = [
            b["day"]
            for b in klines_by_sym.get("sh000001", [])
            if args.backfill_since <= b["day"] < target_date
        ]
        prev_hist_sector: Optional[List[Dict[str, Any]]] = None
        for day_str in sh_days:
            out_day = SNAPSHOT_DIR / f"{day_str}.json"
            if day_str == "2026-12-01":
                continue
            if out_day.exists() and not args.force:
                existing = load_json(out_day)
                prev_hist_sector = (existing.get("_derived", {}) or {}).get("sector_regimes")
                continue
            hist_snap = build_historical_snapshot(prev, klines_by_sym, day_str, prev_sector_regimes=prev_hist_sector)
            if not hist_snap:
                log(f"[WARN] {day_str} 历史日 K 不足，跳过")
                continue
            historical_futures = fetch_futures_rows(day_str, False, history=futures_history_cache)
            if len(historical_futures) == 2:
                hist_snap["futures"] = historical_futures
            h_errs = validate(prev, hist_snap, codes_from_ref, allow_missing_quote_name=True)
            if h_errs:
                log(f"[WARN] {day_str} 回填校验有告警，跳过: {h_errs[:3]}")
                continue
            prev_hist_sector = (hist_snap.get("_derived", {}) or {}).get("sector_regimes")
            backfill_snaps.append((day_str, hist_snap))
        if prev_hist_sector:
            sync_sector_regimes(fresh, prev_hist_sector)
        log(f"[PASS] 准备回填 {len(backfill_snaps)} 个真实历史收盘日: {[d for d, _ in backfill_snaps]}")

    if args.dry_run:
        log("dry-run：仅校验，不写文件。")
        return 0

    for day_str, hist_snap in backfill_snaps:
        p = SNAPSHOT_DIR / f"{day_str}.json"
        p.write_text(json.dumps(hist_snap, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        log(f"已写出历史收盘快照：{p.name}")

    out = Path(args.out) if args.out else SNAPSHOT_DIR / f"{target_date}.json"
    if out.resolve() == (SNAPSHOT_DIR / "2026-12-01.json").resolve():
        log("[FAIL] 禁止覆盖冻结快照")
        return 2
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(fresh, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    log(f"已写出最新快照：{out.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
