"""EXP-10: paired, cache-only benchmarks. No production orders or ledger writes."""
import argparse
import datetime as dt
import json
import math
import statistics as stats
from collections import defaultdict, deque

if __package__:
    from . import verify_signal_efficacy as u5
else:
    import verify_signal_efficacy as u5

lab = u5.lab
OUT = lab.STATIC_DIR / "simple_benchmark_audit.json"
LABELS = ("<-15%", "-15%~-5%", "-5%~0%", "0%~+10%", "+10%~+30%", ">+30%")


def frozen(days, panel, orders, cooldown):
    """Replay U5 fills for notional accounting, including still-open entries."""
    run = u5.simulate(days, panel, orders, cooldown)
    exits = defaultdict(list)
    for trade in run["trades"]:
        exits[trade["exit_date"]].append(trade["code"])
    cash = nav = 1.
    shares, last, sold, flows = {}, {}, {}, {}
    for i, day in enumerate(days):
        rows = panel[day]
        buy = sell = 0.
        for c in exits[day]:
            amount = shares.pop(c) * rows[c]["open"]
            cash += amount * (1 - lab.SELL_COST)
            sell += amount
            sold[c] = dt.date.fromisoformat(day)
        invested = sum(q * (rows[c]["open"] if u5.tradable(rows.get(c)) else last[c])
                       for c, q in shares.items())
        equity = cash + invested
        if i:
            signal = days[i-1]
            cap, weights = orders[signal]
            for c, w in weights.items():
                if c in shares or not u5.executable(rows.get(c), True):
                    continue
                if c in sold and (dt.date.fromisoformat(signal) - sold[c]).days <= cooldown:
                    continue
                amount = min(equity*w, equity*cap-invested, cash/(1+lab.BUY_COST))
                if amount > 1e-10:
                    shares[c] = amount / rows[c]["open"]
                    cash -= amount * (1+lab.BUY_COST)
                    invested += amount
                    buy += amount
        for c in shares:
            if u5.tradable(rows.get(c)):
                last[c] = rows[c]["close"]
        flows[day] = buy, sell, nav
        nav *= 1 + run["returns"][day]
        if not math.isclose(nav, cash + sum(q*last[c] for c, q in shares.items()), rel_tol=1e-10):
            raise ValueError("U5 fill mismatch " + day)
    return dict(run, flows=flows)


def benchmark(days, panel, orders, strategy):
    """One round trip per continuous holding. Partial fills accumulate in its cash flows."""
    hold = strategy == "equal_weight"
    cash = nav = 1.
    book, last, returns, flows, trades = {}, {}, {}, {}, []
    pending = set()
    for i, day in enumerate(days):
        rows = panel[day]
        buy = sell = 0.
        if i and (not hold or i == 1):
            signal = days[i-1]
            prev = panel[signal]
            cap = orders[signal][0] if strategy == "ma60_gated" else 1.
            wanted = set(book)
            for c, r in prev.items():
                if not u5.tradable(r):
                    continue
                if hold:
                    wanted.add(c)
                elif r["ma60"] is not None:
                    if r["close"] < r["ma60"] and c in book:
                        pending.add(c)
                    elif r["close"] > r["ma60"] and r["ma60_slope_pct"] is not None and r["ma60_slope_pct"] >= 0:
                        wanted.add(c)
            wanted -= pending
            values = {c: p["qty"] * (rows[c]["open"] if u5.tradable(rows.get(c)) else last[c])
                      for c, p in book.items()}
            equity = cash + sum(values.values())
            locked = {c for c in book if not u5.executable(rows.get(c), False)}
            active = sorted(wanted - locked)
            fixed = sum(values[c] for c in sorted(locked))
            # Solve equal weights against post-fee equity, reserving locked positions.
            net = equity
            for _ in range(6):
                target = min(net*(1 if hold else .2), max(0., net*cap-fixed)/max(1, len(active)))
                reductions = {c: max(0., v-(target if c in wanted else 0.))
                              for c, v in values.items() if c not in locked}
                additions = {c: max(0., target-values.get(c, 0.)) for c in active
                             if u5.executable(rows.get(c), True)}
                net = equity - sum(reductions.values())*lab.SELL_COST - sum(additions.values())*lab.BUY_COST
            for c, amount in reductions.items():
                if amount <= 1e-12:
                    continue
                p = book[c]
                proceeds = amount*(1-lab.SELL_COST)
                cash += proceeds
                sell += amount
                p["proceeds"] += proceeds
                p["qty"] -= amount/rows[c]["open"]
                if values[c]-amount <= 1e-12:
                    trades.append(dict(signal_date=p["signal"], exit_date=day, hold_days=i-p["start"],
                                       net_return=p["proceeds"]/p["paid"]-1))
                    del book[c]
                    pending.discard(c)
            for c, amount in additions.items():
                if amount <= 1e-12:
                    continue
                p = book.setdefault(c, dict(signal=signal, start=i, qty=0., paid=0., proceeds=0.))
                p["qty"] += amount/rows[c]["open"]
                p["paid"] += amount*(1+lab.BUY_COST)
                cash -= amount*(1+lab.BUY_COST)
                buy += amount
            if cash < -1e-9:
                raise ValueError("negative cash " + day)
        for c in book:
            if u5.tradable(rows.get(c)):
                last[c] = rows[c]["close"]
        flows[day] = buy, sell, nav
        close = cash + sum(p["qty"]*last[c] for c, p in book.items())
        returns[day] = close/nav-1
        nav = close
    return dict(returns=returns, trades=trades, flows=flows)


def path(run, days):
    nav = peak = 1.
    curve, underwater = [], []
    for d in days:
        nav *= 1+run["returns"][d]
        peak = max(peak, nav)
        curve.append(nav)
        underwater.append(100*(nav/peak-1))
    return curve, underwater, underwater.index(min(underwater))


def metrics(run, days):
    m = u5.summary(run, days)
    curve, dd, low = path(run, days)
    peak = max([1.] + curve[:low+1])
    recovery = next((i-low for i in range(low, len(days)) if curve[i] >= peak), None)
    flows = [run["flows"][d] for d in days]
    m.update(max_dd_recovery_days=recovery, dd_recovered=recovery is not None,
             trough_date=days[low], max_dd_pct=dd[low],
             annual_turnover=252*stats.mean((b+s)/v for b, s, v in flows),
             total_cost_pct=100*sum(b*lab.BUY_COST+s*lab.SELL_COST for b, s, _ in flows)/flows[0][2])
    return {k: round(v, 4) if isinstance(v, float) else v for k, v in m.items()}


def distribution(trades):
    pct = [100*t["net_return"] for t in trades]
    hold = [t["hold_days"] for t in trades]
    counts = [0]*6
    for x in pct:
        counts[sum(x >= b for b in (-15, -5, 0, 10)) + (x > 30)] += 1

    def stat(xs, fn=stats.mean):
        return round(fn(xs), 4) if xs else None
    wins = [x for x in pct if x > 0]
    return dict(count=len(pct), mean_pct=stat(pct), median_pct=stat(pct, stats.median),
                std_pct=stat(pct, stats.pstdev), win_rate_pct=stat([100*(x > 0) for x in pct]),
                avg_win_pct=stat(wins), avg_loss_pct=stat([x for x in pct if x < 0]),
                avg_hold_days=stat(hold), median_hold_days=stat(hold, stats.median),
                buckets=[dict(label=l, count=counts[i], positive=i >= 3) for i, l in enumerate(LABELS)])


def audit(stocks, bars, indices, rules):
    dates, panel, idx = lab.precompute_panel(stocks, bars, indices)
    u5.jgg.enrich_jgg_factors(dates, panel, bars, idx)
    # lab uses this five-bar slope internally but omits it from the returned panel.
    history = defaultdict(lambda: deque(maxlen=6))
    for day in dates:
        for code, row in panel[day].items():
            seq = history[code]
            seq.append(row["ma60"])
            row["ma60_slope_pct"] = 100*(seq[-1]/seq[0]-1) if len(seq) == 6 and seq[0] else None
    splits = lab.split_dates(dates)
    splits["out_of_train"] = splits["valid"] + splits["oos"]
    days = splits["full"]
    orders = u5.signals(dates, panel, idx, rules)
    runs = dict(frozen_v38=frozen(days, panel, orders, rules["market_gate"]["cooldown_days"]))
    for key in ("ma60_gated", "ma60_plain", "equal_weight"):
        runs[key] = benchmark(days, panel, orders, key)
    result = dict(stocks=len(stocks), trade_distribution=distribution(runs["frozen_v38"]["trades"]))
    keep = set(days[::3]) | {days[-1], lab.FREEZE_DATE}
    for period in u5.SEGMENTS:
        result[period] = {k: metrics(r, splits[period]) for k, r in runs.items()}
        keep.update(m["trough_date"] for m in result[period].values())
    paths = {k: path(r, days) for k, r in runs.items()}
    kc = idx["000688"]
    kc_nav = [kc[d]["close"]/kc[days[0]]["close"] for d in days]
    peak = 0
    kc_dd = []
    for v in kc_nav:
        peak = max(peak, v)
        kc_dd.append(v/peak-1)
    keep.add(days[kc_dd.index(min(kc_dd))])
    sample = [i for i, d in enumerate(days) if d in keep]
    labels = [days[i] for i in sample]
    curves = dict(dates=labels, kc50=[round(kc_nav[i], 4) for i in sample])
    drawdowns = dict(dates=labels)
    for k, (nav, dd, _) in paths.items():
        curves[k] = [round(nav[i], 4) for i in sample]
        if k != "ma60_plain":
            drawdowns[k] = [round(dd[i], 2) for i in sample]
    result.update(curves=curves, drawdowns=drawdowns)
    return result, {k: [v[0], v[-1], len(v)] for k, v in splits.items() if v}


def verdict(report):
    out, lines = {}, []
    for pool, name in (("c2c", "主池"), ("peer", "同行池")):
        out[pool] = {}
        parts = []
        for period, label in (("out_of_train", "训练外"), ("post_freeze", "冻结后")):
            m = report[pool][period]
            dd, ret = [round(m["frozen_v38"][k]-m["ma60_gated"][k], 2)
                       for k in ("max_dd_pct", "total_ret_pct")]
            out[pool][period] = dict(dd_diff_pp=dd, ret_diff_pp=ret)
            parts.append(f"{label} {dd:+.2f} / {ret:+.2f}")
        lines.append(name+"、".join(parts))
    out["summary_zh"] = "冻结版减 MA60+闸门（回撤差 / 净收益差，百分点，回撤差为正表示更浅）。" + "；".join(lines) + "。仅为历史配对，不能推断实盘优势。"
    return out


def main():
    stocks, _ = lab.load_universe()
    peers, controls = u5.jgg.load_control_pool_cached(set(stocks))
    if (len(stocks), len(peers)) != (116, 117):
        raise ValueError("incomplete local pools")
    bars = {c: u5.read(lab.CACHE_DIR / f"{c}.json") for c in stocks}
    indices = {c: u5.read(lab.CACHE_DIR / f"idx_{c}.json") for c in ("000300", "000688", "399006")}
    rules = u5.read(lab.STATIC_DIR / "alert_rules.json")
    report = dict(status="benchmark_only_not_for_production", freeze_date=lab.FREEZE_DATE,
                  execution="next_open", buy_cost=lab.BUY_COST, sell_cost=lab.SELL_COST,
                  methodology="沿用 U5 静态池、同行代理分组与沪深300代上证，存在选池偏差。MA60 每日等权再平衡，斜率转负不单独清仓。等权首个信号次开买入后持有。区间承接持仓，仅统计段内完整交易，费用按段初净值，双边成交额除以前日净值按252日年化。")
    for k, pool, data in (("c2c", stocks, bars), ("peer", peers, controls)):
        report[k], report["splits"] = audit(pool, data, indices, rules)
    ledger = lab.STATIC_DIR.parent / "signals" / "alert_ledger.jsonl"
    if ledger.exists():
        events = (json.loads(line) for line in ledger.read_text(encoding="utf-8").splitlines() if line.strip())
        report["live_signal_count"] = len({(e["date"], e["sector"]) for e in events
                                           if e["event"] == "new_alert" and e["primary_pool"] == "trend_pullback"})
    report["verdict"] = verdict(report)
    payload = json.dumps(report, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
    if len(payload) > 150000:
        raise ValueError("audit exceeds 150 KB")
    OUT.write_bytes(payload)
    print(len(payload), report["verdict"]["summary_zh"])


def self_test():
    days = list("abcde")
    code = "600000"
    panel = {d: {code: dict(code=code, open=10, close=11 if d in "acd" else 9, ma60=10,
                            ma60_slope_pct=0, amount_yi=1, open_ret=-.1 if d == "c" else 0)}
             for d in days}
    orders = {d: (.35, {}) for d in days}
    run = benchmark(days, panel, orders, "ma60_plain")
    assert run["flows"]["a"][0] == 0 and math.isclose(run["flows"]["b"][0], .2/(1+.2*lab.BUY_COST))
    assert run["trades"][0]["exit_date"] == "d" and run["trades"][0]["hold_days"] == 2
    assert math.isclose(run["trades"][0]["net_return"], u5.net(10, 10))
    run["returns"] = dict(zip(days, [0, -.5, 0, 1., 0]))
    assert metrics(run, days)["max_dd_recovery_days"] == 2
    assert metrics(run, days[:3])["max_dd_recovery_days"] is None
    dist = distribution([dict(net_return=x/100, hold_days=1) for x in (-16, -15, -5, 0, 30, 31)])
    assert [b["count"] for b in dist["buckets"]] == [1]*6
    print("EXP-10 self-test PASS")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--self-test", action="store_true")
    self_test() if parser.parse_args().self_test else main()
