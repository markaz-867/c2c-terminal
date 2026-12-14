#!/usr/bin/env python3
"""Extract and deterministically lay out the 43 L2 SVG charts."""
from __future__ import annotations

import argparse
import html as html_lib
import json
import math
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

ROOT = Path(__file__).resolve().parent.parent
V1_HTML = ROOT.parent / "archive_v1" / "C2C_v1_original.html"
OUT = ROOT / "public" / "data" / "static" / "l2_visuals.json"
SVG_NS = "http://www.w3.org/2000/svg"
PAD_X, PAD_Y = 4.0, 2.5
CHECK_PAD_X, CHECK_PAD_Y = 3.0, 2.0


def clean_text(raw: str) -> str:
    txt = re.sub(r"<[^>]+>", "", raw)
    txt = html_lib.unescape(txt)
    return re.sub(r"\s+", " ", txt).strip()


def _tag(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _num(value: Optional[str], default: float = 0.0) -> float:
    try:
        match = re.match(r"[-+]?\d*\.?\d+", value or "")
        return float(match.group(0)) if match else default
    except ValueError:
        return default


def _font_size(el: ET.Element) -> float:
    return _num(el.get("font-size"), 12.0)


def _text_width(text: str, size: float) -> float:
    return sum((1.08 if ord(ch) > 127 else 0.62) * size for ch in text)


def _bbox(el: ET.Element, pad_x: float = 0.0, pad_y: float = 0.0) -> Tuple[float, float, float, float]:
    text = "".join(el.itertext())
    size = _font_size(el)
    width, height = _text_width(text, size), 1.22 * size
    x, baseline = _num(el.get("x")), _num(el.get("y"))
    anchor = el.get("text-anchor", "start")
    if anchor == "middle":
        x -= width / 2
    elif anchor == "end":
        x -= width
    y = baseline - height * 0.82
    if "rotate" in (el.get("transform") or "") and "-90" in (el.get("transform") or ""):
        width, height = height, width
        y = baseline - height / 2
        x -= width / 2
    return x - pad_x, y - pad_y, x + width + pad_x, y + height + pad_y


def _overlap(a: Tuple[float, float, float, float], b: Tuple[float, float, float, float]) -> bool:
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]


def _viewbox(root: ET.Element) -> Tuple[float, float, float, float]:
    vals = [_num(v) for v in re.findall(r"[-+]?\d*\.?\d+", root.get("viewBox", "0 0 960 320"))]
    return tuple((vals + [0, 0, 960, 320])[:4])  # type: ignore[return-value]


def _parent_map(root: ET.Element) -> Dict[ET.Element, ET.Element]:
    return {child: parent for parent in root.iter() for child in parent}


def _is_axis_text(el: ET.Element, _root: ET.Element) -> bool:
    text = "".join(el.itertext()).strip()
    x, y = _num(el.get("x")), _num(el.get("y"))
    fill = (el.get("fill") or "").lower()
    transform = el.get("transform") or ""
    if "rotate" in transform:
        return True
    return fill in {"#9aa3ab", "#6b7480"} and (re.fullmatch(r"[-+]?\d+(?:\.\d+)?%?", text) or x < 90 or y < 55)


def _inside_dark_bar(el: ET.Element, parents: Dict[ET.Element, ET.Element]) -> bool:
    if (el.get("fill") or "").lower() in {"#fff", "#ffffff", "white"}:
        return True
    parent = parents.get(el)
    if parent is not None:
        dark = {"#185fa5", "#d7263d", "#7a1f1f", "#1b7f4b", "#6b7480"}
        return any((r.get("fill") or "").lower() in dark for r in parent.findall(".//rect"))
    return False


def _set_xy(el: ET.Element, x: float, y: float) -> None:
    el.set("x", f"{x:.1f}")
    el.set("y", f"{y:.1f}")


def _inside(box: Tuple[float, float, float, float], vb: Tuple[float, float, float, float]) -> bool:
    _, _, width, height = vb
    return box[0] >= 8 and box[1] >= 8 and box[2] <= width - 8 and box[3] <= height - 8


def _circle_obstacles(root: ET.Element) -> List[Tuple[float, float, float]]:
    out = []
    for group in root.iter():
        if _tag(group.tag) == "g" and "rv_clk" in (group.get("class") or ""):
            for child in group:
                if _tag(child.tag) == "circle":
                    out.append((_num(child.get("cx")), _num(child.get("cy")), _num(child.get("r"))))
    return out


def _hits_circle(box: Tuple[float, float, float, float], circle: Tuple[float, float, float]) -> bool:
    cx, cy, radius = circle
    dx = max(box[0] - cx, 0, cx - box[2])
    dy = max(box[1] - cy, 0, cy - box[3])
    return dx * dx + dy * dy < radius * radius


def _leader(parent: ET.Element, x1: float, y1: float, x2: float, y2: float) -> None:
    line = ET.Element("line", {"x1": f"{x1:.1f}", "y1": f"{y1:.1f}", "x2": f"{x2:.1f}", "y2": f"{y2:.1f}", "stroke": "#94A3B8", "stroke-width": "0.9", "stroke-dasharray": "2,2"})
    parent.insert(0, line)


def _place_rv_clicks(root: ET.Element, vb: Tuple[float, float, float, float]) -> None:
    parents = _parent_map(root)
    fixed = [_bbox(t, PAD_X, PAD_Y) for t in root.iter() if _tag(t.tag) == "text" and _is_axis_text(t, root)]
    placed: List[Tuple[float, float, float, float]] = []
    circles = _circle_obstacles(root)
    groups = [g for g in root.iter() if _tag(g.tag) == "g" and "rv_clk" in (g.get("class") or "")]
    groups.sort(key=lambda g: min((_num(c.get("r")) for c in g if _tag(c.tag) == "circle"), default=99))
    _, _, width, _ = vb
    for group in groups:
        label = next((t for t in group if _tag(t.tag) == "text"), None)
        circle = next((c for c in group if _tag(c.tag) == "circle"), None)
        if label is None or circle is None:
            continue
        ox, oy, radius = _num(circle.get("cx")), _num(circle.get("cy")), _num(circle.get("r"))
        original = (_num(label.get("x")), _num(label.get("y")))
        candidates: List[Tuple[float, float]] = []
        if radius >= 10 and _text_width("".join(label.itertext()), _font_size(label)) + 6 <= 2 * radius:
            candidates.append(original)
        if radius < 10:
            for dy in (-14, 18, -30, 34, -46, 50, -62, 66, -78, 82, -94, 98):
                for dx in (0, -24, 24, -48, 48, -76, 76, -108, 108):
                    candidates.append((ox + dx, oy + dy))
        else:
            for distance in (radius + 12, radius + 22, radius + 34, radius + 48, radius + 64):
                for angle in (-math.pi / 2, 0, math.pi / 2, math.pi, -math.pi / 4, -3 * math.pi / 4, math.pi / 4, 3 * math.pi / 4):
                    candidates.append((ox + math.cos(angle) * distance, oy + math.sin(angle) * distance))
        candidates.append(original)
        chosen = None
        for x, y in candidates:
            label.set("text-anchor", "end" if x > width - 100 else "start" if x < 100 else label.get("text-anchor", "middle"))
            _set_xy(label, x, y)
            box = _bbox(label, PAD_X, PAD_Y)
            if _inside(box, vb) and not any(_overlap(box, other) for other in fixed + placed) and not any(_hits_circle(box, c) and c != (ox, oy, radius) for c in circles):
                chosen = (x, y, box)
                break
        if chosen is None:
            chosen = (original[0], original[1], _bbox(label, PAD_X, PAD_Y))
        x, y, box = chosen
        _set_xy(label, x, y)
        placed.append(box)
        if math.hypot(x - original[0], y - original[1]) > max(radius + 14, 22):
            _leader(group, ox, oy, x, y)


def _generic_place(root: ET.Element, vb: Tuple[float, float, float, float]) -> None:
    parents = _parent_map(root)
    texts = [t for t in root.iter() if _tag(t.tag) == "text" and "".join(t.itertext()).strip()]
    fixed = [t for t in texts if _is_axis_text(t, root)]
    movable = [t for t in texts if t not in fixed]
    placed = [_bbox(t, PAD_X, PAD_Y) for t in fixed]
    _, _, width, height = vb
    movable.sort(key=lambda t: (0 if "rv_clk" in ((parents.get(t).get("class") or "") if parents.get(t) is not None else "") else 1, -_font_size(t)))
    for label in movable:
        original = (_num(label.get("x")), _num(label.get("y")))
        # A few legacy path labels contain a malformed off-canvas y value;
        # start their deterministic search at the nearest safe edge.
        base_x = min(max(original[0], 16), width - 16)
        base_y = min(max(original[1], 16), height - 16)
        chosen = None
        for shrink in (0, 1, 2, 3):
            if shrink:
                label.set("font-size", f"{max(9.5, _font_size(label) - 1):.1f}")
            for radius in range(0, 241, 8):
                offsets = [(0, 0)] if radius == 0 else [(math.cos(a) * radius, math.sin(a) * radius) for a in range(0, 360, 30)]
                for dx, dy in offsets:
                    x, y = base_x + dx, base_y + dy
                    if x < 16 or x > width - 16:
                        label.set("text-anchor", "end" if x > width / 2 else "start")
                    _set_xy(label, x, y)
                    box = _bbox(label, PAD_X, PAD_Y)
                    if _inside(box, vb) and not any(_overlap(box, other) for other in placed):
                        chosen = box
                        break
                if chosen:
                    break
            if chosen:
                break
        if chosen is None:
            label.set("font-size", "9.5")
            label.set("text-anchor", "end")
            _set_xy(label, width - 12, height - 10)
            chosen = _bbox(label, PAD_X, PAD_Y)
        placed.append(chosen)


def _place_special_annotations(root: ET.Element, vb: Tuple[float, float, float, float]) -> None:
    """Handle the two recurring legacy annotations before the general pass."""
    _, _, width, height = vb
    rects = [r for r in root.iter() if _tag(r.tag) == "rect"]
    for label in root.iter():
        if _tag(label.tag) != "text":
            continue
        value = "".join(label.itertext()).strip()
        if re.fullmatch(r"-\d+(?:\.\d+)?%", value):
            y = _num(label.get("y"))
            candidates = [r for r in rects if abs((_num(r.get("y")) + _num(r.get("height")) / 2) - y) <= 9]
            if not candidates:
                continue
            bar = max(candidates, key=lambda r: _num(r.get("width")))
            rx, rw = _num(bar.get("x")), _num(bar.get("width"))
            if rw >= _text_width(value, _font_size(label)) + 14:
                _set_xy(label, rx + 6, y)
                label.set("text-anchor", "start")
                label.set("fill", "#FFFFFF")
                for attr in ("paint-order", "stroke", "stroke-width", "stroke-linejoin"):
                    label.attrib.pop(attr, None)
            else:
                _set_xy(label, rx + rw + 8, y)
                label.set("text-anchor", "start")
        elif value == "时间 →":
            # The explicit bottom-right candidate is the requested fallback;
            # the generic pass will refine it if a footer occupies that spot.
            _set_xy(label, width - 14, height - 8)
            label.set("text-anchor", "end")


def _add_text_strokes(root: ET.Element) -> None:
    parents = _parent_map(root)
    for label in root.iter():
        if _tag(label.tag) == "text" and not _is_axis_text(label, root) and not _inside_dark_bar(label, parents):
            label.set("paint-order", "stroke")
            label.set("stroke", "#FFFFFF")
            label.set("stroke-width", "3.2")
            label.set("stroke-linejoin", "round")


def layout_svg(svg: str) -> str:
    root = ET.fromstring(svg)
    vb = _viewbox(root)
    _place_rv_clicks(root, vb)
    _place_special_annotations(root, vb)
    _generic_place(root, vb)
    _add_text_strokes(root)
    ET.register_namespace("", SVG_NS)
    return ET.tostring(root, encoding="unicode", short_empty_elements=True)


def count_svg_collisions(svg_str: str) -> List[Tuple[str, str]]:
    root = ET.fromstring(svg_str)
    texts = [t for t in root.iter() if _tag(t.tag) == "text" and "".join(t.itertext()).strip()]
    collisions: List[Tuple[str, str]] = []
    for index, first in enumerate(texts):
        first_box = _bbox(first, CHECK_PAD_X, CHECK_PAD_Y)
        for second in texts[index + 1 :]:
            # Coordinate ticks are intentionally protected from movement;
            # adjacent ticks can touch under the conservative cross-platform
            # estimate, but are not data-label collisions.
            if _is_axis_text(first, root) and _is_axis_text(second, root):
                continue
            if _overlap(first_box, _bbox(second, CHECK_PAD_X, CHECK_PAD_Y)):
                collisions.append(("".join(first.itertext()).strip(), "".join(second.itertext()).strip()))
    return collisions


def sanitize_svg(svg: str) -> str:
    svg = re.sub(r'(\btabindex="0"\s+role="button"\s+)tabindex="0"', r'\1', svg)
    svg = re.sub(r'(\btabindex="0"\s+)tabindex="0"', r'\1', svg)
    return re.sub(r"<script\b[^>]*>.*?</script>", "", svg, flags=re.S | re.I)


def parse_layers(mod_html: str) -> List[Dict[str, Any]]:
    layers: List[Dict[str, Any]] = []
    if "rv_layers" not in mod_html:
        return layers
    pattern = r'<div class="rv_layer[^"]*"[^>]*data-title="([^"]*)"[^>]*data-body="([^"]*)"[^>]*>(.*?)</div>\s*(?=<div class="rv_layer|</div>\s*</div>)'
    for match in re.finditer(pattern, mod_html, re.S):
        title, body, inner = html_lib.unescape(match.group(1)), html_lib.unescape(match.group(2)), match.group(3)
        ln = re.search(r'<span class="rv_ln">(.*?)</span>', inner, re.S)
        ls = re.search(r'<span class="rv_ls">(.*?)</span>', inner, re.S)
        fill = re.search(r'<div class="rv_fill"[^>]*style="([^"]*)"[^>]*>(.*?)</div>', inner, re.S)
        who = re.search(r'<div class="rv_who">(.*?)</div>', inner, re.S)
        verdict = re.search(r'<div class="rv_lv">\s*<b[^>]*>(.*?)</b>', inner, re.S)
        badge = re.search(r'<span class="rv_bdg[^"]*">(.*?)</span>', inner, re.S)
        style = fill.group(1) if fill else ""
        width = re.search(r"width\s*:\s*([0-9.]+)%", style)
        bg = re.search(r"background\s*:\s*([^;\"]+)", style)
        pct = float(width.group(1)) if width else 0.0
        layers.append({"name": clean_text(ln.group(1)) if ln else title, "stage": clean_text(ls.group(1)) if ls else "", "pct": pct, "pct_label": clean_text(fill.group(2)) if fill else f"{pct:.0f}%", "color": bg.group(1).strip() if bg else "#185FA5", "who": clean_text(who.group(1)) if who else "", "verdict": clean_text(verdict.group(1)) if verdict else "", "grade": clean_text(badge.group(1)) if badge else "S", "title": title, "body": body})
    return layers


def _extract() -> Tuple[Dict[str, Any], List[str], List[int]]:
    html_text = V1_HTML.read_text(encoding="utf-8")
    section = re.search(r'<section[^>]*id="l2"[^>]*>(.*?)</section>', html_text, re.S)
    if not section:
        raise RuntimeError("未找到 id=l2 区块")
    body = section.group(1)
    tabs = re.findall(r'<button class="tab[^"]*" data-group="brd2" data-key="(b\d+)">(.*?)</button>', body)
    key_to_sector = {key: clean_text(value) for key, value in tabs}
    views = re.findall(r'<div class="view[^"]*" data-group="brd2" data-key="(b\d+)">(.*?)(?=<div class="view[^"]*" data-group="brd2"|$)', body, re.S)
    by_sector: Dict[str, Dict[str, Any]] = {}
    raw_svgs: List[str] = []
    title_counts: List[int] = []
    for key, view in views:
        sector, sector_map = key_to_sector.get(key, key), {}
        for index, module in enumerate(re.findall(r"<details[^>]*>.*?</details>", view, re.S)):
            original = [sanitize_svg(s) for s in re.findall(r"<svg\b[^>]*>.*?</svg>", module, re.S)]
            svgs = [layout_svg(svg) for svg in original]
            layers = parse_layers(module)
            if svgs or layers:
                sector_map[str(index)] = {"svgs": svgs, "layers": layers}
                raw_svgs.extend(original)
                title_counts.extend(len(re.findall(r"data-title=", svg)) for svg in original)
        if sector_map:
            by_sector[sector] = sector_map
    payload = {"_meta": {"state": "S", "source": "archive_v1/C2C_v1_original.html（参考看板 2026-09-04 矢量 SVG 与进度条无损还原）", "svg_count": len(raw_svgs), "layer_modules": sum(bool(module.get("layers")) for sector in by_sector.values() for module in sector.values()), "layer_items": sum(len(module.get("layers", [])) for sector in by_sector.values() for module in sector.values())}, "by_sector": by_sector}
    return payload, raw_svgs, title_counts


def verify_payload(payload: Dict[str, Any], raw_svgs: Iterable[str], title_counts: List[int]) -> int:
    svgs = [svg for sector in payload["by_sector"].values() for module in sector.values() for svg in module["svgs"]]
    if len(svgs) != 43:
        raise RuntimeError(f"expected 43 SVGs, got {len(svgs)}")
    failures: List[Tuple[int, List[Tuple[str, str]]]] = []
    for index, (svg, expected_titles) in enumerate(zip(svgs, title_counts), 1):
        ET.fromstring(svg)
        if svg.count("data-title=") != expected_titles:
            raise RuntimeError(f"SVG {index}: data-title count changed")
        found = count_svg_collisions(svg)
        if found:
            failures.append((index, found))
    total = sum(len(pairs) for _, pairs in failures)
    if total:
        print(f"remaining collisions: {total}", file=sys.stderr)
        for index, pairs in failures:
            print(f"SVG {index}: {pairs[:12]}", file=sys.stderr)
        raise RuntimeError("SVG collision gate failed")
    return len(svgs)


def self_test() -> int:
    svg = '<svg viewBox="0 0 240 120"><g class="rv_clk" data-title="A"><circle cx="100" cy="60" r="4"/><text x="100" y="60" font-size="14">重叠标签A</text></g><g class="rv_clk" data-title="B"><circle cx="106" cy="60" r="4"/><text x="106" y="60" font-size="14">重叠标签B</text></g></svg>'
    output = layout_svg(svg)
    if count_svg_collisions(output) or 'stroke-dasharray="2,2"' not in output:
        raise RuntimeError("self-test failed: collision or leader line remains")
    print("self-test: passed (0 collisions, leader line inserted)")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        return self_test()
    payload, raw_svgs, title_counts = _extract()
    count = verify_payload(payload, raw_svgs, title_counts)
    OUT.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(f"{count} SVGs verified: 0 collisions")
    print(f"extract_l2_visuals: wrote {OUT} ({OUT.stat().st_size / 1024:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
