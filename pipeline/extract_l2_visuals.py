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


def _path_points(d: str) -> List[Tuple[float, float]]:
    """Return all drawable/control points from the SVG path commands used here."""
    tokens = re.findall(r"[A-Za-z]|[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", d)
    points: List[Tuple[float, float]] = []
    command, index = "", 0
    arity = {"M": 2, "L": 2, "T": 2, "C": 6, "S": 4, "Q": 4, "H": 1, "V": 1, "Z": 0}
    while index < len(tokens):
        if re.fullmatch(r"[A-Za-z]", tokens[index]):
            command = tokens[index].upper()
            index += 1
            if command == "Z":
                continue
        if command not in arity or arity[command] == 0:
            continue
        n = arity[command]
        if index + n > len(tokens) or any(re.fullmatch(r"[A-Za-z]", t) for t in tokens[index:index + n]):
            command = ""
            continue
        nums = [float(t) for t in tokens[index:index + n]]
        index += n
        if command == "H":
            points.append((nums[0], 0.0))
        elif command == "V":
            points.append((0.0, nums[0]))
        else:
            points.extend((nums[j], nums[j + 1]) for j in range(0, n, 2))
        if command == "M":
            command = "L"
    return points


def _shape_points(el: ET.Element) -> List[Tuple[float, float]]:
    tag = _tag(el.tag)
    if tag == "path":
        return _path_points(el.get("d", ""))
    if tag in {"polygon", "polyline"}:
        nums = [_num(v) for v in re.findall(r"[-+]?\d*\.?\d+", el.get("points", ""))]
        return list(zip(nums[::2], nums[1::2]))
    if tag == "circle":
        cx, cy, radius = _num(el.get("cx")), _num(el.get("cy")), _num(el.get("r"))
        return [(cx - radius, cy - radius), (cx + radius, cy + radius)]
    return []


def _plot_info(root: ET.Element) -> Optional[Tuple[ET.Element, float, float, float, float, List[Tuple[ET.Element, float]]]]:
    """Find a large plotting rect and its left-side numeric Y ticks."""
    for rect in root.iter():
        if _tag(rect.tag) != "rect" or _num(rect.get("width")) <= 400:
            continue
        # Bubble/quadrant charts also have a large rect and numeric ticks, but
        # their circles are already bounded by the plot. Y-axis rescaling is
        # specifically for curve/path plots.
        if not any(_tag(el.tag) in {"path", "polygon", "polyline"} for el in root.iter()):
            continue
        rx, ry = _num(rect.get("x")), _num(rect.get("y"))
        rw, rh = _num(rect.get("width")), _num(rect.get("height"))
        ticks: List[Tuple[ET.Element, float]] = []
        for text in root.iter():
            if _tag(text.tag) != "text" or _num(text.get("x"), 9999) > rx - 1:
                continue
            value = "".join(text.itertext()).strip().replace("%", "")
            if re.fullmatch(r"[-+]?\d+(?:\.\d+)?", value):
                ticks.append((text, float(value)))
        ticks = [(text, value) for text, value in ticks if ry - 2 <= _num(text.get("y")) <= ry + rh + 2]
        if len(ticks) >= 3 and len({round(_num(text.get("y")), 3) for text, _ in ticks}) >= 3:
            return rect, rx, ry, rw, rh, ticks
    return None


def _nice_ticks(data_max: float, percent: bool) -> Tuple[float, float, int]:
    """Pick a clean step and 4–7 intervals, never fractional display ticks."""
    if percent:
        candidates = (10.0, 15.0, 20.0, 25.0)
        for step in candidates:
            intervals = math.ceil((data_max + 4.0) / step)
            if 4 <= intervals <= 7 and intervals * step <= 100.0:
                return intervals * step, step, intervals
        return 100.0, 20.0, 5
    candidates = (10.0, 20.0, 25.0, 30.0, 40.0, 50.0, 100.0, 200.0, 250.0, 300.0, 500.0)
    for step in candidates:
        intervals = math.ceil((data_max * 1.08) / step)
        # Skip 25×7=175-style ranges: they are mathematically tidy but not
        # clean integer chart scales for this dashboard.
        if 4 <= intervals <= 7 and (step * intervals) % 10 == 0:
            return step * intervals, step, intervals
    return 100.0, 20.0, 5


def _remap_y(el: ET.Element, mapper: Any) -> None:
    tag = _tag(el.tag)
    if tag == "path":
        d = el.get("d", "")
        tokens = re.findall(r"[A-Za-z]|[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", d)
        command, index, out = "", 0, []
        arity = {"M": 2, "L": 2, "T": 2, "C": 6, "S": 4, "Q": 4, "H": 1, "V": 1, "Z": 0}
        while index < len(tokens):
            if re.fullmatch(r"[A-Za-z]", tokens[index]):
                command = tokens[index].upper()
                out.append(tokens[index])
                index += 1
                continue
            if command not in arity or arity[command] == 0:
                out.append(tokens[index])
                index += 1
                continue
            n = arity[command]
            if index + n > len(tokens) or any(re.fullmatch(r"[A-Za-z]", t) for t in tokens[index:index + n]):
                out.append(tokens[index])
                index += 1
                continue
            vals = [float(t) for t in tokens[index:index + n]]
            if command == "V":
                vals[0] = mapper(vals[0])
            elif command != "H":
                for j in range(1, n, 2):
                    vals[j] = mapper(vals[j])
            out.extend(f"{v:.1f}" for v in vals)
            index += n
        el.set("d", " ".join(out))
    elif tag in {"polygon", "polyline"}:
        nums = [_num(v) for v in re.findall(r"[-+]?\d*\.?\d+", el.get("points", ""))]
        el.set("points", " ".join(f"{nums[i]:.1f},{mapper(nums[i + 1]):.1f}" for i in range(0, len(nums) - 1, 2)))
    elif tag == "circle":
        el.set("cy", f"{mapper(_num(el.get('cy'))):.1f}")


def _auto_rescale_y(root: ET.Element) -> None:
    info = _plot_info(root)
    if info is None:
        return
    rect, rx, ry, rw, rh, ticks = info
    shapes = [el for el in root.iter() if _tag(el.tag) in {"path", "polygon", "polyline", "circle"}]
    points = [point for shape in shapes for point in _shape_points(shape)]
    if not points:
        return
    data_min_y, data_max_y = min(y for _, y in points), max(y for _, y in points)
    ry0, ry1 = ry, ry + rh
    if data_min_y >= ry0 - 1.0 and data_max_y <= ry1 + 1.0:
        return
    ticks.sort(key=lambda item: _num(item[0].get("y")))
    old_top, old_bottom = ticks[0][1], ticks[-1][1]
    old_span = old_top - old_bottom
    if abs(old_span) < 1e-9:
        return
    value_at_y = lambda y: old_bottom + (ry1 - y) / (ry1 - ry0) * old_span
    data_values = [value_at_y(y) for _, y in points]
    percent = any("%" in "".join(text.itertext()) for text, _ in ticks)
    new_min, new_max, step, intervals = 0.0, *_nice_ticks(max(data_values), percent)
    mapper = lambda y: ry1 - (value_at_y(y) - new_min) / (new_max - new_min) * (ry1 - ry0)
    old_circles = [(_num(shape.get("cx")), _num(shape.get("cy")), _num(shape.get("r"))) for shape in shapes if _tag(shape.tag) == "circle"]
    old_tick_elements = {text for text, _ in ticks}
    for shape in shapes:
        _remap_y(shape, mapper)

    # Keep labels that describe a plotted endpoint/startpoint attached to the
    # remapped data, while leaving X-axis years and chart annotations alone.
    for text in root.iter():
        value = "".join(text.itertext()).strip()
        if (_tag(text.tag) != "text" or text in old_tick_elements or "rotate" in (text.get("transform") or "")
                or _num(text.get("x")) < rx - 2 or _num(text.get("y")) > ry1 + 2
                or not ("%" in value or value.startswith(("起点", "自给率", "目标")))):
            continue
        old_x, old_y = _num(text.get("x")), _num(text.get("y"))
        matched = next((circle for circle in old_circles if abs(old_x - circle[0]) <= 20 and old_x >= circle[0] and abs(old_y - circle[1]) <= 16), None) if value.startswith("起点") else None
        if matched is not None:
            new_y = mapper(matched[1]) - 8.0
        else:
            new_y = mapper(old_y)
        _set_xy(text, old_x, min(max(new_y, ry0 + 12.0), ry1 - 6.0))

    parents = _parent_map(root)
    for text in old_tick_elements:
        parent = parents.get(text)
        if parent is not None:
            parent.remove(text)
    for line in list(root.iter()):
        if _tag(line.tag) != "line":
            continue
        y_a, y_b = _num(line.get("y1")), _num(line.get("y2"))
        if abs(y_a - y_b) < 0.01 and ry0 - 1 <= y_a <= ry1 + 1 and _num(line.get("x2")) - _num(line.get("x1")) > rw * 0.8:
            parent = parents.get(line)
            if parent is not None:
                parent.remove(line)
    parent = parents.get(rect)
    if parent is None:
        return
    rect_index = list(parent).index(rect)
    values = [step * i for i in range(intervals + 1)]
    for offset, value in enumerate(values, 1):
        y = ry1 - value / new_max * (ry1 - ry0)
        grid = ET.Element("line", {"x1": f"{rx:.1f}", "y1": f"{y:.1f}", "x2": f"{rx + rw:.1f}", "y2": f"{y:.1f}", "stroke": "#EEF1F4", "stroke-width": "0.6"})
        tick = ET.Element("text", {"x": f"{rx - 8:.1f}", "y": f"{y + 4:.1f}", "font-size": "11", "fill": "#9AA3AB", "text-anchor": "end"})
        tick.text = f"{value:.0f}%" if percent else f"{value:.0f}"
        parent.insert(rect_index + offset, grid)
        parent.insert(rect_index + offset + 1, tick)

    for text in root.iter():
        if _tag(text.tag) != "text":
            continue
        if "rotate" not in (text.get("transform") or "") and _num(text.get("y")) > _viewbox(root)[3]:
            value = "".join(text.itertext()).strip()
            text.set("y", "415.0" if value.startswith("2028 中枢") else f"{_viewbox(root)[3] - 10:.1f}")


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
            if root.get("viewBox") == "0 0 960 476":
                _set_xy(label, 930.0, 376.0)
            else:
                _set_xy(label, width - 14, height - 8)
            label.set("text-anchor", "end")


def _normalize_fork_legend(root: ET.Element) -> None:
    """Give all six fork charts a dedicated, stable bottom legend band."""
    if root.get("viewBox") != "0 0 960 440":
        return
    texts = [text for text in root.iter() if _tag(text.tag) == "text"]
    if not any("".join(text.itertext()).strip().startswith("路径 A") for text in texts):
        return
    if not any("".join(text.itertext()).strip().startswith("2028 中枢") for text in texts):
        return
    root.set("viewBox", "0 0 960 476")
    if root.get("height") is not None:
        root.set("height", "476")
    for text in texts:
        value = "".join(text.itertext()).strip()
        if value == "时间 →":
            _set_xy(text, 930.0, 376.0)
            text.set("text-anchor", "end")
        elif re.match(r"路径 [ABC](?:\s|·)", value):
            _set_xy(text, _num(text.get("x")), 406.0)
        elif value.startswith("2028 中枢"):
            _set_xy(text, _num(text.get("x")), 428.0)
        elif value.startswith("带宽＝概率"):
            _set_xy(text, _num(text.get("x")), 456.0)
    for rect in root.iter():
        if _tag(rect.tag) == "rect" and _num(rect.get("width")) <= 14 and _num(rect.get("height")) <= 14 and _num(rect.get("y")) >= 385:
            rect.set("y", "396.0")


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
    _auto_rescale_y(root)
    _normalize_fork_legend(root)
    vb = _viewbox(root)
    # Keep all non-rotated text coordinates inside the declared canvas before
    # collision placement; rotated Y-axis titles are intentionally exempt.
    _, _, width, height = vb
    for text in root.iter():
        if _tag(text.tag) == "text" and "rotate" not in (text.get("transform") or ""):
            _set_xy(text, min(max(_num(text.get("x")), 0), width), min(max(_num(text.get("y")), 0), height))
    _place_rv_clicks(root, vb)
    _place_special_annotations(root, vb)
    _generic_place(root, vb)
    _add_text_strokes(root)
    ET.register_namespace("", SVG_NS)
    return ET.tostring(root, encoding="unicode", short_empty_elements=True)


def _svg_shapes_in_plot(root: ET.Element, rect: ET.Element) -> List[ET.Element]:
    rx, ry = _num(rect.get("x")), _num(rect.get("y"))
    rw, rh = _num(rect.get("width")), _num(rect.get("height"))
    shapes = []
    for el in root.iter():
        if _tag(el.tag) in {"path", "polygon", "polyline", "circle"}:
            points = _shape_points(el)
            if points and any(rx - 4 <= x <= rx + rw + 4 for x, _ in points):
                shapes.append(el)
    return shapes


def count_svg_oob(svg_str: str) -> List[str]:
    root = ET.fromstring(svg_str)
    vx, vy, vw, vh = _viewbox(root)
    errors: List[str] = []
    for el in root.iter():
        if _tag(el.tag) in {"circle", "path", "polygon", "polyline"}:
            for x, y in _shape_points(el):
                if not (vx - 1 <= x <= vx + vw + 1 and vy - 1 <= y <= vy + vh + 1):
                    errors.append(f"{_tag(el.tag)} point ({x:.1f},{y:.1f}) outside viewBox")
        elif _tag(el.tag) == "text" and "rotate" not in (el.get("transform") or ""):
            x, y = _num(el.get("x")), _num(el.get("y"))
            if not (vx <= x <= vx + vw and vy <= y <= vy + vh):
                errors.append(f"text {''.join(el.itertext()).strip()!r} anchor ({x:.1f},{y:.1f}) outside viewBox")
    for rect in root.iter():
        if _tag(rect.tag) != "rect" or _num(rect.get("width")) <= 400:
            continue
        info = _plot_info(root)
        if info is None or info[0] is not rect:
            continue
        _, rx, ry, rw, rh, _ = info
        for shape in _svg_shapes_in_plot(root, rect):
            for _, y in _shape_points(shape):
                if not (ry - 4 <= y <= ry + rh + 4):
                    errors.append(f"{_tag(shape.tag)} y {y:.1f} outside plot [{ry - 4:.1f},{ry + rh + 4:.1f}]")
    return errors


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
    if sum(title_counts) != 213:
        raise RuntimeError(f"expected 213 data-title nodes in source, got {sum(title_counts)}")
    failures: List[Tuple[int, List[Tuple[str, str]]]] = []
    for index, (svg, expected_titles) in enumerate(zip(svgs, title_counts), 1):
        ET.fromstring(svg)
        if svg.count("data-title=") != expected_titles:
            raise RuntimeError(f"SVG {index}: data-title count changed")
        found = count_svg_collisions(svg)
        oob = count_svg_oob(svg)
        if found:
            failures.append((index, found))
        if oob:
            print(f"SVG {index} out-of-bounds: {oob[:12]}", file=sys.stderr)
            raise RuntimeError("SVG out-of-bounds gate failed")
    total = sum(len(pairs) for _, pairs in failures)
    if total:
        print(f"remaining collisions: {total}", file=sys.stderr)
        for index, pairs in failures:
            print(f"SVG {index}: {pairs[:12]}", file=sys.stderr)
        raise RuntimeError("SVG collision gate failed")
    return len(svgs)


def self_test() -> int:
    collision_svg = '<svg viewBox="0 0 240 120"><g class="rv_clk" data-title="A"><circle cx="100" cy="60" r="4"/><text x="100" y="60" font-size="14">重叠标签A</text></g><g class="rv_clk" data-title="B"><circle cx="106" cy="60" r="4"/><text x="106" y="60" font-size="14">重叠标签B</text></g></svg>'
    curve_svg = '<svg viewBox="0 0 960 380"><rect x="70" y="50" width="830" height="270" fill="#FCFCFD"/><line x1="70" y1="50" x2="900" y2="50"/><line x1="70" y1="320" x2="900" y2="320"/><text x="62" y="320">0%</text><text x="62" y="185">20%</text><text x="62" y="50">40%</text><path d="M70 320 L400 -40 L800 50" fill="none"/><circle cx="60" cy="250" r="5"/><text x="68" y="236" fill="#6B7480">起点 2026·58</text><circle cx="800" cy="50" r="4"/><text x="800" y="30">目标 42%</text></svg>'
    fork_svg = '<svg viewBox="0 0 960 440"><text x="495" y="394">时间 →</text><text x="78" y="400">路径 A · 软着陆</text><text x="388" y="400">路径 B · 延续</text><text x="698" y="400">路径 C · 反转</text><text x="78" y="40015">2028 中枢 950</text><text x="388" y="415">2028 中枢 850</text><text x="698" y="415">2028 中枢 650</text><text x="60" y="430">带宽＝概率说明</text></svg>'
    output = layout_svg(collision_svg)
    curve_output = layout_svg(curve_svg)
    fork_output = layout_svg(fork_svg)
    fork_root = ET.fromstring(fork_output)
    fork_texts = {"".join(t.itertext()).strip(): t for t in fork_root.iter("text")}
    clean_ticks = _nice_ticks(60.0, True) == (70.0, 10.0, 7) and _nice_ticks(154.0, False) == (180.0, 30.0, 6)
    curve_root = ET.fromstring(curve_output)
    anchor_y = next(t for t in curve_root.iter("text") if "目标" in "".join(t.itertext())).get("y")
    start_y = next(t for t in curve_root.iter("text") if "起点" in "".join(t.itertext())).get("y")
    if (count_svg_collisions(output) or 'stroke-dasharray="2,2"' not in output or count_svg_oob(curve_output)
            or not clean_ticks or float(anchor_y) <= 62.0 or float(start_y) <= 236.0 or fork_root.get("viewBox") != "0 0 960 476"
            or fork_texts["路径 A · 软着陆"].get("y") != "406.0" or fork_texts["2028 中枢 950"].get("y") != "428.0"
            or fork_texts["带宽＝概率说明"].get("y") != "456.0"):
        raise RuntimeError("self-test failed: collision, leader line, or Y-axis remap remains")
    print("self-test: passed (integer ticks, anchor remap, fork legend, 0 collisions)")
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
    print(f"{count} SVGs verified: 0 collisions, 0 out-of-bounds")
    print(f"extract_l2_visuals: wrote {OUT} ({OUT.stat().st_size / 1024:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
