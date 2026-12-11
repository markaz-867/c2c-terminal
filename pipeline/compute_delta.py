#!/usr/bin/env python3
"""C2C 传导台 2.0 · 扫描全部快照维护 index.json 并计算最新异动 delta_latest.json。

特点：
- 自动扫描 public/data/snapshots/YYYY-MM-DD.json（按日期倒序去重），自动同步进 index.json；
- 领涨 / 领跌 / 深回撤榜按 6 位代码去重，避免跨赛道标的重复占坑；
- 严格保留每个快照真实的 is_intraday 与 quote_ts_bjt 标识。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any, Dict, List

ROOT = Path(__file__).resolve().parent.parent
SNAPSHOT_DIR = ROOT / "public" / "data" / "snapshots"
INDEX_PATH = SNAPSHOT_DIR / "index.json"
DELTA_PATH = SNAPSHOT_DIR / "delta_latest.json"
DATE_FILE_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})\.json$")


def load_json(path: Path) -> Dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, data: Dict[str, Any]) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def all_rows(snap: Dict[str, Any]) -> List[Dict[str, Any]]:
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


def stock_rows_unique(snap: Dict[str, Any]) -> List[Dict[str, Any]]:
    """按代码去重的个股池（用于异动榜排名，不含跨赛道重复占位）。"""
    seen: Dict[str, Dict[str, Any]] = {}
    for bucket_label, rows in [
        ("L2 半导体", snap.get("stocks", [])),
        ("L3 AI 应用", snap.get("l3", {}).get("stocks", [])),
        ("上游小金属", snap.get("metal", {}).get("stocks", [])),
    ]:
        for r in rows:
            code = r.get("code")
            if not code or code in seen:
                continue
            seen[code] = {
                "code": code,
                "name": r.get("name"),
                "layer": bucket_label,
                "tag": r.get("sector") or r.get("app") or r.get("metal") or "",
                "last": r.get("last"),
                "chg_pct": r.get("chg_pct"),
                "dd_hi52_pct": r.get("dd_hi52_pct"),
                "pe_ttm": r.get("pe_ttm"),
            }
    return list(seen.values())


def infer_intraday(meta: Dict[str, Any], existing_flag: Any = None) -> bool:
    if isinstance(meta.get("is_intraday"), bool):
        return meta["is_intraday"]
    qk = str(meta.get("quote_kind", ""))
    if "盘中" in qk or "尚未全日收盘" in qk:
        return True
    if "全日收盘" in qk or "收盘回填" in qk:
        return False
    if isinstance(existing_flag, bool):
        return existing_flag
    return False


def ranked(rows: List[Dict[str, Any]], key: str, reverse: bool, limit: int = 5) -> List[Dict[str, Any]]:
    valid = [r for r in rows if isinstance(r.get(key), (int, float))]
    valid.sort(key=lambda r: r[key], reverse=reverse)
    return valid[:limit]


def main() -> int:
    parser = argparse.ArgumentParser(description="扫描快照更新 index.json 并计算 C2C 每日异动 delta")
    parser.add_argument("--dry-run", action="store_true", help="仅打印结果，不写文件")
    args = parser.parse_args()

    existing_map: Dict[str, Dict[str, Any]] = {}
    if INDEX_PATH.exists():
        for item in load_json(INDEX_PATH).get("snapshots", []):
            existing_map[str(item["date"])] = item

    # 自动扫描目录中所有 YYYY-MM-DD.json 快照
    items: Dict[str, Dict[str, Any]] = {}
    for p in sorted(SNAPSHOT_DIR.glob("*.json")):
        m = DATE_FILE_RE.match(p.name)
        if not m:
            continue
        date_str = m.group(1)
        snap = load_json(p)
        meta = snap.get("_meta", {})
        rows = all_rows(snap)
        unique_codes = {r.get("code") for r in rows if r.get("code")}
        prev_entry = existing_map.get(date_str, {})
        items[date_str] = {
            "date": date_str,
            "file": p.name,
            "quote_ts_bjt": meta.get("quote_ts_bjt", prev_entry.get("quote_ts_bjt", "")),
            "is_intraday": infer_intraday(meta, prev_entry.get("is_intraday")),
            "total_codes": len(unique_codes),
            "total_rows": len(rows),
        }

    dates = sorted(items, reverse=True)
    if not dates:
        print("[FAIL] 快照目录中未找到任何 YYYY-MM-DD.json", file=sys.stderr)
        return 2

    target_date = dates[0]
    target = load_json(SNAPSHOT_DIR / items[target_date]["file"])
    has_base = len(dates) > 1
    base = load_json(SNAPSHOT_DIR / items[dates[1]]["file"]) if has_base else None

    target_unique = stock_rows_unique(target)
    indices_out = []
    if base:
        base_map = {r["code"]: r for r in all_rows(base) if r.get("code")}
        for item in target_unique:
            old = base_map.get(item["code"])
            if old and isinstance(old.get("last"), (int, float)) and isinstance(item.get("last"), (int, float)) and old["last"] != 0:
                item["chg_pct"] = round((item["last"] / old["last"] - 1.0) * 100.0, 2)
        for idx_row in target.get("indices", []):
            old = base_map.get(idx_row.get("code"))
            chg = idx_row.get("chg_pct")
            if old and isinstance(old.get("last"), (int, float)) and isinstance(idx_row.get("last"), (int, float)) and old["last"] != 0:
                chg = round((idx_row["last"] / old["last"] - 1.0) * 100.0, 2)
            indices_out.append({
                "code": idx_row.get("code"),
                "name": idx_row.get("name"),
                "last": idx_row.get("last"),
                "chg_pct": chg,
            })
    else:
        indices_out = [
            {"code": r.get("code"), "name": r.get("name"), "last": r.get("last"), "chg_pct": r.get("chg_pct")}
            for r in target.get("indices", [])
        ]

    delta = {
        "asof_date": target_date,
        "quote_ts_bjt": items[target_date]["quote_ts_bjt"],
        "compare_base": f"{dates[1]} 收盘" if base else "前一交易日收盘 (prev_close)",
        "is_intraday": items[target_date]["is_intraday"],
        "indices": indices_out,
        "top_gainers": ranked(target_unique, "chg_pct", True),
        "top_losers": ranked(target_unique, "chg_pct", False),
        "deepest_drawdown": ranked(target_unique, "dd_hi52_pct", False),
    }

    new_index = {
        "latest": target_date,
        "snapshots": [items[d] for d in dates],
    }

    print(f"索引共 {len(dates)} 期快照: {dates[0]} .. {dates[-1]}")
    print(f"delta: {target_date} vs {delta['compare_base']} · 领涨 {len(delta['top_gainers'])} / 领跌 {len(delta['top_losers'])}")
    if args.dry_run:
        print("dry-run：不写文件")
        return 0

    write_json(DELTA_PATH, delta)
    write_json(INDEX_PATH, new_index)
    print(f"已写出 {DELTA_PATH.name} 与 {INDEX_PATH.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
