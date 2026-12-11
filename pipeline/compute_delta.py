#!/usr/bin/env python3
"""C2C 传导台 2.0 · 计算最新一期异动 delta_latest.json 并维护快照索引。

对比口径：最新快照 vs 上一期快照；仅一期时用其自身的 prev_close 反推日内异动，
并在 compare_base 中如实标注，绝不伪造历史快照。

用法：
  python3 pipeline/compute_delta.py --dry-run
  python3 pipeline/compute_delta.py
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict, List

ROOT = Path(__file__).resolve().parent.parent
SNAPSHOT_DIR = ROOT / "public" / "data" / "snapshots"
INDEX_PATH = SNAPSHOT_DIR / "index.json"
DELTA_PATH = SNAPSHOT_DIR / "delta_latest.json"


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


def tag_of(row: Dict[str, Any]) -> str:
    for key in ("sector", "app", "metal", "maps_to", "group"):
        value = row.get(key)
        if value:
            return str(value)
    return "宽基 / 代理"


def layer_of(row: Dict[str, Any]) -> str:
    if row.get("metal"):
        return "上游小金属"
    if row.get("app"):
        return "L3 AI 应用"
    if row.get("sector"):
        return "L2 半导体"
    return "宽基 / 代理"


def mover(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "code": row.get("code"),
        "name": row.get("name"),
        "layer": layer_of(row),
        "tag": tag_of(row),
        "last": row.get("last"),
        "chg_pct": row.get("chg_pct"),
        "dd_hi52_pct": row.get("dd_hi52_pct"),
        "pe_ttm": row.get("pe_ttm"),
    }


def ranked(rows: List[Dict[str, Any]], key: str, reverse: bool, limit: int = 5) -> List[Dict[str, Any]]:
    valid = [r for r in rows if isinstance(r.get(key), (int, float))]
    valid.sort(key=lambda r: r[key], reverse=reverse)
    return [mover(r) for r in valid[:limit]]


def main() -> int:
    parser = argparse.ArgumentParser(description="计算 C2C 每日异动 delta 与快照索引")
    parser.add_argument("--dry-run", action="store_true", help="仅打印结果，不写文件")
    args = parser.parse_args()

    index = load_json(INDEX_PATH)
    # 倒序去重，防止日更重复追加
    items: Dict[str, Dict[str, Any]] = {}
    for item in index.get("snapshots", []):
        items[str(item["date"])] = item
    dates = sorted(items, reverse=True)
    if not dates:
        print("[FAIL] 快照索引为空", file=sys.stderr)
        return 2

    target_date = dates[0]
    target = load_json(SNAPSHOT_DIR / items[target_date]["file"])
    has_base = len(dates) > 1
    base = load_json(SNAPSHOT_DIR / items[dates[1]]["file"]) if has_base else None
    base_rows = all_rows(base) if base else []
    target_rows = all_rows(target)

    # 两期模式：用目标期相对基期的真实价格变化覆盖 chg_pct；单期模式沿用 prev_close
    if base:
        base_map = {r["code"]: r for r in base_rows}
        for row in target_rows:
            old = base_map.get(row.get("code"))
            if old and isinstance(old.get("last"), (int, float)) and isinstance(row.get("last"), (int, float)):
                if old["last"] != 0:
                    row["chg_pct"] = (row["last"] / old["last"] - 1.0) * 100.0

    delta = {
        "asof_date": target_date,
        "quote_ts_bjt": target["_meta"].get("quote_ts_bjt", ""),
        "compare_base": f"{dates[1]} 快照" if base else "前一交易日收盘 (prev_close)",
        "is_intraday": bool(items[target_date].get("is_intraday", False)),
        "indices": [
            {
                "code": r.get("code"),
                "name": r.get("name"),
                "last": r.get("last"),
                "chg_pct": r.get("chg_pct"),
            }
            for r in target.get("indices", [])
        ],
        "top_gainers": ranked(target_rows, "chg_pct", True),
        "top_losers": ranked(target_rows, "chg_pct", False),
        "deepest_drawdown": ranked(target_rows, "dd_hi52_pct", False),
    }

    new_index = {
        "latest": target_date,
        "snapshots": [items[d] for d in dates],
    }

    print(f"delta: {target_date} · {delta['compare_base']} · {len(delta['indices'])} 个指数")
    print(f"领涨 {len(delta['top_gainers'])} / 领跌 {len(delta['top_losers'])} / 深回撤 {len(delta['deepest_drawdown'])}")
    if args.dry_run:
        print("dry-run：不写文件")
        return 0

    write_json(DELTA_PATH, delta)
    write_json(INDEX_PATH, new_index)
    print(f"已写出 {DELTA_PATH} 与 {INDEX_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
