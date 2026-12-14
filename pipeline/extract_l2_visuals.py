#!/usr/bin/env python3
"""从 archive_v1/C2C_v1_original.html 无损抽取 L2 赛道全部 43 张矢量 SVG 图谱与 7 组国产化进度条。"""
from __future__ import annotations

import html as html_lib
import json
import re
from pathlib import Path
from typing import Any, Dict, List

ROOT = Path(__file__).resolve().parent.parent
V1_HTML = ROOT.parent / "archive_v1" / "C2C_v1_original.html"
OUT = ROOT / "public" / "data" / "static" / "l2_visuals.json"


def clean_text(raw: str) -> str:
    txt = re.sub(r"<[^>]+>", "", raw)
    txt = html_lib.unescape(txt)
    return re.sub(r"\s+", " ", txt).strip()


def sanitize_svg(svg: str) -> str:
    # 清理原 HTML 中可能存在的重复 tabindex="0"
    svg = re.sub(r'(\btabindex="0"\s+role="button"\s+)tabindex="0"', r'\1', svg)
    svg = re.sub(r'(\btabindex="0"\s+)tabindex="0"', r'\1', svg)
    # 禁止任何脚本标签
    svg = re.sub(r"<script\b[^>]*>.*?</script>", "", svg, flags=re.S | re.I)
    return svg


def parse_layers(mod_html: str) -> List[Dict[str, Any]]:
    layers: List[Dict[str, Any]] = []
    if "rv_layers" not in mod_html:
        return layers
    for m in re.finditer(
        r'<div class="rv_layer[^"]*"[^>]*data-title="([^"]*)"[^>]*data-body="([^"]*)"[^>]*>(.*?)</div>\s*(?=<div class="rv_layer|</div>\s*</div>)',
        mod_html,
        re.S,
    ):
        title = html_lib.unescape(m.group(1))
        body = html_lib.unescape(m.group(2))
        inner = m.group(3)
        ln_m = re.search(r'<span class="rv_ln">(.*?)</span>', inner, re.S)
        ls_m = re.search(r'<span class="rv_ls">(.*?)</span>', inner, re.S)
        fill_m = re.search(r'<div class="rv_fill"[^>]*style="([^"]*)"[^>]*>(.*?)</div>', inner, re.S)
        who_m = re.search(r'<div class="rv_who">(.*?)</div>', inner, re.S)
        verdict_m = re.search(r'<div class="rv_lv">\s*<b[^>]*>(.*?)</b>', inner, re.S)
        bdg_m = re.search(r'<span class="rv_bdg[^"]*">(.*?)</span>', inner, re.S)

        style = fill_m.group(1) if fill_m else ""
        w_m = re.search(r"width\s*:\s*([0-9.]+)%", style)
        c_m = re.search(r"background\s*:\s*([^;\"]+)", style)
        pct_num = float(w_m.group(1)) if w_m else 0.0
        pct_label = clean_text(fill_m.group(2)) if fill_m else f"{pct_num:.0f}%"
        color = c_m.group(1).strip() if c_m else "#185FA5"

        layers.append({
            "name": clean_text(ln_m.group(1)) if ln_m else title,
            "stage": clean_text(ls_m.group(1)) if ls_m else "",
            "pct": pct_num,
            "pct_label": pct_label,
            "color": color,
            "who": clean_text(who_m.group(1)) if who_m else "",
            "verdict": clean_text(verdict_m.group(1)) if verdict_m else "",
            "grade": clean_text(bdg_m.group(1)) if bdg_m else "S",
            "title": title,
            "body": body,
        })
    return layers


def main() -> int:
    html_text = V1_HTML.read_text(encoding="utf-8")
    sec_m = re.search(r'<section[^>]*id="l2"[^>]*>(.*?)</section>', html_text, re.S)
    if not sec_m:
        raise RuntimeError("未找到 id=l2 区块")
    body = sec_m.group(1)
    tab_names = re.findall(r'<button class="tab[^"]*" data-group="brd2" data-key="(b\d+)">(.*?)</button>', body)
    key_to_sector = {k: clean_text(v) for k, v in tab_names}
    views = re.findall(
        r'<div class="view[^"]*" data-group="brd2" data-key="(b\d+)">(.*?)(?=<div class="view[^"]*" data-group="brd2"|$)',
        body,
        re.S,
    )

    by_sector: Dict[str, Dict[str, Any]] = {}
    svg_count = 0
    layer_mod_count = 0
    layer_item_count = 0

    for key, vhtml in views:
        sector = key_to_sector.get(key, key)
        mods = re.findall(r"<details[^>]*>.*?</details>", vhtml, re.S)
        sector_map: Dict[str, Any] = {}
        for idx, mhtml in enumerate(mods):
            svgs = [sanitize_svg(s) for s in re.findall(r"<svg\b[^>]*>.*?</svg>", mhtml, re.S)]
            layers = parse_layers(mhtml)
            if svgs or layers:
                sector_map[str(idx)] = {
                    "svgs": svgs,
                    "layers": layers,
                }
                svg_count += len(svgs)
                if layers:
                    layer_mod_count += 1
                    layer_item_count += len(layers)
        if sector_map:
            by_sector[sector] = sector_map

    payload = {
        "_meta": {
            "state": "S",
            "source": "archive_v1/C2C_v1_original.html（参考看板 2026-09-04 矢量 SVG 与进度条无损还原）",
            "svg_count": svg_count,
            "layer_modules": layer_mod_count,
            "layer_items": layer_item_count,
        },
        "by_sector": by_sector,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(f"extract_l2_visuals: wrote {OUT} ({OUT.stat().st_size / 1024:.1f} KB | svgs={svg_count}, layer_mods={layer_mod_count}, layer_items={layer_item_count})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
