#!/usr/bin/env python3
"""Render the C2C strategy blueprint as a standalone, printable HTML document."""

import argparse
from html import escape
from pathlib import Path
import re
import tempfile

DEFAULT_INPUT = (Path(__file__).resolve().parent.parent.parent /
                 "00_C2C传导台_机构级策略与项目蓝本白皮书.md")

LOGO = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" role="img" aria-label="C2C 瑞士极简字标">
  <defs>
    <linearGradient id="v2-base" x1="8" y1="8" x2="248" y2="248" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#0B1120"/><stop offset="1" stop-color="#172033"/></linearGradient>
    <linearGradient id="v2-gold" x1="108" y1="94" x2="148" y2="156" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#FCD34D"/><stop offset="1" stop-color="#F59E0B"/></linearGradient>
    <linearGradient id="v2-line" x1="60" y1="180" x2="196" y2="180" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#F59E0B"/><stop offset="1" stop-color="#38BDF8"/></linearGradient>
  </defs>
  <rect x="8" y="8" width="240" height="240" rx="56" fill="url(#v2-base)"/>
  <rect x="18" y="18" width="220" height="220" rx="46" fill="none" stroke="#F59E0B" stroke-opacity="0.22" stroke-width="1.5"/>
  <path d="M90 106 A26 26 0 1 0 90 146" fill="none" stroke="#F8FAFC" stroke-width="12.5" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M111 107 Q128 91 144 107 Q147 115 139 123 L110 153 H146" fill="none" stroke="url(#v2-gold)" stroke-width="12.5" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M208 106 A26 26 0 1 0 208 146" fill="none" stroke="#F8FAFC" stroke-width="12.5" stroke-linecap="round" stroke-linejoin="round"/>
  <line x1="56" y1="178" x2="200" y2="178" stroke="url(#v2-line)" stroke-width="3.5" stroke-linecap="round"/>
</svg>"""

CSS = """
  :root {
    --navy: #0B1120; --navy-2: #172033; --accent: #1D4ED8; --gold: #D97706;
    --ink: #0F172A; --ink-2: #334155; --muted: #64748B; --line: #E2E8F0;
    --bg: #F8FAFC; --card: #FFFFFF; --up: #DC2626; --dn: #059669;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 14px/1.7 -apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif; }
  .layout { display: flex; max-width: 1280px; margin: 0 auto; }
  aside { width: 250px; flex-shrink: 0; position: sticky; top: 0; height: 100vh; overflow-y: auto; padding: 24px 18px; border-right: 1px solid var(--line); background: #FFF; }
  aside .brand { display: flex; align-items: center; gap: 10px; margin-bottom: 18px; padding-bottom: 14px; border-bottom: 1px solid var(--line); }
  aside .brand svg { width: 34px; height: 34px; flex-shrink: 0; }
  aside .brand h2 { margin: 0; font-size: 14px; line-height: 1.25; }
  aside .brand span { font-size: 11px; color: var(--muted); }
  aside nav a { display: block; padding: 6px 10px; margin: 2px 0; border-radius: 6px; color: var(--ink-2); text-decoration: none; font-size: 12.5px; }
  aside nav a:hover { background: #EFF6FF; color: var(--accent); }
  .print-btn { margin-top: 16px; width: 100%; padding: 9px 12px; border: none; border-radius: 8px; background: var(--navy); color: #FFF; font-size: 12.5px; font-weight: 600; cursor: pointer; }
  .print-btn:hover { background: var(--accent); }
  main { flex: 1; min-width: 0; padding: 28px 36px 72px; }
  .cover { background: linear-gradient(135deg, var(--navy) 0%, var(--navy-2) 100%); color: #F8FAFC; border-radius: 16px; padding: 34px 36px; margin-bottom: 28px; position: relative; overflow: hidden; }
  .cover-brand { display: flex; align-items: center; gap: 16px; }
  .cover-brand svg { width: 58px; height: 58px; flex-shrink: 0; }
  .cover h1 { margin: 0; font-size: 26px; letter-spacing: -0.02em; }
  .cover .sub { margin: 6px 0 0; color: #CBD5E1; font-size: 13.5px; }
  .cover-meta { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; padding-top: 16px; border-top: 1px solid rgba(255,255,255,0.12); font-size: 12px; color: #94A3B8; }
  .cover-meta span { background: rgba(255,255,255,0.08); padding: 3px 10px; border-radius: 999px; color: #E2E8F0; }
  section { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 24px 28px; margin-bottom: 20px; }
  h2.sec-title { margin: 0 0 14px; padding-bottom: 10px; border-bottom: 2px solid var(--navy); font-size: 18px; display: flex; align-items: center; gap: 10px; }
  h2.sec-title .num { background: var(--navy); color: #FCD34D; font-size: 12px; padding: 2px 8px; border-radius: 5px; font-family: ui-monospace, monospace; }
  h3 { margin: 18px 0 8px; font-size: 15px; color: var(--navy); }
  p { margin: 6px 0 10px; color: var(--ink-2); }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 12.5px; }
  th, td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
  th { background: #F1F5F9; color: var(--navy); font-weight: 600; white-space: nowrap; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .up { color: var(--up); } .dn { color: var(--dn); } .muted { color: var(--muted); font-size: 11.5px; }
  .badge { display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 600; white-space: nowrap; }
  .badge-s0 { background: #F1F5F9; color: #475569; }
  .badge-s1 { background: #CCFBF1; color: #0F766E; }
  .badge-s2 { background: #DBEAFE; color: #1D4ED8; }
  .badge-s3 { background: #FEE2E2; color: #B91C1C; }
  .badge-s4 { background: #FFEDD5; color: #C2410C; }
  .callout { background: #FFFBEB; border: 1px solid #FDE68A; border-left: 4px solid var(--gold); border-radius: 8px; padding: 12px 14px; margin: 12px 0; font-size: 13px; color: #78350F; }
  .callout-blue { background: #EFF6FF; border-color: #BFDBFE; border-left-color: var(--accent); color: #1E3A8A; }
  .flow { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 14px 0; }
  .flow .node { background: #F1F5F9; border: 1px solid #CBD5E1; border-radius: 8px; padding: 8px 11px; font-size: 12px; font-weight: 600; color: var(--navy); }
  .flow .node.hi { background: var(--navy); color: #F8FAFC; border-color: var(--navy); }
  .flow .arr { color: var(--accent); font-weight: 700; }
  code { background: #F1F5F9; padding: 1px 5px; border-radius: 4px; font-family: ui-monospace, monospace; font-size: 12px; color: #0F172A; }
  ul { margin: 6px 0 10px; padding-left: 20px; color: var(--ink-2); }
  li { margin: 4px 0; }
  main { overflow-wrap: anywhere; }
  a { color: var(--accent); }
  .cover code, td.num code { background: transparent; color: inherit; font: inherit; padding: 0; }
  .cover strong { color: white; }
  .cover a { color: #93C5FD; }
  nav a:focus-visible, section:target .sec-title { border-color: var(--accent); }
  section { scroll-margin-top: 16px; }
  hr { border: 0; border-top: 1px solid var(--line); margin: 20px 0; }
  h4 { color: var(--accent); margin: 16px 0 6px; }
  ol { padding-left: 24px; color: var(--ink-2); }
  li::marker { color: var(--accent); font-weight: 600; }
  pre { white-space: pre-wrap; background: #F1F5F9; padding: 12px; }
  .table-wrap { overflow-x: auto; }
  table { overflow-wrap: normal; }
  td { min-width: 6em; overflow-wrap: break-word; }
  tbody tr:nth-child(even) { background: #F8FAFC; }
  tbody tr:hover { background: #EFF6FF; }
  .flow.vertical { flex-direction: column; }
  .node { text-align: center; }
  .node small { display: block; font-weight: 400; opacity: .85; }
  .loop { border: 1px dashed #94A3B8; padding: 10px; border-radius: 10px; background: #F8FAFC; }
  .states { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(245px,100%),1fr)); gap: 10px; }
  .transition { padding: 12px; border: 1px solid var(--line); border-radius: 10px; font-size: 13px; }
  .transition p { margin-bottom: 0; }
  .transition .badge { font-size: 13px; padding: 2px 12px; }
  @media screen and (max-width: 900px) {
    .layout { display: block; }
    aside { width: auto; height: auto; position: static; padding: 12px 16px; }
    aside .brand { margin-bottom: 6px; padding-bottom: 8px; }
    nav { display: flex; overflow-x: auto; white-space: nowrap; }
    .print-btn { margin-top: 6px; }
    main, section, .cover { padding: 16px; }
    .cover h1 { font-size: 20px; }
    .cover-brand svg { width: 42px; height: 42px; }
  }
  @page { size: A4; margin: 14mm 12mm; }
  @media print {
    body { background: white; font-size: 11.5px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    aside { display: none; }
    .layout { display: block; }
    main { padding: 0; }
    section { padding: 0; border: none; margin-bottom: 16px; }
    .cover, tr, .transition, .flow, .callout { break-inside: avoid; }
    h2, h3, h4 { break-after: avoid; }
    .table-wrap { overflow: visible; }
    table { font-size: 9.5px; }
    th, td, td.num { min-width: 0; white-space: normal; overflow-wrap: anywhere; padding: 4px; }
    code { font-size: inherit; }
    .states { grid-template-columns: repeat(2,1fr); }
  }
"""


def logo(location):
    return re.sub(r'v2-(base|line|gold)', r'\g<0>-' + location, LOGO)


def inline(text):
    # Keep code and generated anchors opaque during emphasis processing.
    tokens = []

    def protect(markup):
        tokens.append(markup)
        return f"\x00{len(tokens)-1}\x00"

    text = text.replace("\x00", "�")
    text = re.sub(r"`([^`]+)`", lambda m: protect("<code>" + escape(m[1]) + "</code>"), text)
    text = escape(text)

    def emphasis(value):
        value = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", value)
        return re.sub(r"\*([^*]+)\*", r"<em>\1</em>", value)

    def link(m):
        url = m[2] or m[0].rstrip(".,!?;:。；，！？")
        label = emphasis(m[1]) if m[1] else url
        suffix = "" if m[2] else m[0][len(url):]
        return protect(f'<a href="{url}">{label}</a>') + suffix

    text = re.sub(r'\[([^\]]+)\]\(((?:https?://|#|\.{0,2}/)[^\s)]+)\)|https://[^\s*()（）<>，。；]+', link, text)
    text = emphasis(text)
    for i in reversed(range(len(tokens))):
        text = text.replace(f"\x00{i}\x00", tokens[i])
    return text


def plain(text):
    return text.replace("**", "").replace("`", "").strip()


def badge(state):
    if state == "[*]":
        return '<span class="badge badge-s0">●</span>'
    return f'<span class="badge badge-{state.lower()}">{state}</span>'


def cells(line):
    # Only unescaped pipes outside inline code delimit cells.
    parts = re.findall(r"`[^`]*`|\\\||.", line.strip()[1:].removesuffix("|"))
    row = [""]
    for part in parts:
        if part == "|":
            row.append("")
        else:
            row[-1] += "|" if part == r"\|" else part
    return [value.strip() for value in row]


NUMBER = re.compile(r"[+-]?[\d,]+(?:\.\d+)?(?:%|×|\s*[:/]\s*\d+(?:\.\d+)?)?|\d{4}-\d\d-\d\d")


def table(rows):
    aligns = []
    for rule in rows[1]:
        align = "center" if rule.startswith(":") and rule.endswith(":") else (
            "right" if rule.endswith(":") else "left" if rule.startswith(":") else "")
        aligns.append(f' style="text-align:{align}"' if align else "")

    def row(values, tag):
        result = []
        for i, value in enumerate(values):
            attrs = aligns[i] if i < len(aligns) else ""
            content = inline(value)
            raw = plain(value)
            if tag == "td" and re.fullmatch("S[0-4]", raw):
                content = badge(raw)
            elif tag == "td" and NUMBER.fullmatch(raw):
                color = ""
                if raw.endswith("%"):
                    color = " dn" if raw.startswith("-") else " up" if raw.startswith("+") else ""
                attrs = f' class="num{color}"' + attrs
            result.append(f"<{tag}{attrs}>{content}</{tag}>")
        return "<tr>" + "".join(result) + "</tr>"

    body = "\n".join(row(values, "td") for values in rows[2:])
    return ('<div class="table-wrap"><table><thead>' + row(rows[0], "th")
            + "</thead><tbody>" + body + "</tbody></table></div>")


NODE = re.compile(r'(\w+)(?:\["([^"]*)"\])?')
EDGE = re.compile(r'\s*(-->|-\.->)\s*(?:\|"([^"]*)"\|\s*)?')


def flowchart(lines, vertical):
    labels, edges = {}, []
    for line in lines:
        previous = None
        while line:
            node = NODE.match(line)
            if not node:
                raise ValueError(f"无法解析流程节点 {line}")
            name, label = node.groups()
            labels[name] = label if label is not None else labels.get(name, name)
            if previous:
                edges.append((previous, arrow, caption, name))
            previous = name
            line = line[node.end():].strip()
            if line:
                edge = EDGE.match(line)
                if not edge:
                    raise ValueError(f"无法解析流程连线 {line}")
                arrow, caption = edge.groups()
                line = line[edge.end():]

    def box(name):
        label = labels[name]
        hi = " hi" if re.search("状态机|筛选", label) else ""
        title, *sub = re.split(r"\\n|<br\s*/?>", label)
        details = "".join(f"<small>{escape(s)}</small>" for s in sub)
        return f'<div class="node{hi}">{escape(title)}{details}</div>'

    result = []
    last = kind = None
    used = set()
    for start, arrow, caption, end in edges:
        if last != start or kind != arrow:
            if last:
                result.append("</div>")
            classes = "flow" + (" vertical" if vertical else "") + (" loop" if arrow == "-.->" else "")
            result.append(f'<div class="{classes}">' + box(start))
        symbol = "↓" if vertical else "→"
        result.append(f'<span class="arr">{escape(caption or "")} {symbol}</span>' + box(end))
        last, kind = end, arrow
        used.update((start, end))
    if last:
        result.append("</div>")
    result.extend(f'<div class="flow">{box(n)}</div>' for n in labels if n not in used)
    return "".join(result)


def diagram(source):
    lines = [s.strip().rstrip(";") for s in source if s.strip() and not s.strip().startswith("%%")]
    if not lines:
        raise ValueError("Mermaid 图表为空")
    if lines[0] in ("flowchart LR", "flowchart TD"):
        return flowchart(lines[1:], lines[0].endswith("TD"))
    if lines[0] != "stateDiagram-v2":
        raise ValueError(f"未支持的图表类型 {lines[0]}")
    cards = []
    for line in lines[1:]:
        match = re.fullmatch(r"(S[0-4]|\[\*\])\s*-->\s*(S[0-4]|\[\*\])(?:\s*:\s*(.*))?", line)
        if not match:
            raise ValueError(f"无法解析状态流转 {line}")
        start, end, condition = match.groups()
        note = condition or ("初始状态" if start == "[*]" else "")
        cards.append(f'<div class="transition">{badge(start)} → {badge(end)}<p>{escape(note)}</p></div>')
    return '<div class="states">' + "".join(cards) + "</div>"


ITEM = re.compile(r"^( *)(-|\d+\.) +(.+)")


def render_list(lines, i):
    first = ITEM.match(lines[i])
    indent = len(first[1])
    tag = "ul" if first[2] == "-" else "ol"
    attr = f' start="{int(first[2][:-1])}"' if tag == "ol" and first[2] != "1." else ""
    parts = [f"<{tag}{attr}>"]
    while i < len(lines):
        item = ITEM.match(lines[i])
        if not item or len(item[1]) < indent:
            break
        if len(item[1]) > indent:
            child, i = render_list(lines, i)
            parts.append(child)
            continue
        if (item[2] == "-") != (tag == "ul"):
            break
        if len(parts) > 1:
            parts.append("</li>")
        parts.append("<li>" + inline(item[3]))
        i += 1
    return "".join(parts) + f"</li></{tag}>", i


def render(source):
    lines = source.splitlines()
    title = "C2C 传导台"
    meta, compliance, body = [], [], []
    nav = {}
    version = latest = date = ""
    changelog = False
    i = 0
    while i < len(lines):
        line = lines[i].strip()
        i += 1
        if not line:
            continue
        if line.startswith("```"):
            start = i
            while i < len(lines) and lines[i].strip() != "```":
                i += 1
            block = lines[start:i]
            i += 1
            if line[3:].strip() == "mermaid":
                body.append(diagram(block))
            else:
                body.append("<pre><code>" + escape("\n".join(block)) + "</code></pre>")
        elif line.startswith("# "):
            title = line[2:]
        elif line.startswith("## "):
            if nav:
                body.append("</section>")
            match = re.fullmatch(r"(\d+)\s*·\s*(.+)", line[3:])
            num, heading = match.groups() if match else (str(len(nav)), line[3:])
            num = num.zfill(2)
            anchor = "s" + num
            if anchor in nav:
                anchor += f"-{len(nav)}"
            heading = inline(heading)
            nav[anchor] = f'<a href="#{anchor}">{num} · {heading}</a>'
            body.append(f'<section id="{anchor}"><h2 class="sec-title"><span class="num">{num}</span> {heading}</h2>')
            changelog = False
        elif line.startswith(("### ", "#### ")):
            marks, heading = line.split(" ", 1)
            changelog = heading.startswith("8.4 策略版本变更日志")
            tag = "h" + str(len(marks))
            body.append(f"<{tag}>{inline(heading)}</{tag}>")
        elif line == "---":
            if nav:
                body.append("<hr/>")
        elif line.startswith(">"):
            quote = [line[1:].strip()]
            while i < len(lines) and lines[i].startswith(">"):
                quote.append(lines[i][1:].strip())
                i += 1
            if not nav and not body and not meta:
                for entry in quote:
                    key = re.split("[：:]", plain(entry), 1)[0]
                    if key == "文档版本":
                        found = re.search(r"V\d+(?:\.\d+)*(?:-[\w.-]+)?", plain(entry))
                        version = found[0] if found else ""
                    if key == "合规声明":
                        compliance.append(inline(entry))
                    else:
                        meta.append(f'<p class="sub">{inline(entry)}</p>')
            else:
                blue = " callout-blue" if re.search("核心|为什么|设计|原则|框架|战略", "".join(quote)) else ""
                body.append(f'<div class="callout{blue}">' + "<br/>".join(map(inline, quote)) + "</div>")
        elif (line.startswith("|") and i < len(lines) and lines[i].strip().startswith("|")
              and all(re.fullmatch(":?-+:?", c) for c in cells(lines[i]))):
            rows = [cells(line)]
            while i < len(lines) and lines[i].strip().startswith("|"):
                rows.append(cells(lines[i]))
                i += 1
            if changelog and len(rows) > 2:
                latest, date = map(plain, rows[-1][:2])
                changelog = False
            body.append(table(rows))
        elif ITEM.match(lines[i-1]):
            markup, i = render_list(lines, i-1)
            body.append(markup)
        else:
            body.append(f"<p>{inline(line)}</p>")
    if nav:
        body.append("</section>")

    revision = escape(" · ".join(filter(None, (latest or version, date))))
    pills = [f"文档 {version}" if version else "", latest, date, "单源自动同步（MD → HTML）"]
    capsules = "".join(f"<span>{escape(s)}</span>" for s in pills if s)
    notice = '<div class="callout">' + "<br/>".join(compliance) + "</div>" if compliance else ""
    content = "\n".join(body)
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>{escape(plain(title))} {revision}</title>
<style>{CSS}</style>
</head>
<body>
<div class="layout">
<aside>
<div class="brand">{logo("side")}<div><h2>C2C 传导台</h2><span>策略白皮书 {revision}</span></div></div>
<nav>{"".join(nav.values())}</nav>
<button class="print-btn" onclick="window.print()">打印 / 导出 A4 PDF</button>
</aside>
<main>
<header class="cover">
<div class="cover-brand">{logo("cover")}<h1>{inline(title)}</h1></div>
{"".join(meta)}
<div class="cover-meta">{capsules}</div>
</header>
{notice}
{content}
</main>
</div>
</body>
</html>
"""


def self_test():
    sample = """# 测试策略
> **文档版本**：`V7.2-Frozen`
> **适用对象**：读者
> **合规声明**：研究用途

---
## 00 · 摘要
1. **父项**
  - *子项*
    1. 深层
2. 尾项

> 核心说明
> n < 10，`* <tag>`

| 状态 | B | C | D | E | F | G | H |
| :- | -: | :-: | --- | --- | --- | --- | --- |
| S0 | S1 | S2 | **S3** | S4 | +12.3% | `-4.5%` | < 10 |

```mermaid
flowchart LR
A["输入\\n来源"] --> B["状态机"]
B -.->|"反馈"| A
```
```mermaid
stateDiagram-v2
[*] --> S0
S0 --> S1: n <= 15%
```
```txt
## <保留> *原样*
```
## 08 · 蓝本
### 8.4 策略版本变更日志
| 版本 | 日期 |
| --- | --- |
| V7 | 2001-01-01 |
| **V7.2-Frozen (UX)** | `2031-02-03` |
"""
    page = render(sample)
    assert page.encode() == render(sample).encode()
    assert all(s not in page for s in ("flowchart LR", "stateDiagram-v2", "**", "<tag>"))
    ids = re.findall(r' id="([^"]+)"', page)
    assert len(ids) == len(set(ids)) == 8
    assert all(ref in ids for ref in re.findall(r"url\(#([^)]+)\)", page))
    assert page.count("V7.2-Frozen (UX) · 2031-02-03") == 2
    assert page.count("研究用途") == 1 and page.count("&lt; 10") == 2
    assert all(f'badge-s{i}"' in page for i in range(5))
    for part in ('class="num up"', 'class="num dn"', '<code>* &lt;tag&gt;</code>',
                 'callout callout-blue', '## &lt;保留&gt; *原样*', 'n &lt;= 15%',
                 'flow loop', '反馈', '<small>来源</small>', '<em>子项</em><ol>',
                 '</ol></li></ul></li><li>尾项', 'href="#s08"', '文档 V7.2-Frozen'):
        assert part in page, part
    assert cells(r"| a\|b | `x|y` | |") == ["a|b", "`x|y`", ""]
    assert 'class="flow vertical"' in diagram(["flowchart TD", 'A["开始"] --> B["结束"]'])
    assert inline("[**资料**](https://example.org/)") == '<a href="https://example.org/"><strong>资料</strong></a>'
    assert inline("https://example.org/").count("<a ") == 1
    with tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent.parent) as tmp:
        md = Path(tmp) / "sample.md"
        output = md.with_suffix(".html")
        args = ["--input", str(md), "--output", str(output)]
        assert main(args + ["--if-exists"]) == 0 and not output.exists()
        md.write_text(sample, encoding="utf-8")
        assert main(args) == 0 and output.read_bytes() == page.encode()
        assert main(args + ["--check"]) == 0
        output.write_bytes(b"stale")
        assert main(args + ["--check"]) == 1 and output.read_bytes() == b"stale"
    print("白皮书离线自测通过（含预期的不一致检测）")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--output", type=Path, help="默认与输入同目录、同名 .html")
    parser.add_argument("--if-exists", action="store_true", help="源文件不存在时跳过")
    parser.add_argument("--check", action="store_true", help="仅检查输出字节是否一致")
    parser.add_argument("--self-test", action="store_true", help="运行离线自测")
    args = parser.parse_args(argv)
    if args.self_test:
        return self_test()
    if args.if_exists and not args.input.exists():
        print(f"白皮书源文件不存在，跳过 {args.input}")
        return 0
    output = args.output or args.input.with_suffix(".html")
    if output.resolve() == args.input.resolve():
        parser.error("输入和输出不能是同一文件")
    data = render(args.input.read_text(encoding="utf-8-sig")).encode("utf-8")
    if args.check:
        if not output.is_file() or output.read_bytes() != data:
            print(f"白皮书 HTML 缺失或与 Markdown 不一致，请重新生成 {output}")
            return 1
        print(f"白皮书字节一致 {output}")
    else:
        output.write_bytes(data)
        print(f"已同步白皮书 {output}（{len(data):,} 字节）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
