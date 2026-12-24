#!/usr/bin/env python3
"""EXP-08 具身智能独立影子审计。只读算力池缓存，不触发生产更新。"""
import argparse
import datetime as dt
import json
import math
import statistics
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

if __package__:
    from . import fetch_daily_live as live, verify_signal_efficacy as u5
else:
    import fetch_daily_live as live
    import verify_signal_efficacy as u5

lab = u5.lab
CACHE = lab.ROOT / ".cache" / "quant_lab_physical_ai_ohlcv"
OUT = lab.STATIC_DIR / "physical_ai_audit.json"
ENGINES = ("overseas", "domestic", "resource")
INDICES = ("000300", "000688", "399006")


def check_bars(bars, label):
    if not isinstance(bars, list) or len(bars) < 80:
        raise ValueError(f"{label} 日 K 不足以预热")
    previous = ""
    for b in bars:
        day = dt.date.fromisoformat(b["day"]).isoformat()
        if not math.isfinite(b["volume_hand"]) or b["volume_hand"] < 0:
            raise ValueError(f"{label} 成交量异常 {day}")
        if day <= previous or any(not math.isfinite(b[k]) or b[k] <= 0
                                  for k in ("open", "close", "high", "low")):
            raise ValueError(f"{label} 日期或价格异常 {day}")
        previous = day
    return bars


def physical_bars(code, cache_only):
    path = CACHE / f"{code}.json"
    try:
        return check_bars(u5.read(path), code)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        if cache_only:
            raise ValueError(f"仅缓存模式，缺失或无效 {path}") from exc

    sym = lab.exchange_prefix(code)
    req = urllib.request.Request(lab.QQ_PROXY_800.format(sym=sym),
                                 headers={"User-Agent": lab.UA, "Referer": "https://gu.qq.com/"})
    # lab.DIRECT_OPENER 使用 ProxyHandler({})，不走系统代理。
    for attempt in range(3):
        time.sleep(.2 * 2**attempt)
        try:
            with lab.DIRECT_OPENER.open(req, timeout=15) as response:
                bars = live.parse_tencent_kline_payload(response.read(), sym)
            check_bars(bars, code)
            for bar in bars:
                bar["amount_yi"] = lab.estimate_amount_yi(bar, code)
            break
        except (OSError, ValueError, KeyError, TypeError) as exc:
            if attempt == 2:
                raise ValueError(f"{code} 抓取失败，不写缓存") from exc
    CACHE.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(bars, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    return bars


def benchmark_returns(stocks, bars, dates):
    # 停牌日不参与当日等权，复牌时以前一有效收盘计收益。
    groups = {k: {d: [] for d in dates} for k in (*ENGINES, "c2c_all")}
    for code, series in bars.items():
        engine = stocks[code]["engine"]
        for prev, cur in zip(series, series[1:]):
            d = cur["day"]
            if d in groups["c2c_all"] and cur["volume_hand"] > 0:
                ret = cur["close"] / prev["close"] - 1
                groups["c2c_all"][d].append(ret)
                if engine in ENGINES:
                    groups[engine][d].append(ret)
    return {k: {d: statistics.mean(rs) for d, rs in daily.items()} for k, daily in groups.items()}


def stress(days, physical, benchmark):
    def compound(series, window):
        return math.prod(1 + series[d] for d in window) - 1

    pairs = []
    for end in range(20, len(days) + 1):
        window = days[end-20:end]
        ref = compound(benchmark, window)
        if ref <= -.10 + 1e-12:
            pairs.append((compound(physical, window), ref))
    n = len(pairs)
    return dict(windows=n,
                physical_ai_mean_pct=100 * statistics.mean(x for x, _ in pairs) if n else None,
                benchmark_mean_pct=100 * statistics.mean(y for _, y in pairs) if n else None,
                hedge_spread_pct=100 * statistics.mean(x-y for x, y in pairs) if n else None,
                positive_buffer_win_rate_pct=100 * sum(x > y for x, y in pairs)/n if n else None)


def correlation_and_hedge(splits, physical, benchmarks):
    result = {}
    for key in ("full", "out_of_train", "post_freeze"):
        days = splits[key]
        xs = [physical[d] for d in days]
        result[key] = {k: lab.pearson(xs, [series[d] for d in days])
                       for k, series in benchmarks.items()}
    days = splits["full"]
    result["stress_20d"] = {k: stress(days, physical, benchmarks[k]) for k in ("c2c_all", "overseas")}
    ref = [benchmarks["c2c_all"][d] for d in days]
    corr = result["full"]["c2c_all"]
    result["beta_vs_c2c_all"] = (corr * statistics.stdev(physical[d] for d in days)
                                 / statistics.stdev(ref) if corr is not None else None)
    return result


def strategy_audit(splits, panel, orders, cooldown, sims):
    days = splits["full"]
    frozen = u5.simulate(days, panel, orders, cooldown)
    shadow = u5.simulate(days, panel, orders, cooldown, shadow=True)
    eligible = {d: sorted(c for c, r in panel[d].items() if u5.tradable(r)) for d in days}
    result = dict(sims=sims, seed=u5.SEED, frozen_open_positions=frozen["open_positions"],
                  s1_open_positions=shadow["open_positions"])
    for key in u5.SEGMENTS:
        scope = splits[key]
        trades = u5.completed(frozen, scope)
        same = u5.same_exposure_benchmark(scope, panel, frozen)
        stock = u5.random_stock_mc(trades, panel, eligible, sims)
        timing = u5.random_timing_mc(trades, panel, scope, sims)
        result[key] = dict(frozen=u5.summary(frozen, scope), s1=u5.summary(shadow, scope),
                           same_exposure_pool=same["pool"],
                           alpha_vs_same_exposure_pct=same["alpha_vs_same_exposure_pct"],
                           random_stock_percentile=stock.pop("percentile"),
                           random_timing_percentile=timing.pop("timing_percentile"),
                           random_stock_mc=stock, random_timing_mc=timing)
    return result


def verdict(strategy, hedge):
    test = strategy["out_of_train"]
    rank = test["random_stock_percentile"]
    passed = rank is not None and rank >= .95 and test["alpha_vs_same_exposure_pct"] > 0
    windows = list(hedge["stress_20d"].values())
    value, label = "neutral", "压力样本不足或两组证据不一致，缓冲作用未确认"
    corr, beta = hedge["full"]["c2c_all"], hedge["beta_vs_c2c_all"]
    if all(w["windows"] and w["hedge_spread_pct"] > 0 and w["positive_buffer_win_rate_pct"] > 50
           for w in windows):
        value = "positive_buffer"
        label = "两组压力窗口均有相对缓冲"
        if corr is not None and corr < .5:
            label += "，呈低相关轮动缓冲特征"
    elif all(w["windows"] and w["hedge_spread_pct"] < 0 and w["positive_buffer_win_rate_pct"] < 50
             for w in windows):
        value = "amplifies_drawdown"
        label = "两组压力窗口均放大跌幅"
        if beta is not None and beta > 1 and corr >= .5:
            label += "，呈高Beta共振放大特征"
    return dict(u5_passed=passed, hedge_value=value,
                recommendation="candidate_for_v39_review" if passed else "observation_only",
                summary_zh=label + ("。训练外 U5 达标，仅供 V3.9 复核。" if passed else
                                    "。训练外 U5 未达标或缺少完整交易，仅观察。"))


def latest_snapshot(stocks, bars, kc, panel):
    rows, chains = [], []
    for code, meta in stocks.items():
        series = bars[code]
        day = series[-1]["day"]
        quote = dict(last=series[-1]["close"], prev_close=series[-2]["close"])
        fields = live.compute_fields(series, quote, int(day[:4]), "stock", kc, code)
        keys = ("last", "chg_pct", "ytd_pct", "dd_hi52_pct", "regime", "bias_ma20_z",
                "shrink_5_20", "avg_amount_20d_yi")
        rows.append(dict(code=code, name=meta["name"], subchain=meta["sector"], asof_date=day,
                         **{k: fields[k] for k in keys}))
    for sector in dict.fromkeys(r["subchain"] for r in rows):
        members = [r for r in rows if r["subchain"] == sector]
        day = max(r["asof_date"] for r in members)
        active = [r for r in members if r["asof_date"] == day]
        states = [r["regime"] for r in active]
        shares = {s: 100 * states.count(s)/len(states) for s in ("S2", "S3", "S4")}
        chains.append(dict(subchain=sector, count=len(members), asof_date=day, active_count=len(active),
                           avg_chg_pct=statistics.mean(r["chg_pct"] for r in active),
                           regime_share_pct=shares, s2_s3_s4_pct=sum(shares.values()),
                           regime=min(statistics.multimode(states)),
                           crowd_pct=panel[day][active[0]["code"]]["sector_crowd_pct"]))
    return dict(asof_date=max(r["asof_date"] for r in rows), stocks=rows, subchains=chains)


def build_report(stocks, bars, main, reference, indices, rules, sims):
    common = set.intersection(*({b["day"] for b in series} for series in indices.values()))
    # 保留停牌缺口，不把缺失的个股日 K 补成可成交数据。
    pools = (bars, reference)
    for pool in pools:
        common.intersection_update(b["day"] for series in pool.values() for b in series)
    if len(common) < 80 or (dt.date.fromisoformat(max(common)) -
                            dt.date.fromisoformat(min(common))).days < 3 * 365:
        raise ValueError("两池与三指数公共日 K 覆盖不足三年（含预热）")
    aligned = {c: [b for b in series if b["day"] in common] for c, series in indices.items()}
    dates, panel, idx = lab.precompute_panel(stocks, bars, aligned)
    splits = lab.split_dates(dates)
    splits["out_of_train"] = splits["valid"] + splits["oos"]

    # 补充基准截止日之后的观察行，仅参与快照拥挤度，不进入信号与回测。
    for code, series in bars.items():
        if not any(code in panel[d] and panel[d][code]["ready"] for d in splits["full"]):
            raise ValueError(f"{code} 在公共区间内无可用预热样本")
        for i, b in enumerate(series):
            if b["day"] > dates[-1]:
                panel.setdefault(b["day"], {})[code] = dict(
                    ready=i >= 64, sector=stocks[code]["sector"], amount_yi=lab.estimate_amount_yi(b, code))
    u5.jgg.enrich_jgg_factors(sorted(panel), panel, bars, idx)
    physical = {d: statistics.mean(r["day_ret"] for r in panel[d].values() if u5.tradable(r))
                for d in splits["full"]}
    benchmarks = benchmark_returns(main, reference, splits["full"])
    hedge = correlation_and_hedge(splits, physical, benchmarks)

    # 只替换内存副本的引擎准入，其余门槛沿用冻结策略。
    cfg = rules["pools"]["trend_pullback"]
    if (cfg["block_crowded_s4"], cfg["max_sector_crowd_pct_for_s4"], cfg["max_shrink_5_20"]) != (True, 90, 1.25):
        raise ValueError("主升回踩配置与冻结条件不符")
    local_rules = dict(rules, pools=dict(rules["pools"], trend_pullback=dict(cfg, allowed_engines=["physical_ai"])))
    orders = u5.signals(dates, panel, idx, local_rules)
    strategy = strategy_audit(splits, panel, orders, rules["market_gate"]["cooldown_days"], sims)
    return dict(
        _meta=dict(experiment="EXP-08", state="O", status="shadow_only_not_for_production",
                   asof_date=dates[-1], freeze_date=lab.FREEZE_DATE, stocks=len(stocks), c2c_stocks=len(main),
                   methodology=[
                       "静态观察池视作 core，六子链独立计算拥挤度。前65日预热，按50/25/25切分。",
                       "V3.8-Frozen 日K回放缺历史市值和盈亏过滤，沪深300替代上证。次开买卖，买卖成本分别0.13%、0.18%。",
                       "S1 止损距离至少1.5倍ATR，初始风险预算1%，只降仓。分段净值含跨期持仓，随机对照仅计段内完整交易。",
                       "等仓位基准按开盘调仓后仓位乘当日等权收益。随机对照固定实际持有期，严格胜出计分，分位不代表显著性。",
                       "两组压力均按连续20个日收益复利≤-10%筛选，窗口可重叠。两组均值差及胜率同向超过0和50%才判缓冲，反向则判放大。低相关阈值0.5，高Beta阈值1。",
                       "快照沿用日更字段，子链只聚合该链最新日有行情的成员，状态取众数，并列取较低编号。"]),
        segments={k: [ds[0], ds[-1], len(ds)] if ds else None for k, ds in splits.items()},
        correlation_and_hedge=hedge, strategy_audit=strategy, verdict=verdict(strategy, hedge),
        latest_snapshot=latest_snapshot(stocks, bars, indices["000688"], panel))


def run_audit(sims, cache_only):
    universe = u5.read(lab.STATIC_DIR / "physical_ai_universe.json")
    stocks = {r["code"]: dict(r, sector=r["subchain"], engine="physical_ai", tier="core")
              for r in universe["stocks"]}
    main, tags = lab.load_universe()
    if (len(stocks), len(universe["stocks"]), len(main), len(tags)) != (28, 28, 116, 157):
        raise ValueError("请核查独立池、主池和标签宇宙数量")
    if stocks.keys() & (main.keys() | tags.keys()) or len(set(universe["subchains"])) != 6 or (
            {r["sector"] for r in stocks.values()} != set(universe["subchains"])):
        raise ValueError("观察池重叠或子链配置错误")

    def cached(key):
        return check_bars(u5.read(lab.CACHE_DIR / f"{key}.json"), key)

    reference = {c: cached(c) for c in main}
    indices = {c: cached("idx_" + c) for c in INDICES}
    rules = u5.read(lab.STATIC_DIR / "alert_rules.json")
    with ThreadPoolExecutor(max_workers=3) as pool:
        bars = dict(zip(stocks, pool.map(lambda c: physical_bars(c, cache_only), stocks)))
    report = build_report(stocks, bars, main, reference, indices, rules, sims)
    data = json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2).encode("utf-8")
    if len(data) > 150_000:
        raise ValueError("审计报告超过150 KB")
    OUT.write_bytes(data)
    print(OUT, report["verdict"]["summary_zh"])


def self_test():
    days = [(dt.date(2026, 9, 1) + dt.timedelta(days=i)).isoformat() for i in range(30)]
    splits = dict(full=days, out_of_train=days[15:], oos=days[22:], post_freeze=days[3:])
    ref = {d: -.008 + .001*(i % 3) for i, d in enumerate(days)}
    benchmarks = {k: ref for k in (*ENGINES, "c2c_all")}
    benchmarks["resource"] = {d: -x for d, x in ref.items()}
    hedge = correlation_and_hedge(splits, {d: -.1*x for d, x in ref.items()}, benchmarks)
    assert math.isclose(hedge["full"]["resource"], 1)
    assert math.isclose(hedge["out_of_train"]["overseas"], -1)
    w = hedge["stress_20d"]["c2c_all"]
    assert w["windows"] == 11 and w["positive_buffer_win_rate_pct"] == 100 and w["hedge_spread_pct"] > 10
    assert stress(days[:19], ref, ref)["hedge_spread_pct"] is None
    assert stress(days[:20], ref, ref)["windows"] == 1
    assert stress(days, ref, {d: 0 for d in days})["windows"] == 0
    bar = dict(close=10, volume_hand=10_000_000)
    assert [lab.estimate_amount_yi(bar, code) for code in ("688017", "689009", "601689")] == [1, 1, 100]

    # 30日不足65日预热，直接注入已确认状态和收盘指令，覆盖真实成交和两类随机抽样。
    codes = [f"60000{i}" for i in range(6)]
    panel = {d: {c: dict(code=c, open=100, close=100, amount_yi=2, day_ret=0,
                         open_ret=0, regime="S4", ma20=99, atr14_pct=5) for c in codes} for d in days}
    c = codes[0]
    panel[days[1]][c].update(close=98, day_ret=-.02)
    panel[days[2]][c].update(open=106, close=106, day_ret=106/98-1, open_ret=106/98-1)
    panel[days[3]][c].update(close=96, day_ret=96/106-1)
    panel[days[4]][c].update(open=86.4, open_ret=-.10)
    panel[days[1]][codes[1]].update(open=110, open_ret=.10)
    orders = {d: (1, {}) for d in days}
    orders[days[0]] = (1, {c: .2, codes[1]: .2})
    result = strategy_audit(splits, panel, orders, 3, 1000)
    full = result["full"]
    assert full["frozen"]["trades"] == full["s1"]["trades"] == 1
    assert math.isclose(full["random_stock_mc"]["real_mean_ret_pct"], 100*(1.06*.9982/1.0013-1))
    assert full["alpha_vs_same_exposure_pct"] > 0 and full["s1"]["total_ret_pct"] < 0
    assert .74 < full["random_stock_percentile"] < .86 and .88 < full["random_timing_percentile"] < .97
    assert u5.simulate(days, panel, orders, 3, True)["trades"][0]["exit_date"] == days[5]
    assert not verdict(result, hedge)["u5_passed"]
    test = result["out_of_train"]
    test.update(random_stock_percentile=.95, alpha_vs_same_exposure_pct=.01)
    assert verdict(result, hedge)["u5_passed"] and verdict(result, hedge)["hedge_value"] == "positive_buffer"
    test.update(alpha_vs_same_exposure_pct=0)
    assert not verdict(result, hedge)["u5_passed"]
    test.update(random_stock_percentile=.949, alpha_vs_same_exposure_pct=1)
    amp = correlation_and_hedge(splits, {d: 2*x for d, x in ref.items()}, benchmarks)
    assert verdict(result, amp)["recommendation"] == "observation_only"
    assert verdict(result, amp)["hedge_value"] == "amplifies_drawdown"
    print("EXP-08 PASS 30 days × 6 stocks, correlation, stress, frozen/S1, U5, verdict")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--sims", type=int, default=1000)
    parser.add_argument("--use-cache-only", action="store_true")
    args = parser.parse_args()
    if args.sims < 1:
        parser.error("--sims must be positive")
    if args.self_test:
        self_test()
    else:
        try:
            run_audit(args.sims, args.use_cache_only)
        except (OSError, ValueError) as exc:
            parser.error(str(exc))
