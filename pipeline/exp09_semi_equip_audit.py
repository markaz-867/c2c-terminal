#!/usr/bin/env python3
"""EXP-09 国产设备独立影子审计与 L1-B 政策事件研究。"""
import argparse
import datetime as dt
import json
import math
import random
import statistics
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

if __package__:
    from . import compute_event_study as study, exp08_physical_ai_audit as base
else:
    import compute_event_study as study
    import exp08_physical_ai_audit as base

lab, live, u5 = base.lab, base.live, base.u5
CACHE = lab.ROOT / ".cache" / "quant_lab_semi_equip_ohlcv"
OUT = lab.STATIC_DIR / "semi_equip_audit.json"
LABELS = dict(overseas="出海链", domestic="国产芯片材料", semi_equip="国产设备", resource="上游小金属")
CHAINS = ["刻蚀与薄膜沉积", "光刻配套与清洗", "量检测与测试设备", "精密零部件与EDA"]
WARNING = "历史升级事件样本量有限，统计结论仅供方向参考，不作确定性因果或自动下单依据"


def inputs():
    universe = u5.read(lab.STATIC_DIR / "semi_equip_universe.json")
    policy = u5.read(lab.STATIC_DIR / "l1b_policy_events.json")
    physical = u5.read(lab.STATIC_DIR / "physical_ai_universe.json")["stocks"]
    main, tags = lab.load_universe()
    stocks = {r["code"]: dict(r, sector=r["subchain"], engine="semi_equip", tier="core")
              for r in universe["stocks"]}
    etfs = {r["code"]: r for r in universe["etfs"]}
    codes = stocks.keys() | etfs.keys()
    other = {r["code"] for r in physical}
    if (len(tags), len(physical), len(other), len(universe["stocks"]), len(universe["etfs"]),
            len(codes)) != (157, 28, 28, 23, 2, 25) or any(
            len(c) != 6 or not c.isdigit() for c in codes):
        raise ValueError("观察池、标签池数量或代码异常")
    overlap = codes & (other | tags.keys() | main.keys())
    if overlap:
        raise ValueError(f"观察池重叠 {sorted(overlap)}")
    if universe["subchains"] != CHAINS or [
            sum(r["sector"] == chain for r in stocks.values()) for chain in CHAINS] != [6, 5, 6, 6]:
        raise ValueError("四子链覆盖异常")
    if any(m["date_precision"] != "approx" for m in policy["upcoming_milestones"]):
        raise ValueError("政策窗口必须标为约期")
    return stocks, etfs, main, policy


def load_bars(code, cache_only, refresh):
    path = CACHE / f"{code}.json"
    if not refresh:
        try:
            return base.check_bars(u5.read(path), code)
        except (OSError, ValueError, KeyError, TypeError) as exc:
            if cache_only:
                raise ValueError(f"仅缓存模式，缺失或无效 {path}") from exc
    sym = lab.exchange_prefix(code)
    req = urllib.request.Request(lab.QQ_PROXY_800.format(sym=sym),
                                 headers={"User-Agent": lab.UA, "Referer": "https://gu.qq.com/"})
    for attempt in range(3):
        time.sleep(.2 * 2**attempt)
        try:
            with lab.DIRECT_OPENER.open(req, timeout=15) as response:
                bars = live.parse_tencent_kline_payload(response.read(), sym)
            base.check_bars(bars, code)
            for b in bars:
                b["amount_yi"] = lab.estimate_amount_yi(b, code)
            data = json.dumps(bars, ensure_ascii=False, allow_nan=False)
            break
        except (OSError, ValueError, KeyError, TypeError) as exc:
            if attempt == 2:
                raise ValueError(f"{code} 直连抓取失败") from exc
    CACHE.mkdir(parents=True, exist_ok=True)
    path.write_text(data, encoding="utf-8")
    return bars


def snapshot_rows(snap):
    rows = {}
    for r in snap["stocks"] + snap["metal"]["stocks"]:
        rows.setdefault(r["code"], r)
    return rows


def engine_scissors(day, snap, main, latest, bars, milestones):
    rows = snapshot_rows(snap)
    l2 = [r for r in snap["_derived"]["sector_regimes"] if r["layer"] == "L2"]
    teams = {}
    for key, label in LABELS.items():
        if key == "semi_equip":
            date = latest["asof_date"]
            active = [r for r in latest["stocks"] if r["asof_date"] == date]
            returns = [series[-1]["close"] / series[-21]["close"] - 1
                       for series in bars.values() if series[-1]["day"] == date]
            crowd = max(r["crowd_pct"] for r in latest["subchains"] if r["asof_date"] == date)
        else:
            date = day
            active = [r for c, r in rows.items() if main[c]["engine"] == key and r["date"] == day]
            returns = [math.prod(1 + v for v in r["ret20_series"]) - 1
                       for r in active if len(r["ret20_series"]) == 20]
            crowd = max(r["crowd_pct"] for r in l2 if lab.engine_of_sector(r["name"]) == key)
        states = [r["regime"] for r in active]
        teams[key] = dict(key=key, label=label, asof_date=date, regime=min(statistics.multimode(states)),
                          s2_s3_s4_pct=100 * sum(s in ("S2", "S3", "S4") for s in states)/len(states),
                          avg_chg_pct=statistics.mean(r["chg_pct"] for r in active),
                          ret20_pct=100 * statistics.mean(returns), crowd_pct=crowd, crowd_alert=crowd >= 90)
    leader = max(teams.values(), key=lambda r: r["ret20_pct"])
    asof = max(day, latest["asof_date"])
    countdown = [dict(m, days_remaining=(dt.date.fromisoformat(m["target_date_approx"]) -
                                         dt.date.fromisoformat(asof)).days) for m in milestones]
    spreads = {f"spread_{tag}_vs_a_20d": teams[k]["ret20_pct"] - teams["overseas"]["ret20_pct"]
               for tag, k in (("b1", "semi_equip"), ("b", "domestic"), ("c", "resource"))}
    diff = spreads["spread_b1_vs_a_20d"]
    comparison = "领先" if diff >= 0 else "落后"
    prefix = "按各队最新收盘日计算，" if day != latest["asof_date"] else ""
    return dict(asof_date=asof, engines=list(teams.values()), leader_key=leader["key"],
                leader_label=leader["label"], upcoming_milestones=countdown, **spreads,
                crowd_method="主池取对应L2赛道最大值，设备取最新日子链最大值，达到90预警",
                summary_zh=f"{prefix}近20日{leader['label']}居首，国产设备{comparison}出海链{abs(diff):.2f}个百分点。")


def event_stats(values, population):
    n = len(values)
    avg = statistics.mean(values) if n else None
    sd = statistics.stdev(values) if n > 1 else None
    t = avg * math.sqrt(n) / sd if sd else None
    p = study.student_t_two_sided_p(t, n - 1) if t is not None else None
    baseline = statistics.mean(population) if population else None
    shock = prob = None
    if n and population:
        shock = avg - baseline
        rng = random.Random(42)
        draws = (sum(rng.choices(population, k=n))/n for _ in range(1000))
        prob = sum(abs(x - baseline) >= abs(shock) for x in draws)/1000
    return dict(n=n, mean_car_pct=avg, t_stat=t, df=n-1 if n else None, p_value=p, q=None,
                placebo_baseline_pct=baseline, net_shock_pct=shock, placebo_p=prob,
                significant_fdr_05=False)


def adjust_fdr(rows):
    # 每个期限四个假设，缺失的检验仍计入分母，校正前不舍入。
    ordered = sorted((r for r in rows.values() if r["p_value"] is not None), key=lambda r: r["p_value"])
    q = 1.0
    for rank in range(len(ordered), 0, -1):
        r = ordered[rank-1]
        q = min(q, r["p_value"] * len(rows) / rank)
        r.update(q=q, significant_fdr_05=q < .05)


def policy_event_study(policy, dates, groups, indices):
    benchmarks = {k: "000300" if k == "resource" else "000688" for k in groups}
    positions, excluded, recent, events, missing = [], set(), [], [], []

    def window(i, h):
        start, end = dates[i], dates[i+h]
        result = {}
        for k, prices in groups.items():
            ret = study.buy_and_hold_window_return(prices, start, end)
            ref = study.buy_and_hold_window_return([indices[benchmarks[k]]], start, end)
            car = ret - ref if ret is not None and ref is not None else None
            result[k] = dict(ret_pct=ret, benchmark_pct=ref, car_pct=car)
        return result

    for event in policy["events"]:
        day = event["date"]
        i = study.align_date(day, dates) if day >= dates[0] else None
        if i is not None:
            excluded.update(range(i-5, i+21))
        if event["direction"] != "tighten":
            continue
        if i is None:
            (missing if day < dates[0] else recent).append(dict(event, t0=None, windows={}))
            continue
        positions.append(i)
        elapsed = len(dates)-1-i
        horizons = [5, 20] if elapsed >= 20 else range(1, elapsed+1)
        windows = {f"window_0_{h}": dict(end_date=dates[i+h], engines=window(i, h)) for h in horizons}
        (events if elapsed >= 20 else recent).append(dict(event, t0=dates[i], windows=windows))

    summary = {}
    for h in (5, 20):
        samples = [window(i, h) for i in positions if i+h < len(dates)]
        placebo = [window(i, h) for i in range(len(dates)-h) if i not in excluded]
        rows = {}
        for k in groups:
            values, population = ([w[k]["car_pct"] for w in source if w[k]["car_pct"] is not None]
                                  for source in (samples, placebo))
            rows[k] = dict(benchmark=benchmarks[k], **event_stats(values, population))
        adjust_fdr(rows)
        summary[f"window_0_{h}"] = rows
    small = any(r["n"] < 10 for rows in summary.values() for r in rows.values())
    return dict(asof_date=dates[-1], events=events, recent_events=recent, outside_coverage=missing,
                sample_warning=WARNING if small else None, placebo_sims=1000, seed=42, **summary)


def event_inputs(main, reference, bars, indices, dates, index):
    def prices(series):
        return {b["day"]: b["close"] for b in series if b["volume_hand"] > 0}

    stocks = {c: prices(reference[c]) for c in main if main[c]["engine"] in base.ENGINES}
    groups = {k: [p for c, p in stocks.items() if main[c]["engine"] == k] for k in base.ENGINES}
    groups["semi_equip"] = [prices(series) for series in bars.values()]
    refs = {k: {b["day"]: b["close"] for b in indices[k]} for k in ("000300", "000688")}
    # 主缓存可能滞后。仅为事件窗口续接实有快照，按昨收消除除权跳变。
    calendar = dates.copy()
    equipment_days = set().union(*groups["semi_equip"])
    for item in sorted(index["snapshots"], key=lambda x: x["date"]):
        day = item["date"]
        if day <= dates[-1] or day > index["latest"]:
            continue
        if day not in equipment_days or item["is_intraday"]:
            break
        snap = u5.read(lab.SNAPSHOT_DIR / f"{day}.json")
        rows = snapshot_rows(snap)
        rows.update({r["code"]: r for r in snap["indices"]})
        for code, series in {**stocks, **refs}.items():
            row = rows.get(code)
            if day in series or not row or row["date"] != day or not row.get("prev_close"):
                continue
            if calendar[-1] in series:
                series[day] = series[calendar[-1]] * row["last"] / row["prev_close"]
        calendar.append(day)
    return calendar, groups, refs


def etf_snapshot(meta, series, kc):
    day = series[-1]["day"]
    quote = dict(last=series[-1]["close"], prev_close=series[-2]["close"])
    fields = live.compute_fields(series, quote, int(day[:4]), "etf", kc, meta["code"])
    keys = ("last", "chg_pct", "ytd_pct", "dd_hi52_pct", "regime", "bias_ma20_z", "avg_amount_20d_yi")
    return dict(meta, asof_date=day, **{k: fields[k] for k in keys})


def verdict(strategy, hedge, policy):
    result = base.verdict(strategy, hedge)
    passed = any(row["significant_fdr_05"] for h in (5, 20)
                 for row in policy[f"window_0_{h}"].values())
    label = result["summary_zh"].split("。")[0]
    u5_label = "达标" if result["u5_passed"] else "未达标或样本不足"
    return dict(result, event_any_fdr_passed=passed, recommendation="observation_only",
                summary_zh=f"{label}。训练外 U5 {u5_label}，仅观察，不自动晋升生产。")


def build_report(stocks, etfs, main, policy, data, reference, indices, sims):
    bars = {c: data[c] for c in stocks}
    common = set.intersection(*({b["day"] for b in series} for series in indices.values()))
    for pool in (bars, reference):
        common.intersection_update(b["day"] for series in pool.values() for b in series)
    if len(common) < 80 or (dt.date.fromisoformat(max(common)) -
                            dt.date.fromisoformat(min(common))).days < 3 * 365:
        raise ValueError("两池与三指数公共日 K 覆盖不足三年（含预热）")
    aligned = {c: [b for b in series if b["day"] in common] for c, series in indices.items()}
    dates, panel, idx = lab.precompute_panel(stocks, bars, aligned)
    splits = lab.split_dates(dates)
    splits["out_of_train"] = splits["valid"] + splits["oos"]
    for code, series in bars.items():
        if not any(panel[d].get(code, {}).get("ready") for d in splits["full"]):
            raise ValueError(f"{code} 在公共区间内无可用预热样本")
        for i, b in enumerate(series):
            if b["day"] > dates[-1]:
                panel.setdefault(b["day"], {})[code] = dict(
                    ready=i >= 64, sector=stocks[code]["sector"], amount_yi=lab.estimate_amount_yi(b, code))
    u5.jgg.enrich_jgg_factors(sorted(panel), panel, bars, idx)
    returns = {d: statistics.mean(r["day_ret"] for r in panel[d].values() if u5.tradable(r))
               for d in splits["full"]}
    benchmarks = base.benchmark_returns(main, reference, splits["full"])
    hedge = base.correlation_and_hedge(splits, returns, benchmarks)
    for row in hedge["stress_20d"].values():
        row["semi_equip_mean_pct"] = row.pop("physical_ai_mean_pct")

    rules = u5.read(lab.STATIC_DIR / "alert_rules.json")
    cfg = rules["pools"]["trend_pullback"]
    if (cfg["block_crowded_s4"], cfg["max_sector_crowd_pct_for_s4"], cfg["max_shrink_5_20"]) != (True, 90, 1.25):
        raise ValueError("主升回踩配置与冻结条件不符")
    cfg["allowed_engines"] = ["semi_equip"]  # 仅修改本次读取的内存对象
    orders = u5.signals(dates, panel, idx, rules)
    strategy = base.strategy_audit(splits, panel, orders, rules["market_gate"]["cooldown_days"], sims)
    latest = base.latest_snapshot(stocks, bars, indices["000688"], panel)
    for chain in latest["subchains"]:
        chain["crowd_alert"] = chain["crowd_pct"] >= 90
    latest["etfs"] = [etf_snapshot(r, data[c], indices["000688"]) for c, r in etfs.items()]
    index = u5.read(lab.SNAPSHOT_DIR / "index.json")
    day = index["latest"]
    snap = u5.read(lab.SNAPSHOT_DIR / f"{day}.json")
    scissors = engine_scissors(day, snap, main, latest, bars, policy["upcoming_milestones"])
    events = policy_event_study(policy, *event_inputs(main, reference, bars, indices, dates, index))
    return dict(
        _meta=dict(experiment="EXP-09", state="O", status="shadow_only_not_for_production",
                   recommendation="observation_only", asof_date=dates[-1], latest_date=latest["asof_date"],
                   stocks=len(stocks), etfs=len(etfs), subchains=len(CHAINS), freeze_date=lab.FREEZE_DATE,
                   methodology=[
                       "静态观察池按核心股回放，存在幸存者偏差。主池按快照去重，ETF仅展示。预热65日后按50/25/25切分。",
                       "沿用EXP-08冻结策略，缺历史市值和盈亏过滤，沪深300替代上证，次开成交，买卖成本分别0.13%、0.18%。",
                       "S1止损至少1.5倍ATR，初始风险预算1%，只降仓。分段净值含跨期持仓，随机对照仅计段内完整交易。",
                       "等仓位基准按开盘调仓后仓位乘当日等权收益。随机对照固定持有期，严格胜出计分。",
                       "压力窗口为连续20日复利跌幅至少10%，允许重叠。两组缓冲均值均为正且胜率均超过50%才判缓冲。",
                       "事件从公共首个交易日收盘起算，含预热期。两端有价成分买入持有等权收益减指数收益，按期限跨四组做双侧t检验和BH校正，q<0.05仅标统计结果。",
                       "非事件基线排除全部政策日前5至后20交易日的起点，按事件数有放回抽样，双侧比较偏离均值的幅度。",
                       "主缓存截止后仅事件研究用完整日快照收盘与昨收续接，缺基准时仅列收益。剪刀差取各队最新日，个股20日复利后均算，状态众数并列取低，倒计时按两池较新日。"]),
        segments={k: [ds[0], ds[-1], len(ds)] if ds else None for k, ds in splits.items()},
        correlation_and_hedge=hedge, strategy_audit=strategy, policy_event_study=events,
        engine_scissors=scissors, latest_snapshot=latest, verdict=verdict(strategy, hedge, events))


def encode(report):
    data = json.dumps(report, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
    if len(data) > 180_000:
        raise ValueError("审计报告超过180 KB")
    return data


def run_audit(config, sims, cache_only, refresh):
    stocks, etfs, main, _ = config

    def cached(key):
        return base.check_bars(u5.read(lab.CACHE_DIR / f"{key}.json"), key)

    reference = {c: cached(c) for c in main}
    indices = {c: cached("idx_" + c) for c in base.INDICES}
    codes = list(stocks) + list(etfs)
    with ThreadPoolExecutor(max_workers=3) as pool:
        data = dict(zip(codes, pool.map(lambda c: load_bars(c, cache_only, refresh), codes)))
    report = build_report(*config, data, reference, indices, sims)
    OUT.write_bytes(encode(report))
    print(OUT, report["verdict"]["summary_zh"])


def self_test(config):
    stocks, etfs, main, policy = config
    assert len(policy["events"]) == 8 and len(policy["upcoming_milestones"]) == 2
    assert [lab.exchange_prefix(c) for c in etfs] == ["sz159516", "sh561980"]
    days = [(dt.date(2026, 1, 1) + dt.timedelta(days=i)).isoformat() for i in range(100) if i != 5]
    prices = {d: 100+i for i, d in enumerate(days)}
    flat = dict.fromkeys(days, 100)
    groups = {k: [flat, prices] for k in LABELS}
    events = [dict(date=d, direction="tighten") for d in ("2026-01-06", days[30], days[-4])]
    events.append(dict(date=days[40], direction="ease"))
    result = policy_event_study(dict(events=events), days, groups, {"000688": flat, "000300": prices})
    assert result["events"][0]["t0"] == "2026-01-07" and result["sample_warning"] == WARNING
    assert len(result["recent_events"][0]["windows"]) == 3
    row = result["window_0_5"]["semi_equip"]
    assert row["n"] == 2 and math.isclose(row["mean_car_pct"], 125/105 + 125/130)
    assert row["q"] is not None and row["placebo_p"] is not None
    assert result["window_0_20"]["resource"]["mean_car_pct"] < 0
    assert event_stats([1, 3], [0, 1, 2]) == event_stats([1, 3], [0, 1, 2])
    rows = {k: dict(p_value=p) for k, p in zip(LABELS, [.01, .04, .03, .5])}
    adjust_fdr(rows)
    assert [r["q"] for r in rows.values()] == [.04, .04*4/3, .04*4/3, .5]
    hedge = dict(full=dict(c2c_all=.3), beta_vs_c2c_all=.2, stress_20d={"a": dict(windows=0)})
    strategy = dict(out_of_train=dict(random_stock_percentile=.95, alpha_vs_same_exposure_pct=.1))
    decision = verdict(strategy, hedge, result)
    assert decision["u5_passed"] and decision["recommendation"] == "observation_only"
    assert CACHE != lab.CACHE_DIR
    print("EXP-09 PASS 观察池、ETF、事件对齐、CAR、近期窗口、安慰剂、BH、仅观察")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sims", type=int, default=1000)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--self-test", action="store_true")
    modes.add_argument("--use-cache-only", action="store_true")
    modes.add_argument("--refresh", action="store_true")
    args = parser.parse_args()
    if args.sims < 1:
        parser.error("--sims must be positive")
    try:
        config = inputs()
        if args.self_test:
            self_test(config)
        else:
            run_audit(config, args.sims, args.use_cache_only, args.refresh)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        parser.error(str(exc))
