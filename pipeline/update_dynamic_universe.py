#!/usr/bin/env python3
"""V3.5 动态个股池：东方财富行业 Top30 + 前复权日 K 扫描。

实盘默认联网；``--self-test`` 只使用本文件内置 mock，绝不触网。
"""
from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import json
import math
import tempfile
import time
import urllib.request
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Set, Tuple

ROOT = Path(__file__).resolve().parent.parent
INDEX_PATH = ROOT / "public/data/snapshots/index.json"
STATIC_PATH = ROOT / "public/data/static/dynamic_universe.json"
CHANGELOG_PATH = ROOT / "public/data/signals/universe_changelog.jsonl"
CACHE_DIR = ROOT / ".cache/dynamic_universe_klines"
BOARD_URL = (
    "https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=30&po=1&np=1&fltt=2&invt=2"
    "&fid=f20&fs=b:{bk}+f:!50&fields=f12,f14,f2,f3,f6,f9,f20"
)
SINA_BOARD_URL = (
    "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/"
    "Market_Center.getHQNodeData?page=1&num=30&sort=mktcap&asc=0&node={sw2}&symbol=&_s_r_a=page"
)
QQ_PROXY_KLINE_URL = (
    "https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param={sym},day,,,320,qfq"
)
USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)
DIRECT_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
BOARD_CONFIG = [
    {"bk": "BK1036", "sw2": "sw2_270100", "board_name": "半导体", "engine": "domestic", "c2c_sector_hint": "国产AI芯片/封装"},
    {"bk": "BK0448", "sw2": "sw2_730200", "board_name": "通信设备", "engine": "overseas", "c2c_sector_hint": "光模块/光通信"},
    {"bk": "BK0459", "sw2": "sw2_270200", "board_name": "电子元件", "engine": "overseas", "c2c_sector_hint": "AI PCB/高速元件"},
    {"bk": "BK0546", "sw2": "sw2_610200", "board_name": "玻璃玻纤", "engine": "overseas", "c2c_sector_hint": "高端电子布"},
    {"bk": "BK1039", "sw2": "sw2_270600", "board_name": "电子化学品", "engine": "domestic", "c2c_sector_hint": "光刻胶/电子特气"},
    {"bk": "BK1027", "sw2": "sw2_240500", "board_name": "小金属", "engine": "resource", "c2c_sector_hint": "上游小金属材料"},
    {"bk": "BK0737", "sw2": "sw2_710400", "board_name": "软件开发", "engine": "app", "c2c_sector_hint": "L3 AI应用"},
]

try:
    from pipeline.fetch_daily_live import (  # type: ignore
        compute_fields, exchange_prefix, fetch_kline_by_sym, estimate_amount_yi,
    )
except ImportError:  # python3 pipeline/update_dynamic_universe.py
    from fetch_daily_live import compute_fields, exchange_prefix, fetch_kline_by_sym, estimate_amount_yi  # type: ignore


def finite(value: Any) -> Optional[float]:
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (TypeError, ValueError):
        return None


def log(message: str) -> None:
    print(message, flush=True)


def valid_a_code(code: Any) -> bool:
    value = str(code or "")
    return len(value) == 6 and value[0] in "036" and value.isdigit()


def load_json(path: Path, fallback: Any) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return fallback


def stock_rows(snapshot: Dict[str, Any]) -> Iterable[Dict[str, Any]]:
    yield from snapshot.get("stocks", [])
    for key in ("l3", "metal"):
        yield from snapshot.get(key, {}).get("stocks", [])


def load_base_pool() -> Dict[str, Dict[str, Any]]:
    index = load_json(INDEX_PATH, {})
    latest = index.get("latest")
    entry = next((x for x in index.get("snapshots", []) if x.get("date") == latest), None)
    if not entry:
        raise RuntimeError("snapshots/index.json 没有可用 latest 快照")
    snapshot = load_json(INDEX_PATH.parent / str(entry.get("file")), {})
    result: Dict[str, Dict[str, Any]] = {}
    for row in stock_rows(snapshot):
        code = str(row.get("code", ""))
        if valid_a_code(code) and code not in result:
            result[code] = dict(row)
    return result


def _fetch_board_sina(config: Dict[str, str]) -> List[Dict[str, Any]]:
    req = urllib.request.Request(
        SINA_BOARD_URL.format(sw2=config["sw2"]),
        headers={"User-Agent": USER_AGENT, "Referer": "https://vip.stock.finance.sina.com.cn/"},
    )
    with DIRECT_OPENER.open(req, timeout=15) as response:
        rows = json.loads(response.read().decode("utf-8", errors="replace"))
    if not isinstance(rows, list):
        raise RuntimeError("Sina 行业榜返回非数组")
    normalized: List[Dict[str, Any]] = []
    for r in rows:
        if not isinstance(r, dict):
            continue
        mktcap_wan = finite(r.get("mktcap"))
        normalized.append({
            "f12": str(r.get("code") or ""),
            "f14": str(r.get("name") or ""),
            "f2": finite(r.get("trade")),
            "f3": finite(r.get("changepercent")),
            "f6": finite(r.get("amount")),
            "f9": finite(r.get("per")),
            "f20": mktcap_wan * 1e4 if mktcap_wan is not None else None,
            "_src": "sina_sw2",
        })
    return normalized


def fetch_board(config: Dict[str, str]) -> List[Dict[str, Any]]:
    """优先拉取申万二级行业 Top30（新浪直连，零限流），失败时降级东方财富行业榜。"""
    last_error: Optional[Exception] = None
    for attempt in range(2):
        try:
            rows = _fetch_board_sina(config)
            if rows:
                return rows
        except Exception as exc:  # noqa: BLE001
            last_error = exc
            time.sleep(0.5 * (attempt + 1))
    for attempt in range(2):
        try:
            req = urllib.request.Request(
                BOARD_URL.format(bk=config["bk"]),
                headers={"User-Agent": USER_AGENT, "Referer": "https://quote.eastmoney.com/"},
            )
            with DIRECT_OPENER.open(req, timeout=15) as response:
                payload = json.loads(response.read().decode("utf-8", errors="replace"))
            rows = ((payload.get("data") or {}).get("diff") or [])
            if isinstance(rows, dict):
                rows = list(rows.values())
            if rows:
                return [dict(row, _src="eastmoney") for row in rows if isinstance(row, dict)]
        except Exception as exc:  # noqa: BLE001
            last_error = exc
            time.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"{config['board_name']} 双源请求失败: {last_error}")


def fetch_kline_resilient(sym: str) -> List[Dict[str, Any]]:
    """优先腾讯 proxy 前复权日K（含真实成交额且免 WAF 501），失败降级 fetch_kline_by_sym。"""
    for attempt in range(2):
        try:
            req = urllib.request.Request(
                QQ_PROXY_KLINE_URL.format(sym=sym),
                headers={"User-Agent": USER_AGENT, "Referer": "https://gu.qq.com/"},
            )
            with DIRECT_OPENER.open(req, timeout=15) as response:
                payload = json.loads(response.read().decode("utf-8", errors="replace"))
            node = (payload.get("data") or {}).get(sym) or {}
            raw = node.get("qfqday") or node.get("day") or []
            bars: List[Dict[str, Any]] = []
            for item in raw:
                if not isinstance(item, list) or len(item) < 6:
                    continue
                o, c, h, l, vol = finite(item[1]), finite(item[2]), finite(item[3]), finite(item[4]), finite(item[5])
                if None in (o, c, h, l, vol):
                    continue
                amt_wan = finite(item[8]) if len(item) > 8 else None
                amt_yi = round(amt_wan / 1e4, 4) if amt_wan is not None and amt_wan > 0 else estimate_amount_yi(c, vol, sym)
                bars.append({"day": str(item[0]), "open": o, "close": c, "high": h, "low": l, "volume_hand": vol, "amount_yi": amt_yi})
            if bars:
                time.sleep(0.12)
                return bars
        except Exception:
            time.sleep(0.4 * (attempt + 1))
    return fetch_kline_by_sym(sym)


def fetch_all_boards(fetcher: Callable[[Dict[str, str]], List[Dict[str, Any]]] = fetch_board) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]], List[str]]:
    all_rows: List[Dict[str, Any]] = []
    stats: List[Dict[str, Any]] = []
    warnings: List[str] = []
    for config in BOARD_CONFIG:
        try:
            rows = fetcher(config)
            for row in rows:
                row = dict(row)
                row.update({k: config[k] for k in ("board_name", "engine", "c2c_sector_hint")})
                all_rows.append(row)
            stats.append({"board_name": config["board_name"], "bk": config["bk"], "fetched": len(rows), "eligible": 0})
        except Exception as exc:  # 单板失败不得中断
            warnings.append(f"{config['board_name']}: {exc}")
            stats.append({"board_name": config["board_name"], "bk": config["bk"], "fetched": 0, "eligible": 0, "warning": str(exc)})
        time.sleep(0.45)
    return all_rows, stats, warnings


def parse_board_row(row: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    code = str(row.get("f12", ""))
    name = str(row.get("f14", ""))
    if not valid_a_code(code) or "ST" in name.upper() or "退" in name:
        return None
    cap, amount, pe = finite(row.get("f20")), finite(row.get("f6")), finite(row.get("f9"))
    if cap is None or amount is None or pe is None or not (cap / 1e8 >= 100.0 and amount / 1e8 >= 1.5 and pe > 0):
        return None
    return {
        "code": code, "name": name, "last": finite(row.get("f2")), "chg_pct": finite(row.get("f3")),
        "cap_yi": round(cap / 1e8, 4), "amount_today_yi": round(amount / 1e8, 4), "pe_ttm": pe,
        "board_name": row.get("board_name"), "c2c_sector_hint": row.get("c2c_sector_hint"), "engine": row.get("engine"),
    }


def cache_bars(code: str, fetcher: Callable[[str], List[Dict[str, Any]]] = fetch_kline_resilient) -> List[Dict[str, Any]]:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    path = CACHE_DIR / f"{code}.json"
    if path.exists() and time.time() - path.stat().st_mtime < 86400:
        cached = load_json(path, [])
        if cached:
            return cached
    bars = fetcher(exchange_prefix(code))
    if bars:
        path.write_text(json.dumps(bars, ensure_ascii=False), encoding="utf-8")
    return bars


def own_rs20(bars: List[Dict[str, Any]]) -> Optional[float]:
    closes = [finite(x.get("close")) for x in bars]
    values = [x for x in closes if x is not None]
    return round((values[-1] / values[-21] - 1) * 100, 2) if len(values) > 20 and values[-21] else None


def rank_score(rows: List[Dict[str, Any]]) -> None:
    def component(key: str, reverse: bool) -> Dict[str, float]:
        vals = [finite(x.get(key)) for x in rows]
        nums = [x for x in vals if x is not None]
        lo, hi = (min(nums), max(nums)) if nums else (0.0, 1.0)
        span = hi - lo or 1.0
        out: Dict[str, float] = {}
        for x in rows:
            v = finite(x.get(key))
            if reverse:
                val = lo if v is None else v
                out[x["code"]] = round((val - lo) / span * 100.0, 2)
            else:
                val = hi if v is None else v
                out[x["code"]] = round((hi - val) / span * 100.0, 2)
        return out
    bias, vol, rs, d60 = component("bias_ma20_z", False), component("vol20_ann_pct", False), component("rs20_pct", False), component("d60_pct", True)
    for row in rows:
        row["tp_score"] = round(bias[row["code"]] * .4 + vol[row["code"]] * .25 + rs[row["code"]] * .2 + d60[row["code"]] * .15, 2)


def scan_challengers(candidates: List[Dict[str, Any]], kline_fetcher: Callable[[str], List[Dict[str, Any]]] = fetch_kline_resilient) -> List[Dict[str, Any]]:
    def inspect(candidate: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        try:
            bars = cache_bars(candidate["code"], kline_fetcher)
            if len(bars) < 60:
                return None
            fields = compute_fields(bars, candidate, dt.date.today().year, "stock", code=candidate["code"])
            row = dict(candidate)
            row.update({key: fields.get(key) for key in ("last", "chg_pct", "avg_amount_20d_yi", "regime", "raw_regime", "ma20", "ma60", "bias_ma20_z", "d60_pct", "vol20_ann_pct", "dd_hi52_pct", "atr14_pct")})
            row["rs20_pct"] = own_rs20(bars)
            if row.get("regime") in ("S3", "S4") and (row.get("avg_amount_20d_yi") or 0) >= 2.0 and (row.get("bias_ma20_z") is not None and row["bias_ma20_z"] <= 1.5):
                row["reason"] = "S3/S4站稳MA60，20日均额达标且未过度偏离MA20"
                return row
        except Exception as exc:  # 单只失败不中断
            log(f"[WARN] {candidate.get('code')} K线计算失败: {exc}")
        return None
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        rows = [x for x in pool.map(inspect, candidates) if x]
    rank_score(rows)
    return sorted(rows, key=lambda x: (-float(x.get("tp_score", 0)), x["code"]))[:15]


def _engine_of_base_row(row: Dict[str, Any]) -> str:
    if row.get("engine"):
        return str(row["engine"])
    sec = str(row.get("sector") or ("上游小金属材料" if row.get("metal") else row.get("app") or ""))
    if sec in {"光模块", "电子布"}:
        return "overseas"
    if sec in {"国产AI芯片", "先进封装", "光刻胶", "电子特气", "HBM"}:
        return "domestic"
    if sec == "上游小金属材料":
        return "resource"
    return "app"


def scan_demotions(base: Dict[str, Dict[str, Any]]) -> List[Dict[str, Any]]:
    result = []
    for code, row in base.items():
        name, regime, amount, pe, dd = str(row.get("name", "")), row.get("regime"), finite(row.get("avg_amount_20d_yi")), finite(row.get("pe_ttm")), finite(row.get("dd_hi52_pct"))
        reasons = []
        if "ST" in name.upper() or "退" in name:
            reasons.append("名称含ST或退市风险")
        if regime == "S0" and amount is not None and amount < 0.8:
            reasons.append("S0下跌趋势且20日均额低于0.8亿")
        if regime == "S0" and pe is not None and pe < 0 and dd is not None and dd <= -55.0:
            reasons.append("S0下跌趋势、亏损且距52周高点回撤不小于55%")
        if reasons:
            board = row.get("board") or row.get("sector") or ("上游小金属材料" if row.get("metal") else row.get("app") or "未归属")
            result.append({"code": code, "name": name, "engine": _engine_of_base_row(row), "board": board, "cap_yi": row.get("cap_yi"), "avg_amount_20d_yi": amount, "regime": regime, "dd_hi52_pct": dd, "reason": "；".join(reasons)})
    return result


def read_changelog(path: Path) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    result = []
    for line in path.read_text(encoding="utf-8").splitlines():
        try:
            item = json.loads(line)
            if isinstance(item, dict): result.append(item)
        except ValueError: continue
    return result


def append_changelog(path: Path, challengers: List[Dict[str, Any]], demotions: List[Dict[str, Any]], previous: Dict[str, Any], today: str) -> List[Dict[str, Any]]:
    old_c = {str(x.get("code")) for x in previous.get("challengers", [])}
    old_d = {str(x.get("code")) for x in previous.get("demotions", [])}
    existing_today = {(str(x.get("date")), str(x.get("event")), str(x.get("code"))) for x in read_changelog(path)}
    events = []
    for event, rows, old in (("promoted_challenger", challengers, old_c), ("demoted_watch", demotions, old_d)):
        for row in rows:
            if row["code"] in old or (today, event, row["code"]) in existing_today: continue
            events.append({"date": today, "event": event, "code": row.get("code"), "name": row.get("name"), "engine": row.get("engine", ""), "board": row.get("board", row.get("board_name", "")), "cap_yi": row.get("cap_yi"), "avg_amount_20d_yi": row.get("avg_amount_20d_yi"), "regime": row.get("regime"), "reason": row.get("reason", "")})
    if events:
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a", encoding="utf-8") as handle:
            for event in events: handle.write(json.dumps(event, ensure_ascii=False) + "\n")
    return events


def run(output_path: Path = STATIC_PATH, changelog_path: Path = CHANGELOG_PATH, board_fetcher: Callable[[Dict[str, str]], List[Dict[str, Any]]] = fetch_board, kline_fetcher: Callable[[str], List[Dict[str, Any]]] = fetch_kline_resilient, base: Optional[Dict[str, Dict[str, Any]]] = None, today: Optional[str] = None) -> Dict[str, Any]:
    today = today or dt.date.today().isoformat()
    base = base if base is not None else load_base_pool()
    previous = load_json(output_path, {})
    board_rows, stats, warnings = fetch_all_boards(board_fetcher)
    raw_parsed = [x for x in (parse_board_row(row) for row in board_rows) if x and x["code"] not in base]
    seen_codes: Set[str] = set()
    parsed: List[Dict[str, Any]] = []
    for x in raw_parsed:
        if x["code"] not in seen_codes:
            seen_codes.add(x["code"])
            parsed.append(x)
    for stat in stats:
        stat["eligible"] = sum(1 for x in parsed if x["board_name"] == stat["board_name"])
    challengers = scan_challengers(parsed, kline_fetcher)
    demotions = scan_demotions(base)
    new_events = append_changelog(changelog_path, challengers, demotions, previous, today)
    recent = (read_changelog(changelog_path))[-20:]
    output = {"_meta": {"version": "V3.5", "asof_date": today, "base_pool_count": len(base), "challenger_count": len(challengers), "demotion_count": len(demotions), "warnings": warnings}, "board_stats": stats, "challengers": challengers, "demotions": demotions, "recent_changelog": recent}
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    log(f"动态股池完成：基座 {len(base)}，晋级 {len(challengers)}，降级 {len(demotions)}，新增账本 {len(new_events)}")
    return output


def self_test() -> None:
    def mock_boards(config: Dict[str, str]) -> List[Dict[str, Any]]:
        prefix = {"半导体": "600001", "通信设备": "300001", "电子元件": "688001", "玻璃玻纤": "800001", "电子化学品": "002001", "小金属": "400001", "软件开发": "000001"}[config["board_name"]]
        return [{"f12": prefix, "f14": "ST坏股" if config["board_name"] == "半导体" else "测试龙头", "f2": "12.28", "f3": "1", "f6": "300000000", "f9": "20", "f20": "20000000000"}]
    def mock_kline(sym: str) -> List[Dict[str, Any]]:
        if sym.endswith("300001"):
            return [{"day": f"2026-01-{(i % 28) + 1:02d}", "open": 10 + i * .02, "close": 10 + i * .02 + (.7 if i % 2 else -.7), "high": 10.1 + i * .02, "low": 9.9 + i * .02, "volume_hand": 3000000, "amount_yi": 3.0} for i in range(80)]
        return []
    base = {"600999": {"code": "600999", "name": "旧低流动性股", "regime": "S0", "avg_amount_20d_yi": 0.5, "pe_ttm": 10, "dd_hi52_pct": -20}}
    assert parse_board_row({"f12": "800001", "f14": "北交所", "f2": 1, "f3": 1, "f6": 300000000, "f9": 20, "f20": 20000000000}) is None
    assert parse_board_row({"f12": "300002", "f14": "小市值", "f2": 1, "f3": 1, "f6": 300000000, "f9": 20, "f20": 9999999999}) is None
    assert parse_board_row({"f12": "300003", "f14": "亏损股", "f2": 1, "f3": 1, "f6": 300000000, "f9": -5, "f20": 20000000000}) is None
    with tempfile.TemporaryDirectory(prefix="dynamic_universe_test_") as temp:
        global CACHE_DIR
        old_cache = CACHE_DIR
        root = Path(temp); CACHE_DIR = root / "klines"
        output, ledger = root / "dynamic.json", root / "changelog.jsonl"
        first = run(output, ledger, mock_boards, mock_kline, base=base, today="2026-12-17")
        assert len(first["challengers"]) == 1 and first["challengers"][0]["code"] == "300001" and first["challengers"][0]["tp_score"] is not None
        assert len(first["demotions"]) == 1 and first["demotions"][0]["code"] == "600999"
        before = ledger.read_text(encoding="utf-8").count("\n")
        second = run(output, ledger, mock_boards, mock_kline, base=base, today="2026-12-17")
        assert ledger.read_text(encoding="utf-8").count("\n") == before and len(second["recent_changelog"]) == 2
        CACHE_DIR = old_cache
    print("[PASS] V3.5 dynamic universe self-test")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--self-test", action="store_true", help="离线 mock 自测，绝不联网")
    args = parser.parse_args()
    if args.self_test:
        self_test()
    else:
        run()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
