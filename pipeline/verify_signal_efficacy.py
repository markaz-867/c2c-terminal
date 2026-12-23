#!/usr/bin/env python3
"""U5/U6 offline audit. Never invoke the quant lab's network fallback."""
import argparse
import datetime as dt
import json
import math
import random
import statistics
from collections import Counter, defaultdict, deque

if __package__:
    from . import quant_backtest as lab, exp05_jgg_factors as jgg, screen_alerts as alerts
else:
    import quant_backtest as lab
    import exp05_jgg_factors as jgg
    import screen_alerts as alerts

OUT = lab.STATIC_DIR / "signal_efficacy_audit.json"
SEED = 42
SEGMENTS = ("full", "out_of_train", "oos", "post_freeze")


def tradable(row):
    return bool(row and row["open"] > 0 and row["amount_yi"] > 0)


def executable(row, buy):
    if not tradable(row):
        return False
    limit = lab.limit_pct_for_code(row["code"])
    return row["open_ret"] < limit if buy else row["open_ret"] > -limit


def net(entry, exit_price):
    return exit_price * (1 - lab.SELL_COST) / (entry * (1 + lab.BUY_COST)) - 1


def signals(dates, panel, indices, rules):
    """Apply price/volume-observable production filters at each close."""
    cfg, gate = rules["pools"]["trend_pullback"], rules["market_gate"]
    history = defaultdict(lambda: deque(maxlen=20))
    orders = {}
    for day in dates:
        rows = panel[day]
        for code, row in rows.items():
            history[code].append(row["day_ret"])
        universe = [r for r in rows.values() if r["ready"] and r["engine"] in cfg["allowed_engines"]
                    and r["regime"] in cfg["allowed_regimes"]]
        ranked = []
        for r in universe:
            if (not tradable(r) or r["tier"] not in cfg["tiers"]
                    or (r["avg_amount_20d_yi"] or 0) < cfg["min_amount_20d_yi"]
                    or r["bias_ma20_z"] is None or r["bias_ma20_z"] > cfg["max_bias_ma20_z"]
                    or (r["shrink_5_20"] is not None and r["shrink_5_20"] > cfg["max_shrink_5_20"])
                    or (cfg["block_crowded_s4"] and r["regime"] == "S4"
                        and (r["sector_crowd_pct"] or 0) >= cfg["max_sector_crowd_pct_for_s4"])):
                continue
            score = alerts.trend_pullback_score(r, universe)
            if score >= cfg["min_tp_score"]:
                ranked.append((-score, r["code"]))
        picked, counts = {}, Counter()
        for _, code in sorted(ranked):
            r = rows[code]
            if counts[r["sector"]] >= gate["max_per_sector"]:
                continue
            if any((lab.pearson(list(history[code]), list(history[c])) or 0)
                   > gate["max_corr_with_picked"] for c in picked):
                continue
            picked[code] = 1 / max(r["atr14_pct"] or 3.5, 1.5)
            counts[r["sector"]] += 1
            if len(picked) >= gate["max_total_new_alerts"]:
                break
        index_rows = [dict(series[day], code="000001" if code == "000300" else code)
                      for code, series in indices.items() if day in series]
        gross = alerts.evaluate_market_gate({"indices": index_rows}, rules)["gross_cap"]
        orders[day] = (gross, {
            c: round(min(20, inv / sum(picked.values()) * gross * 100 *
                         (0.75 if (rows[c]["sector_crowd_pct"] or 0) >= 90 else 1)), 1) / 100
            for c, inv in picked.items()})
    return orders


def stop_price(row, position, shadow):
    spec = alerts.build_invalidation_spec(dict(row, atr14_pct=position["atr"]),
                                          position["regime"], position["entry_open"], position["peak"])
    stop = spec["primary_stop_price"]
    if shadow:
        # Trail the minimum distance from the highest closing price since entry.
        stop = min(stop, position["peak"] * (1 - 1.5 * position["atr"] / 100))
    return stop


def simulate(dates, panel, orders, cooldown, shadow=False):
    cash = previous = 1.0
    book, last_exit, returns, exposure, trades = {}, {}, {}, {}, []
    for i, day in enumerate(dates):
        rows = panel[day]
        for c, p in list(book.items()):
            r = rows.get(c)
            if p["pending"] and i > p["start"] and executable(r, False):
                cash += p["shares"] * r["open"] * (1 - lab.SELL_COST)
                trades.append(dict(code=c, signal_date=p["signal_date"], entry_date=dates[p["start"]],
                                   exit_date=day, entry_open=p["entry_open"], exit_open=r["open"],
                                   net_return=net(p["entry_open"], r["open"]), hold_days=i-p["start"]))
                last_exit[c] = dt.date.fromisoformat(day)
                del book[c]
        invested = sum(p["shares"] * (rows[c]["open"] if tradable(rows.get(c)) else p["last"])
                       for c, p in book.items())
        equity = cash + invested
        if i:
            signal = dates[i-1]
            gross, targets = orders[signal]
            for c, weight in targets.items():
                if c in book or not executable(rows.get(c), True):
                    continue
                if c in last_exit and (dt.date.fromisoformat(signal) - last_exit[c]).days <= cooldown:
                    continue
                src, price = panel[signal][c], rows[c]["open"]
                p = dict(start=i, entry_open=price, signal_date=signal, regime=src["regime"],
                         atr=src["atr14_pct"], peak=price, last=price, pending=False)
                if shadow:
                    distance = 1 - stop_price(src, p, True) / price
                    weight = min(weight, 0.01 / distance) if distance > 0 else 0
                size = min(equity * weight, equity * gross - invested, cash / (1 + lab.BUY_COST))
                if size <= 1e-10:
                    continue
                cash -= size * (1 + lab.BUY_COST)
                invested += size
                book[c] = dict(p, shares=size / price)
        exposure[day] = invested / (cash + invested)
        nav = cash
        for c, p in book.items():
            r = rows.get(c)
            if tradable(r):
                p["last"] = r["close"]
                p["peak"] = max(p["peak"], r["close"])
                p["pending"] |= r["regime"] == "S0" or r["close"] < stop_price(r, p, shadow)
            nav += p["shares"] * p["last"]
        returns[day] = nav / previous - 1
        previous = nav
    return dict(returns=returns, daily_exposure=exposure, trades=trades, open_positions=len(book))


def metrics(returns):
    nav = peak = 1.0
    dd = 0.0
    for x in returns:
        nav *= 1 + x
        peak = max(nav, peak)
        dd = min(dd, nav / peak - 1)
    vol = statistics.stdev(returns) * math.sqrt(252) if len(returns) > 1 else 0
    return dict(total_ret_pct=100*(nav-1), max_dd_pct=100*dd, vol_ann_pct=100*vol,
                sharpe=statistics.mean(returns)*252/vol if vol else None)


def same_exposure_benchmark(days, panel, run):
    daily = []
    for d in days:
        rs = [r["day_ret"] for r in panel[d].values() if tradable(r)]
        daily.append(run["daily_exposure"][d] * (sum(rs)/len(rs) if rs else 0))
    strategy = metrics([run["returns"][d] for d in days])
    pool = metrics(daily)
    return dict(strategy=strategy, pool=pool,
                alpha_vs_same_exposure_pct=strategy["total_ret_pct"] - pool["total_ret_pct"])


def monte_carlo(trades, choices, sims, key):
    if not trades:
        return dict(real_mean_ret_pct=None, sim_mean_pct=None, sim_p95_pct=None, **{key: None})
    if any(not values for values in choices):
        raise ValueError("缺少同条件可成交对照，禁止丢弃交易")
    rng = random.Random(SEED)
    n = len(trades)
    real = sum(t["net_return"] for t in trades) * 100 / n
    simulated = sorted(sum(rng.choice(values) for values in choices)*100/n for _ in range(sims))
    return dict(real_mean_ret_pct=real, sim_mean_pct=statistics.mean(simulated),
                sim_p95_pct=simulated[math.ceil(.95*sims)-1],
                **{key: sum(v < real for v in simulated)/sims})


def random_stock_mc(trades, panel, eligible, sims):
    choices = []
    for t in trades:
        a, b = panel[t["entry_date"]], panel[t["exit_date"]]
        choices.append([net(a[c]["open"], b[c]["open"]) for c in eligible[t["signal_date"]]
                        if executable(a.get(c), True) and executable(b.get(c), False)])
    return monte_carlo(trades, choices, sims, "percentile")


def random_timing_mc(trades, panel, days, sims):
    windows = {}
    choices = []
    for t in trades:
        c, h = t["code"], t["hold_days"]
        if (c, h) not in windows:
            pairs = ((panel[d].get(c), panel[days[i+h]].get(c)) for i, d in enumerate(days[:-h]))
            windows[c, h] = [net(a["open"], b["open"]) for a, b in pairs
                             if executable(a, True) and executable(b, False)]
        choices.append(windows[c, h])
    return monte_carlo(trades, choices, sims, "timing_percentile")


def completed(run, days):
    scope = set(days)
    return [t for t in run["trades"] if t["signal_date"] in scope and t["exit_date"] in scope]


def summary(run, days):
    trades = completed(run, days)
    return dict(metrics([run["returns"][d] for d in days]), trades=len(trades),
                win_rate_pct=100*sum(t["net_return"] > 0 for t in trades)/len(trades) if trades else None)


def audit(stocks, bars, indices, rules, sims):
    dates, panel, idx = lab.precompute_panel(stocks, bars, indices)
    jgg.enrich_jgg_factors(dates, panel, bars, idx)
    splits = lab.split_dates(dates)
    splits["out_of_train"] = splits["valid"] + splits["oos"]
    orders = signals(dates, panel, idx, rules)
    args = splits["full"], panel, orders, rules["market_gate"]["cooldown_days"]
    base, shadow = simulate(*args), simulate(*args, shadow=True)
    eligible = {d: sorted(c for c, r in panel[d].items() if tradable(r)) for d in dates}
    result = dict(stocks=len(stocks), daily_exposure=base["daily_exposure"], trades=base["trades"],
                  open_positions=base["open_positions"])
    comparison = {}
    for key in SEGMENTS:
        days = splits[key]
        trades = completed(base, days)
        benchmark = same_exposure_benchmark(days, panel, base)
        result[key] = dict(n_trades=len(trades), same_exposure_benchmark=benchmark,
                           alpha_vs_same_exposure_pct=benchmark["alpha_vs_same_exposure_pct"],
                           random_stock_mc=random_stock_mc(trades, panel, eligible, sims),
                           random_timing_mc=random_timing_mc(trades, panel, days, sims))
        comparison[key] = dict(frozen=summary(base, days), s1=summary(shadow, days))
    return result, comparison, {k: [ds[0], ds[-1], len(ds)] if ds else None for k, ds in splits.items()}


def u5_verdict(c2c, peer):
    a, b = c2c["out_of_train"], peer["out_of_train"]
    primary = (a["random_stock_mc"]["percentile"] or 0) >= .95
    passed = primary and (b["alpha_vs_same_exposure_pct"] > 0 or
                          (b["random_stock_mc"]["percentile"] or 0) >= .5)
    if not primary:
        text = "选股/择时尚未跨过 95% 随机门槛，当前应保持轻仓观察与研究为主。"
    elif not passed:
        text = "C2C 训练外选股达到 95% 门槛，但同行对照未通过，保持轻仓观察。"
    else:
        text = "训练外选股与同行复核通过。择时单独报告，不能据此调整实盘参数。"
    return dict(passed=passed, verdict_text=text)


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def run_audit(sims):
    stocks, _ = lab.load_universe()
    peers, controls = jgg.load_control_pool_cached(set(stocks))
    if (len(stocks), len(peers)) != (116, 117):
        raise ValueError("本地双池不完整，需 116 + 117 只")
    bars = {c: read(lab.CACHE_DIR / f"{c}.json") for c in stocks}
    indices = {c: read(lab.CACHE_DIR / f"idx_{c}.json") for c in ("000300", "000688", "399006")}
    rules = read(lab.STATIC_DIR / "alert_rules.json")
    cfg = rules["pools"]["trend_pullback"]
    if (cfg["block_crowded_s4"], cfg["max_sector_crowd_pct_for_s4"], cfg["max_shrink_5_20"]) != (True, 90, 1.25):
        raise ValueError("生产参数与 V3.6 冻结条件不符")
    if any(len(series) < 80 for series in [*bars.values(), *indices.values()]):
        raise ValueError("本地行情不足以预热面板")
    report = dict(sims=sims, seed=SEED, freeze_date=lab.FREEZE_DATE,
                  baseline="V3.6 trend_pullback / V3.8-Frozen OHLCV replay",
                  methodology=[
                      "V3.6 主升回踩日筛，V3.8 收盘失效、次开成交。历史市值与盈亏缺失，未过滤；沪深300代上证。静态池及同行代理分组存在偏差。",
                      "仓位为开盘成交后市值占比。仅新买受总仓上限约束，持仓至失效，停牌沿用上次估值。等仓位池按当日可交易股收盘日收益等权，不扣费。",
                      "区间净值含跨期持仓，逐笔仅计信号至退出均在段内的平仓交易。净收益为小数，买卖费率分别为0.13%和0.18%。",
                      "随机池取信号日有成交的全池，两个实验都要求两端可成交。独立有放回抽样，严格胜出计分，分位不是显著性检验。",
                      "持有期由真实退出决定，随机对照未重演止损路径。交易可重叠且逐笔等权，不能视为独立实盘样本。Sharpe按日均收益除以日标准差乘根号252。",
                      "S1 以入场后最高收盘价（含买入开盘价）为锚，止损至少留1.5倍信号日ATR百分比，初始风险预算1%，只降不增。"],
                  shadow_experiments=dict(status="shadow_only_not_for_production"))
    for k, pool, data in (("c2c", stocks, bars), ("peer", peers, controls)):
        report[k], report["shadow_experiments"][k], report["splits"] = audit(pool, data, indices, rules, sims)
    report["u5_verdict"] = u5_verdict(report["c2c"], report["peer"])
    recent = report["c2c"]["post_freeze"]
    rank = recent["random_stock_mc"]["percentile"]
    if rank is None:
        report["u5_verdict"]["verdict_text"] += "冻结后暂无完整 C2C 交易。"
    elif rank < .95:
        report["u5_verdict"]["verdict_text"] += (
            f"冻结后 C2C 仅 {recent['n_trades']} 笔完整交易，选股分位 {rank:.1%}，未达 95%。")
    OUT.write_text(json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2)+"\n", encoding="utf-8")
    print(OUT, report["u5_verdict"])


def self_test():
    days = [(dt.date(2025, 1, 6) + dt.timedelta(days=i)).isoformat()
            for i in range(42) if i % 7 < 5]
    codes = [f"60000{i}" for i in range(6)]
    c = codes[0]
    panel = {d: {k: dict(code=k, open=100, close=100, amount_yi=1, day_ret=0,
                         open_ret=0, regime="S4", ma20=99, atr14_pct=5)
                 for k in codes} for d in days}
    panel[days[1]][c].update(close=98, day_ret=-.02)
    panel[days[2]][c].update(open=106, close=106, day_ret=106/98-1, open_ret=106/98-1)
    panel[days[3]][c].update(open=100, close=96, day_ret=96/106-1)
    panel[days[4]][c].update(open=86.4, open_ret=-.10)
    panel[days[1]][codes[1]].update(open=110, open_ret=.10)
    orders = {d: (1, {}) for d in days}
    orders[days[0]] = (1, {c: .2, codes[1]: .2})
    base = simulate(days, panel, orders, 3)
    shadow = simulate(days, panel, orders, 3, True)
    assert len(base["trades"]) == len(shadow["trades"]) == 1
    trade = base["trades"][0]
    assert trade["hold_days"] == 1 and math.isclose(trade["net_return"], 1.06*.9982/1.0013-1)
    assert shadow["trades"][0]["exit_date"] == days[5]
    assert math.isclose(shadow["daily_exposure"][days[1]], (1/7.5)/(1-lab.BUY_COST/7.5))
    benchmark = same_exposure_benchmark(days, panel, base)
    assert math.isclose(benchmark["pool"]["total_ret_pct"], -.02/6*.2/(1-.2*lab.BUY_COST)*100)
    assert benchmark["alpha_vs_same_exposure_pct"] > 0
    stock = random_stock_mc([trade], panel, {days[0]: codes}, 1000)
    timing = random_timing_mc([trade], panel, days, 1000)
    assert .74 < stock["percentile"] < .86 and stock["sim_p95_pct"] == stock["real_mean_ret_pct"]
    assert .88 < timing["timing_percentile"] < .97
    assert random_timing_mc([trade], panel, days[1:3], 100)["timing_percentile"] == 0
    assert not completed(base, days[1:])
    def sample(rank, alpha):
        return {"out_of_train": dict(random_stock_mc=dict(percentile=rank), alpha_vs_same_exposure_pct=alpha)}
    assert u5_verdict(sample(.95, 0), sample(.5, 0))["passed"]
    assert u5_verdict(sample(.95, 0), sample(.49, .001))["passed"]
    assert not u5_verdict(sample(.949, 1), sample(1, 1))["passed"]
    assert not u5_verdict(sample(1, 1), sample(.49, 0))["passed"]
    print("PASS 30 days × 6 stocks: execution, exposure, stock MC, timing MC, S1, verdict")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sims", type=int, default=1000)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.sims < 1:
        parser.error("--sims must be positive")
    if args.self_test:
        self_test()
    else:
        run_audit(args.sims)
