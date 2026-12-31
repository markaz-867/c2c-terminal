#!/usr/bin/env python3
"""V3.7 后端情报与公告雷达（纯 Python 标准库）。

四态隔离：公告事实为 L，产业情报为 O；本脚本不修改量化数据或正式催化剂日历。
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import html
import json
import os
import re
import tempfile
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

ROOT = Path(__file__).resolve().parent.parent
SIGNALS = ROOT / "public" / "data" / "signals"
STATIC = ROOT / "public" / "data" / "static"
INTEL_FILE = SIGNALS / "intel_latest.json"
PROPOSALS_FILE = SIGNALS / "catalyst_proposals.json"
CATALYST_FILE = STATIC / "catalyst_status.json"

RISK = ("减持", "问询函", "警示函", "监管函", "业绩预亏", "预减", "亏损", "停牌", "退市", "诉讼", "立案", "处罚", "违约", "澄清")
POSITIVE = ("业绩预增", "业绩快报", "扭亏", "重大合同", "中标", "增持", "回购", "订单", "获批")
NEUTRAL = ("定增", "向特定对象发行", "可转债", "限售股解禁", "股权激励", "对外投资", "并购")
PHYSICAL_AI = ("optimus", "humanoid", "embodied", "gr00t", "isaac", "具身智能", "人形机器人", "灵巧手", "行星滚柱丝杠")
FRONTIER_L1 = ("spacex", "spcx", "xai", "grok", "anthropic", "claude", "openai", "stargate", "oracle", "deepseek", "字节跳动", "阿里云", "腾讯云", "星链")
HARD = ("capex", "blackwell", "rubin", "gb200", "gb300", "h200", "b200", "1.6t", "cpo", "cowos", "hbm", "high-na", "euv", "光模块", "光刻胶", "电子布", "昇腾", "算力", "芯片", "半导体", "晶圆", "先进封装", "出口管制", "关税", "datacenter", "data center", "nvidia", "tsmc", "amd", "asml") + PHYSICAL_AI + FRONTIER_L1
NOISE = ("手机", "游戏", "耳机", "家电", "消费电子促销", "手机壳")

CN_URLS = [
    ("东方财富7x24", "https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&pageSize=30&sortEnd=&req_trace=1"),
    ("新浪财经7x24", "https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=20&zhibo_id=152"),
    ("IT之家", "https://www.ithome.com/rss/"),
    ("Solidot", "https://www.solidot.org/index.rss"),
]
US_URLS = [
    ("NVIDIA Newsroom", "https://nvidianews.nvidia.com/releases.xml"), ("NVIDIA Blog", "https://blogs.nvidia.com/feed/"),
    ("AMD IR", "https://ir.amd.com/news-events/press-releases/rss"), ("SemiEngineering", "https://semiengineering.com/feed/"),
    ("SemiAnalysis", "https://semianalysis.com/feed/"), ("Tom Hardware", "https://www.tomshardware.com/feeds/all"),
    ("ServeTheHome", "https://www.servethehome.com/feed/"), ("Google AI Blog", "https://blog.google/technology/ai/rss/"),
    ("Meta Engineering", "https://engineering.fb.com/feed/"),
]


def now_bjt() -> dt.datetime:
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=8)))


def read_json(path: Path, fallback: Any) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return fallback


def opener(proxy: Optional[str] = None) -> urllib.request.OpenerDirector:
    return urllib.request.build_opener(urllib.request.ProxyHandler({} if proxy is None else {"http": proxy, "https": proxy}))


def get_bytes(url: str, proxy: Optional[str] = None, timeout: int = 15) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 C2C-V3.7", "Accept": "*/*"})
    with opener(proxy).open(req, timeout=timeout) as resp:
        return resp.read()


def collect_codes() -> Dict[str, str]:
    """仅监控跟踪池、新入池与动态池挑战者（约 15-25 只活跃标的）；全市场表仅用于补全名称。"""
    active_codes: List[str] = []
    name_map: Dict[str, str] = {}
    alerts = read_json(SIGNALS / "alerts_latest.json", {})
    universe = read_json(STATIC / "dynamic_universe.json", {})
    active_rows = []
    for key in ("tracking_watchlist", "new_alerts"):
        active_rows += alerts.get(key) or []
    active_rows += universe.get("challengers") or []
    for row in active_rows:
        code = str(row.get("code") or row.get("stock_code") or "").zfill(6)
        if re.fullmatch(r"\d{6}", code):
            if code not in active_codes:
                active_codes.append(code)
            if row.get("name") or row.get("short_name"):
                name_map[code] = str(row.get("name") or row.get("short_name"))

    ref_rows = []
    snap_dir = ROOT / "public" / "data" / "snapshots"
    latest = read_json(snap_dir / "index.json", {}).get("latest")
    if latest:
        snap = read_json(snap_dir / f"{latest}.json", {}) or {}
        ref_rows += snap.get("stocks", []) + snap.get("l3", {}).get("stocks", []) + snap.get("metal", {}).get("stocks", [])
    tags = read_json(STATIC / "stock_tags.json", {})
    if isinstance(tags, dict):
        ref_rows += tags.get("stocks", []) if isinstance(tags.get("stocks"), list) else []
        ref_rows += [{"code": k, **(v if isinstance(v, dict) else {"name": str(v)})} for k, v in tags.items() if re.fullmatch(r"\d{6}", str(k))]
    for row in ref_rows:
        code = str(row.get("code") or row.get("stock_code") or "").zfill(6)
        if re.fullmatch(r"\d{6}", code) and code not in name_map:
            name_map[code] = str(row.get("name") or row.get("short_name") or code)
    return {code: name_map.get(code, code) for code in active_codes}


def classify_notice(title: str) -> Optional[Tuple[str, str]]:
    text = str(title or "")
    if any(x in text for x in RISK): return "risk", "🔴 风险警示"
    if any(x in text for x in POSITIVE): return "positive", "🟢 积极催化"
    if any(x in text for x in NEUTRAL): return "neutral", "🔵 中性重要"
    return None


def notice_rows(payload: Any, names: Dict[str, str]) -> List[Dict[str, Any]]:
    data = payload.get("data", payload) if isinstance(payload, dict) else {}
    rows = data.get("list", data.get("ann_list", [])) if isinstance(data, dict) else []
    out = []
    cutoff = dt.date.today() - dt.timedelta(days=3)
    for row in rows if isinstance(rows, list) else []:
        title = html.unescape(str(row.get("title") or row.get("announcement_title") or "")).strip()
        category = classify_notice(title)
        date = str(row.get("notice_date") or row.get("display_time") or row.get("date") or "")[:10]
        if not category or (date and re.match(r"\d{4}-\d{2}-\d{2}", date) and date < cutoff.isoformat()): continue
        code = str(row.get("stock_code") or row.get("code") or "")
        if not code and isinstance(row.get("codes"), list) and row["codes"]: code = str(row["codes"][0].get("stock_code") or row["codes"][0].get("code") or "")
        code = code.zfill(6)
        if not re.fullmatch(r"\d{6}", code): continue
        art = str(row.get("art_code") or row.get("artCode") or row.get("id") or "")
        out.append({"code": code, "name": names.get(code, str(row.get("short_name") or code)), "risk_level": category[0], "badge": category[1], "notice_date": date, "title": title, "url": f"https://data.eastmoney.com/notices/detail/{code}/{art}.html", "art_code": art, "state": "L"})
    return out


def fetch_announcements(names: Dict[str, str], errors: List[str]) -> List[Dict[str, Any]]:
    all_rows: Dict[Tuple[str, str], Dict[str, Any]] = {}
    codes = list(names)
    for start in range(0, len(codes), 10):
        batch = codes[start:start + 10]
        url = "https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=20&page_index=1&ann_type=A&client_source=web&stock_list=" + ",".join(batch) + "&f_node=0&s_node=0"
        try:
            rows = notice_rows(json.loads(get_bytes(url, timeout=12).decode("utf-8", "replace")), names)
            for row in rows: all_rows[(row["code"], row["art_code"] or row["title"])] = row
        except Exception as exc: errors.append(f"announcements: {exc}")
    return list(all_rows.values())


def clean_summary(raw: str, limit: int = 420) -> str:
    text = html.unescape(re.sub(r"<[^>]+>", " ", str(raw or "")))
    text = re.sub(r"\s*The post\s+.+?\s+appeared first on\s+.+?\.\s*$", "", text, flags=re.I)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(" ", 1)[0].strip()
    return (cut or text[:limit]).rstrip(".,;:") + "..."


def parse_feed(raw: bytes, source: str) -> List[Dict[str, str]]:
    root = ET.fromstring(raw)
    out = []
    for el in root.iter():
        if el.tag.rsplit("}", 1)[-1] not in ("item", "entry"): continue
        def txt(names: Iterable[str]) -> str:
            for child in list(el):
                if child.tag.rsplit("}", 1)[-1] in names and child.text: return html.unescape(child.text.strip())
            return ""
        link = txt({"link", "guid"})
        link_el = next((c for c in list(el) if c.tag.rsplit("}", 1)[-1] == "link" and c is not None), None)
        if link_el is not None: link = link_el.attrib.get("href") or link or (link_el.text or "").strip()
        title = txt({"title"})
        summary = clean_summary(txt({"description", "summary", "encoded", "content"}))
        if title and link: out.append({"title": title, "summary": summary, "url": link, "published_at": txt({"pubDate", "published", "updated", "date"}), "source": source})
    return out


def hard_match(title: str) -> List[str]:
    low = title.lower()
    return [k for k in HARD if k.lower() in low]


def is_mostly_english(text: str) -> bool:
    raw = str(text or "").strip()
    if not raw:
        return False
    zh_chars = len(re.findall(r"[\u4e00-\u9fff]", raw))
    en_chars = len(re.findall(r"[A-Za-z]", raw))
    return zh_chars < 3 and en_chars > 8


def translate_en_to_zh(text: str) -> str:
    """将英文标题/摘要翻译为简体中文：MyMemory 主源 + Google 备源，失败优雅保留原文。"""
    raw = str(text or "").strip()
    if not is_mostly_english(raw):
        return raw
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("HTTP_PROXY") or "http://127.0.0.1:7897"
    encoded = urllib.parse.quote(raw[:480])
    endpoints = [
        ("mymemory", f"https://api.mymemory.translated.net/get?q={encoded}&langpair=en|zh-CN"),
        ("google", f"https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q={encoded}"),
    ]
    for kind, url in endpoints:
        for p in (proxy, None):
            try:
                data = json.loads(get_bytes(url, proxy=p, timeout=8).decode("utf-8", "replace"))
                if kind == "mymemory":
                    translated = str((data.get("responseData") or {}).get("translatedText") or "").strip()
                else:
                    translated = "".join(seg[0] for seg in (data[0] or []) if isinstance(seg, list) and seg and seg[0]).strip()
                if translated and not is_mostly_english(translated):
                    time.sleep(0.3)
                    return translated
            except Exception:
                continue
    return raw


def deterministic_item(row: Dict[str, str], matches: List[str], rank: int) -> Dict[str, Any]:
    score = min(5, 2 + len(matches) + (1 if rank == 0 else 0))
    title_low = row["title"].lower()
    bucket = "domestic" if any(x in title_low for x in ("昇腾", "国产", "芯片", "晶圆", "deepseek", "字节跳动", "阿里云", "腾讯云")) else ("resource" if "hbm" in title_low else ("macro" if any(x in title_low for x in ("关税", "出口管制")) else "overseas"))
    digest = hashlib.sha256((row["url"] + row["title"]).encode()).hexdigest()[:16]
    is_l1_frontier = any(w in FRONTIER_L1 for w in matches)
    layer = "地缘" if bucket == "macro" else ("L1" if is_l1_frontier else ("国产" if bucket == "domestic" else "L2"))
    item = {"id": f"intel-{digest}", "title": row["title"], "title_zh": row["title"], "summary_zh": row.get("summary") or "", "impact_zh": f"关注{', '.join(matches[:3])}对产业链供需、资本开支或国产替代预期的影响。", "future_event": "", "layer": layer, "sector": "算力产业链", "engine_bucket": bucket, "importance": score, "source": row["source"], "published_at": row.get("published_at", ""), "url": row["url"], "matched_keywords": matches, "state": "O"}
    if any(word in PHYSICAL_AI for word in matches):
        item.update(layer="物理AI", sector="具身智能", engine_bucket="physical_ai")
    return item


def llm_enrich(items: List[Dict[str, Any]], errors: List[str]) -> Tuple[List[Dict[str, Any]], str]:
    """可插拔 OpenAI-compatible 编排；任何异常都回落到确定性结果。"""
    key = os.environ.get("C2C_INTEL_LLM_API_KEY", "").strip()
    if not key or not items:
        return items, "deterministic"
    base = os.environ.get("C2C_INTEL_LLM_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    model = os.environ.get("C2C_INTEL_LLM_MODEL", "gpt-4o-mini")
    prompt = {"items": [{"id": x["id"], "title": x["title"], "source": x["source"], "url": x["url"], "keywords": x["matched_keywords"]} for x in items]}
    body = {"model": model, "temperature": 0, "response_format": {"type": "json_object"}, "messages": [{"role": "system", "content": "你是C2C算力产业情报编辑。只返回JSON对象，键为items，值为数组；每项保留id并输出title_zh、summary_zh、impact_zh、layer(L1/L2/L3/地缘/国产)、sector、engine_bucket(overseas/domestic/resource/macro)、importance(1-5)、future_event。不得给出投资建议。"}, {"role": "user", "content": json.dumps(prompt, ensure_ascii=False)}]}
    try:
        req = urllib.request.Request(base + "/chat/completions", data=json.dumps(body, ensure_ascii=False).encode("utf-8"), headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(req, timeout=25) as resp: result = json.loads(resp.read().decode("utf-8", "replace"))
        content = result["choices"][0]["message"]["content"]
        parsed = json.loads(content) if isinstance(content, str) else content
        by_id = {x.get("id"): x for x in parsed.get("items", []) if isinstance(x, dict)}
        for item in items:
            update = by_id.get(item["id"], {})
            for field in ("title_zh", "summary_zh", "impact_zh", "future_event", "layer", "sector", "engine_bucket", "importance"):
                if item["engine_bucket"] == "physical_ai" and field in ("layer", "sector", "engine_bucket"):
                    continue
                if update.get(field) not in (None, ""): item[field] = update[field]
            item["importance"] = max(1, min(5, int(item.get("importance", 1))))
            item["state"] = "O"
        return items, "llm"
    except Exception as exc:
        errors.append(f"llm: {exc}")
        return items, "deterministic"


def is_recent(published_at: str, days: int = 10) -> bool:
    raw = str(published_at or "").strip()
    if not raw:
        return True
    cutoff = now_bjt().date() - dt.timedelta(days=days)
    m = re.match(r"(\d{4}-\d{2}-\d{2})", raw)
    if m:
        return m.group(1) >= cutoff.isoformat()
    for fmt in ("%a, %d %b %Y %H:%M:%S %Z", "%a, %d %b %Y %H:%M:%S %z", "%a, %d %b %y %H:%M:%S %z"):
        try:
            parsed_dt = dt.datetime.strptime(raw, fmt)
            return parsed_dt.date() >= cutoff
        except ValueError:
            continue
    return True


def fetch_intel(errors: List[str]) -> Tuple[List[Dict[str, Any]], bool, bool]:
    rows: List[Dict[str, str]] = []
    health = [False, False]
    for group, sources in enumerate((CN_URLS, US_URLS)):
        for source, url in sources:
            try:
                proxy = None if group == 0 else (os.environ.get("HTTPS_PROXY") or os.environ.get("HTTP_PROXY") or "http://127.0.0.1:7897")
                try:
                    raw = get_bytes(url, proxy=proxy)
                except Exception:
                    if group == 0: raise
                    raw = get_bytes(url, proxy=None)
                if raw.lstrip().startswith(b"<"):
                    parsed = parse_feed(raw, source)
                else:
                    obj = json.loads(raw.decode("utf-8", "replace"))
                    parsed = []
                    if isinstance(obj, dict) and isinstance(obj.get("data"), dict) and "fastNewsList" in obj["data"]:
                        for x in obj["data"].get("fastNewsList") or []:
                            title = str(x.get("title") or x.get("summary") or "").strip()
                            code = str(x.get("code") or "")
                            item_url = f"https://finance.eastmoney.com/a/{code}.html" if code else url
                            if title:
                                parsed.append({"title": title, "summary": clean_summary(str(x.get("summary") or "")), "url": item_url, "published_at": str(x.get("showTime") or ""), "source": source})
                    elif isinstance(obj, dict) and isinstance(obj.get("result"), dict):
                        feed_list = (obj.get("result", {}).get("data") or {}).get("feed", {}).get("list", [])
                        for x in feed_list if isinstance(feed_list, list) else []:
                            title = html.unescape(str(x.get("rich_text") or x.get("content") or x.get("title") or "")).strip()
                            if title:
                                parsed.append({"title": title, "summary": clean_summary(title), "url": str(x.get("docurl") or x.get("url") or url), "published_at": str(x.get("create_time") or ""), "source": source})
                rows += parsed; health[group] = True
            except Exception as exc: errors.append(f"{source}: {exc}")
    chosen: List[Dict[str, Any]] = []; seen = set()
    for row in rows:
        title = row.get("title", "")
        if not is_recent(row.get("published_at", ""), days=10):
            continue
        matches = hard_match(title)
        if not matches or any(n in title.lower() for n in NOISE): continue
        key = re.sub(r"\W+", "", (title + row.get("url", "")).lower())[:160]
        if key in seen: continue
        seen.add(key); chosen.append(deterministic_item(row, matches, 0))
    chosen.sort(key=lambda x: (-x["importance"], x["source"], x["title"]))
    return chosen[:10], health[0], health[1]


def extract_event_date(text: str) -> Tuple[str, str, Optional[str]]:
    """严格提取未来事件日期，避免把年份区间（如 2027-2030）误截为 2027-20。"""
    raw = str(text or "")
    for pat in (
        r"(?<!\d)(20\d{2})[-/](0?[1-9]|1[0-2])[-/](0?[1-9]|[12]\d|3[01])(?!\d)",
        r"(20\d{2})\s*年\s*(0?[1-9]|1[0-2])\s*月\s*(0?[1-9]|[12]\d|3[01])\s*[日号]",
    ):
        m = re.search(pat, raw)
        if m:
            y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
            try:
                iso = dt.date(y, mo, d).isoformat()
                return iso, "day", iso
            except ValueError:
                pass
    qm = re.search(r"(20\d{2})\s*Q([1-4])", raw, re.I)
    if qm:
        return f"{qm.group(1)} Q{qm.group(2)}", "quarter", None
    qzh = re.search(r"(20\d{2})\s*年?\s*第?([一二三四1-4])季度", raw)
    if qzh:
        qmap = {"一": "1", "二": "2", "三": "3", "四": "4"}
        return f"{qzh.group(1)} Q{qmap.get(qzh.group(2), qzh.group(2))}", "quarter", None
    for pat in (
        r"(?<!\d)(20\d{2})[-/](0?[1-9]|1[0-2])(?!\d)",
        r"(20\d{2})\s*年\s*(0?[1-9]|1[0-2])\s*月",
    ):
        mm = re.search(pat, raw)
        if mm:
            return f"{int(mm.group(1))}-{int(mm.group(2)):02d}", "month", None
    return "待确认", "unknown", None


def build_review_prompt(event_date: Optional[str], today: Optional[dt.date] = None) -> str:
    if not event_date or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", event_date):
        return ""
    ref_day = today or now_bjt().date()
    try:
        delta = (dt.date.fromisoformat(event_date) - ref_day).days
    except ValueError:
        return ""
    countdown = "今日窗口" if delta == 0 else (f"距今 {delta} 天" if delta > 0 else f"已过 {-delta} 天")
    return f"需你核验 · 精确日期 {event_date}（{countdown}）：请确认官方出处后决定是否纳入正式催化剂日历。"


def triage_proposal(prop: Dict[str, Any], today: Optional[dt.date] = None, now_iso: Optional[str] = None) -> Dict[str, Any]:
    """智能分流：仅具备精确未来单日（YYYY-MM-DD）的硬催化保留 pending_review，其余系统自动归档。"""
    item = dict(prop)
    if item.get("status") != "pending_review":
        return item
    ref_day = today or now_bjt().date()
    due_raw = str(item.get("due_date") or "").strip()
    due, precision, event_date = extract_event_date(due_raw)
    if precision != "day":
        title_due, title_prec, title_ev = extract_event_date(f"{item.get('title', '')} {item.get('rationale', '')}")
        if title_prec == "day":
            due, precision, event_date = title_due, title_prec, title_ev
        elif precision == "unknown" and due_raw and due_raw != "待确认":
            due = "待确认"
    item["due_date"] = due
    item["date_precision"] = precision
    item["event_date"] = event_date
    if precision == "day" and event_date and event_date >= ref_day.isoformat():
        item["needs_user_review"] = True
        item["auto_handled"] = False
        item["auto_reason"] = ""
        item["review_prompt"] = build_review_prompt(event_date, ref_day)
        return item
    expired = bool(precision == "day" and event_date and event_date < ref_day.isoformat())
    item["status"] = "rejected"
    item["reviewed_at"] = now_iso or now_bjt().isoformat()
    item["needs_user_review"] = False
    item["auto_handled"] = True
    item["auto_reason"] = "精确事件日期已过期，系统已自动归档" if expired else "无精确到单日（YYYY-MM-DD）的可交易事件日期，系统已自动过滤归档"
    item["review_prompt"] = ""
    return item


def proposal_from_item(item: Dict[str, Any], created: str, today: Optional[dt.date] = None) -> Optional[Dict[str, Any]]:
    if item.get("engine_bucket") == "physical_ai":
        return None
    text = f"{item.get('title')} {item.get('summary_zh')} {item.get('impact_zh')} {item.get('future_event')}"
    due, precision, event_date = extract_event_date(text)
    future_cue = re.search(r"(?:next quarter|下季度|明年|将于[^，。；]{0,20})(?:发布|投产|交付)", text, re.I)
    policy = any(x in text.lower() for x in ("财报", "政策", "出口管制", "关税", "earnings")) and item.get("importance", 0) >= 4
    if precision == "unknown" and not future_cue and not policy:
        return None
    pid = hashlib.sha256((item.get("url", "") + due + item.get("sector", "")).encode()).hexdigest()[:16]
    base = {
        "id": f"proposal-{pid}", "title": item.get("title_zh") or item.get("title"),
        "sector": item.get("sector", "算力产业链"), "layer": item.get("layer", "L2"),
        "due_date": due, "date_precision": precision, "event_date": event_date,
        "window": "精确事件日" if precision == "day" else "未来事件窗口",
        "source": item.get("source", ""), "url": item.get("url", ""),
        "rationale": item.get("impact_zh", ""), "status": "pending_review",
        "created_at": created, "reviewed_at": "",
    }
    return triage_proposal(base, today=today, now_iso=created)


def update_proposals(items: List[Dict[str, Any]], path: Path = PROPOSALS_FILE, created: Optional[str] = None, today: Optional[dt.date] = None) -> Tuple[int, int]:
    now_iso = created or now_bjt().isoformat()
    ref_day = today or now_bjt().date()
    data = read_json(path, {"_meta": {}, "proposals": []})
    proposals = [triage_proposal(x, today=ref_day, now_iso=now_iso) for x in (data.get("proposals") or []) if isinstance(x, dict)]
    existing = {x.get("id") for x in proposals}; new = 0
    for item in items:
        proposal = proposal_from_item(item, now_iso, today=ref_day)
        if proposal and proposal["id"] not in existing:
            proposals.append(proposal); existing.add(proposal["id"])
            if proposal.get("status") == "pending_review":
                new += 1
    path.parent.mkdir(parents=True, exist_ok=True)
    data["_meta"] = {
        "updated_at_bjt": now_bjt().isoformat(),
        "note": "仅精确到单日（YYYY-MM-DD）的未来高优催化待人工确认；无精确单日或已过期噪声由系统自动过滤归档，永不自动改写正式催化剂日历",
    }
    data["proposals"] = proposals
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return sum(x.get("status") == "pending_review" for x in proposals), new


def auto_triage_existing(proposals_path: Path = PROPOSALS_FILE, intel_path: Path = INTEL_FILE, today: Optional[dt.date] = None) -> Tuple[int, int]:
    """独立执行一次存量提议智能分流，并同步更新 intel_latest.json 的待审计数。"""
    before = read_json(proposals_path, {"_meta": {}, "proposals": []}).get("proposals") or []
    before_pending = sum(1 for x in before if isinstance(x, dict) and x.get("status") == "pending_review")
    pending, _ = update_proposals([], path=proposals_path, today=today)
    if intel_path.exists():
        intel = read_json(intel_path, {})
        if isinstance(intel, dict):
            summary = dict(intel.get("proposal_summary") or {})
            summary["pending_count"] = pending
            intel["proposal_summary"] = summary
            intel_path.write_text(json.dumps(intel, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return before_pending, pending


def review_proposal(pid: str, status: str, proposals_path: Path = PROPOSALS_FILE, catalyst_path: Path = CATALYST_FILE) -> bool:
    data = read_json(proposals_path, {"_meta": {}, "proposals": []}); found = None
    for item in data.get("proposals", []):
        if item.get("id") == pid: found = item; break
    if not found: return False
    found["status"] = status; found["reviewed_at"] = now_bjt().isoformat(); proposals_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if status == "approved":
        cal = read_json(catalyst_path, {"items": {}}); cal.setdefault("items", {})
        approved = {"id": pid, "title": found.get("title"), "sector": found.get("sector"), "layer": found.get("layer"), "due_date": found.get("due_date"), "window": found.get("window"), "source": found.get("source"), "url": found.get("url"), "rationale": found.get("rationale"), "status": "approved"}
        for key in ("grade", "isKey"):
            if key in found:
                approved[key] = found[key]
        due = found.get("due_date") or ""
        precision = "day" if re.fullmatch(r"\d{4}-\d{2}-\d{2}", due) else (
            "month" if re.search(r"\d{4}[-/]\d{1,2}|\d+\s*月", due) else "quarter")
        approved.update(date_precision=precision, event_date=due if precision == "day" else None,
                        source_url=found.get("url") or None)
        if isinstance(cal["items"], dict): cal["items"][pid] = approved
        elif not any(x.get("id") == pid for x in cal["items"]): cal["items"].append(approved)
        catalyst_path.write_text(json.dumps(cal, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return True


def run(dry_run: bool = False) -> int:
    errors: List[str] = []; names = collect_codes(); announcements = fetch_announcements(names, errors); candidates, cn_ok, us_ok = fetch_intel(errors); enriched, llm_mode = llm_enrich(candidates, errors)
    intel = [x for x in enriched if int(x.get("importance", 0)) >= 4][:3]
    old = read_json(INTEL_FILE, {})
    old_by_id = {x.get("id"): x for x in (old.get("industry_intel") or []) if isinstance(x, dict) and x.get("id")}
    if llm_mode == "deterministic":
        for item in intel:
            cached = old_by_id.get(item.get("id"), {})
            cached_title = str(cached.get("title_zh") or "")
            item["title_zh"] = cached_title if (cached_title and not is_mostly_english(cached_title)) else translate_en_to_zh(item.get("title_zh") or item.get("title") or "")
            raw_summary = str(item.get("summary_zh") or "").strip()
            cached_sum = str(cached.get("summary_zh") or "")
            if cached_sum and not is_mostly_english(cached_sum):
                item["summary_zh"] = cached_sum
            elif raw_summary and raw_summary != item.get("title"):
                item["summary_zh"] = translate_en_to_zh(raw_summary)
            else:
                item["summary_zh"] = ""
    if not announcements and not intel and (old.get("stock_announcements") or old.get("industry_intel")):
        announcements = old.get("stock_announcements", []); intel = old.get("industry_intel", [])
    created = now_bjt().isoformat(); pending, new = (0, 0) if dry_run else update_proposals(intel)
    result = {"_meta": {"asof_date": now_bjt().date().isoformat(), "generated_at_bjt": created, "state_note": "[L] 公告为官方事实；[O] 情报仅供观察，零污染量化评分与正式催化剂日历。", "llm_mode": llm_mode, "source_health": {"announcements_ok": bool(names) and not any(x.startswith("announcements:") for x in errors), "cn_feeds_ok": cn_ok, "us_feeds_ok": us_ok, "errors": errors}}, "stock_announcements": announcements, "industry_intel": intel, "proposal_summary": {"pending_count": pending if not dry_run else sum(x.get("status") == "pending_review" for x in read_json(PROPOSALS_FILE, {}).get("proposals", [])), "new_today_count": new}}
    if not dry_run:
        SIGNALS.mkdir(parents=True, exist_ok=True); INTEL_FILE.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False, indent=2) if dry_run else f"intel radar: announcements={len(announcements)} intel={len(intel)} errors={len(errors)}")
    return 0


def self_test() -> int:
    assert classify_notice("关于业绩预亏的公告")[0] == "risk"; assert classify_notice("重大合同中标公告")[0] == "positive"; assert classify_notice("可转债发行公告")[0] == "neutral"; assert classify_notice("日常经营公告") is None
    rss = b'<rss><channel><item><title>NVIDIA Blackwell HBM</title><description>&lt;p&gt;New HBM3E bandwidth.&lt;/p&gt;</description><link>https://x.test/a</link><pubDate>2026-12-18</pubDate></item></channel></rss>'
    atom = b'<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>TSMC CoWoS</title><summary>CoWoS capacity expands.</summary><link href="https://x.test/b"/><updated>2026-12-18</updated></entry></feed>'
    assert parse_feed(rss, "x")[0]["url"] == "https://x.test/a"; assert parse_feed(rss, "x")[0]["summary"] == "New HBM3E bandwidth."
    assert parse_feed(atom, "x")[0]["url"] == "https://x.test/b"; assert parse_feed(atom, "x")[0]["summary"] == "CoWoS capacity expands."; assert hard_match("AMD HBM capex")
    assert hard_match("SpaceX SPCX xAI 算力集群扩建") and hard_match("Anthropic Claude 财报") and hard_match("OpenAI S-1 IPO")
    assert not hard_match("Giant plant wants clean energy")
    assert is_mostly_english("NVIDIA Blackwell HBM") and not is_mostly_english("国产算力芯片突破")
    news = {"title": "NVIDIA GR00T 人形机器人芯片将于2027 Q1发布", "source": "x", "url": "https://x.test/robot"}
    robot = deterministic_item(news, hard_match(news["title"]), 0)
    assert (robot["layer"], robot["sector"], robot["engine_bucket"], robot["state"]) == ("物理AI", "具身智能", "physical_ai", "O")
    assert proposal_from_item(robot, "") is None
    assert extract_event_date("上海 2027-2030 年实现算力突破") == ("待确认", "unknown", None)
    assert extract_event_date("NVIDIA 财报将于 2027-03-12 发布") == ("2027-03-12", "day", "2027-03-12")
    assert extract_event_date("2027年4月8日 召开 GTC 大会") == ("2027-04-08", "day", "2027-04-08")
    assert extract_event_date("2027 Q1 Blackwell 投产") == ("2027 Q1", "quarter", None)
    with tempfile.TemporaryDirectory() as td:
        p = Path(td) / "p.json"; c = Path(td) / "c.json"
        ref_today = dt.date(2026, 12, 30)
        vague_item = deterministic_item({"title": "2027 Q1 Blackwell 投产", "url": "https://x/q1", "source": "x", "published_at": ""}, ["blackwell"], 0)
        exact_item = deterministic_item({"title": "NVIDIA 将于 2027-03-12 发布新架构", "url": "https://x/exact", "source": "x", "published_at": ""}, ["nvidia", "blackwell"], 0)
        saved_key = os.environ.pop("C2C_INTEL_LLM_API_KEY", None)
        try: assert llm_enrich([vague_item], [])[1] == "deterministic"
        finally:
            if saved_key is not None: os.environ["C2C_INTEL_LLM_API_KEY"] = saved_key
        assert update_proposals([vague_item], p, today=ref_today) == (0, 0)
        vague_saved = read_json(p, {})["proposals"][0]
        assert vague_saved["status"] == "rejected" and vague_saved["auto_handled"] is True
        assert update_proposals([exact_item], p, today=ref_today) == (1, 1)
        assert update_proposals([exact_item], p, today=ref_today) == (1, 0)
        proposal = next(x for x in read_json(p, {})["proposals"] if x["status"] == "pending_review")
        assert proposal["event_date"] == "2027-03-12" and proposal["needs_user_review"] is True and "2027-03-12" in proposal["review_prompt"]
        assert review_proposal(proposal["id"], "approved", p, c); assert read_json(c, {})["items"][proposal["id"]]["status"] == "approved"; assert review_proposal(proposal["id"], "rejected", p, c)
        for due, precision in [("2027 Q1", "quarter"), ("2027-03", "month"), ("2027-03-12", "day")]:
            p.write_text(json.dumps({"proposals": [dict(proposal, due_date=due)]}))
            assert review_proposal(proposal["id"], "approved", p, c)
            approved = read_json(c, {})["items"][proposal["id"]]
            assert approved["date_precision"] == precision and approved["source_url"] == "https://x/exact"
            assert approved["event_date"] == (due if precision == "day" else None)
    print("update_intel_radar self-test: PASS"); return 0


def main() -> int:
    parser = argparse.ArgumentParser(); parser.add_argument("--self-test", action="store_true"); parser.add_argument("--approve"); parser.add_argument("--reject"); parser.add_argument("--auto-triage", action="store_true"); parser.add_argument("--dry-run", action="store_true"); args = parser.parse_args()
    if args.self_test: return self_test()
    if args.auto_triage:
        before, after = auto_triage_existing()
        print(f"auto-triage complete: pending {before} -> {after}")
        return 0
    if args.approve or args.reject:
        ok = review_proposal(args.approve or args.reject, "approved" if args.approve else "rejected"); print("proposal updated" if ok else "proposal not found"); return 0 if ok else 1
    return run(args.dry_run)


if __name__ == "__main__":
    raise SystemExit(main())
