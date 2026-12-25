import { useState } from 'react';
import { useEChart } from '../../hooks/useEChart';
import type { ThemeName } from '../../hooks/useTheme';
import type { AuditPeriod, BenchmarkStrategy, SimpleBenchmarkAuditData } from '../../types/c2c';
import { getChartTheme } from '../../utils/chartTheme';
import { fmtDelta, fmtNum, fmtPct, numClass, NA } from '../../utils/format';
import type { ECOption } from './echartsSetup';

interface Props {
  audit: SimpleBenchmarkAuditData;
  liveSignalCount?: number;
  theme: ThemeName;
}
const names = {
  frozen_v38: 'V3.8-Frozen', ma60_gated: 'MA60+闸门', ma60_plain: 'MA60一条线',
  equal_weight: '等权持有', kc50: '科创50',
};
const periods: [AuditPeriod, string][] = [
  ['full', '全周期'], ['out_of_train', '训练外'], ['oos', '样本外'], ['post_freeze', '冻结后'],
];
const lines = ['frozen_v38', 'ma60_gated', 'equal_weight'] as const;

function Chart({ title, option }: { title: string; option: ECOption }) {
  const { ref } = useEChart(option);
  return <figure className="min-w-0">
    <figcaption className="font-semibold">{title}</figcaption>
    <div ref={ref} role="img" aria-label={title} className="h-64 w-full" />
  </figure>;
}

function Progress({ label, count, goal }: { label: string; count?: number; goal: number }) {
  return <label className="block space-y-1">
    <span>{label} {count ?? NA} / {goal} 笔</span>
    <progress className="block h-2 w-full" value={Math.min(count ?? 0, goal)} max={goal} />
  </label>;
}

function EvidencePlots({ data, theme, freeze, liveSignalCount }: {
  data: SimpleBenchmarkAuditData['c2c']; theme: ThemeName; freeze: string; liveSignalCount?: number;
}) {
  const t = getChartTheme(theme);
  const { curves, drawdowns, trade_distribution: dist } = data;
  const colors = { frozen_v38: t.accent, ma60_gated: t.amber, ma60_plain: t.purple, equal_weight: t.slate, kc50: t.text2 };
  const common = {
    animation: false,
    grid: { containLabel: true, left: 6, right: 14, top: 64, bottom: 10 },
    tooltip: { trigger: 'axis', confine: true, backgroundColor: t.surface, borderColor: t.axis, textStyle: { color: t.text } },
    xAxis: { type: 'category', data: curves.dates, boundaryGap: false, axisLine: { lineStyle: { color: t.axis } },
      axisLabel: { color: t.text2, fontSize: 10, hideOverlap: true } },
    yAxis: { type: 'value', axisLabel: { color: t.text2 }, splitLine: { lineStyle: { color: t.split } } },
  };
  const legend = { type: 'scroll', textStyle: { color: t.text2, fontSize: 10 }, pageTextStyle: { color: t.text } };
  function line(key: keyof typeof names, values: number[]) {
    return { name: names[key], type: 'line', data: values, showSymbol: false, color: colors[key],
      z: key === 'frozen_v38' ? 5 : 2, lineStyle: { width: key === 'frozen_v38' ? 2.6 : 1.4 } };
  }
  const ratio = dist.avg_win_pct != null && dist.avg_loss_pct ? dist.avg_win_pct / -dist.avg_loss_pct : null;
  return <>
    <div className="grid gap-4 xl:grid-cols-2">
      <Chart title="净值对比 · 起点 1" option={{ ...common, legend,
        series: [...lines, 'ma60_plain' as const, 'kc50' as const].map(k => ({
          ...line(k, curves[k]),
          markLine: k === 'frozen_v38' ? { silent: true, symbol: 'none', lineStyle: { type: 'dashed', color: t.text2 },
            label: { formatter: '冻结日', color: t.text }, data: [{ xAxis: freeze }] } : undefined,
        })),
      }} />
      <Chart title="水下回撤 · 距前高" option={{ ...common, legend,
        yAxis: { ...common.yAxis, max: 0, axisLabel: { color: t.text2, formatter: '{value}%' } },
        series: lines.map(k => ({ ...line(k, drawdowns[k]), areaStyle: { opacity: 0.14 } })),
      }} />
    </div>
    <div className="grid items-center gap-4 lg:grid-cols-2">
      <Chart title="V3.8-Frozen · 逐笔净收益分布（笔）" option={{ ...common,
        grid: { ...common.grid, top: 32 },
        xAxis: { ...common.xAxis, boundaryGap: true, data: dist.buckets.map(b => b.label),
          axisLabel: { color: t.text2, fontSize: 10, rotate: 30, interval: 0 } },
        series: [{ type: 'bar', barMaxWidth: 56, label: { show: true, position: 'top', color: t.text },
          data: dist.buckets.map(b => ({ value: b.count, itemStyle: { color: b.positive ? t.up : t.down } })) }],
      }} />
      <div className="space-y-4">
        <dl className="grid grid-cols-4 gap-1">
          {[[ '均值', fmtPct(dist.mean_pct)], ['中位', fmtPct(dist.median_pct)],
            ['胜率', fmtPct(dist.win_rate_pct, 1, false)], ['盈亏比', fmtNum(ratio)]].map(([label, value]) =>
            <div key={label}><dt className="text-ink-3">{label}</dt><dd className="num text-sm font-semibold">{value}</dd></div>)}
        </dl>
        <Progress label="阶段复盘门槛：实盘" count={liveSignalCount} goal={30} />
        <Progress label="统计配对参考：全样本参考" count={dist.count} goal={100} />
        <p className="text-ink-3">实盘按生成审计时的主升回踩信号统计，同日同赛道计一笔。回测交易可能重叠，不计入实盘。</p>
      </div>
    </div>
  </>;
}

export function EvidenceChartsPanel({ audit, theme, liveSignalCount }: Props) {
  const [pool, setPool] = useState<'c2c' | 'peer'>('c2c');
  const [period, setPeriod] = useState<AuditPeriod>('out_of_train');
  const data = audit[pool];
  const metrics = data[period];
  const ranked = (Object.keys(metrics) as BenchmarkStrategy[]).sort((a, b) =>
    metrics[b].max_dd_pct - metrics[a].max_dd_pct ||
    (metrics[a].max_dd_recovery_days ?? Infinity) - (metrics[b].max_dd_recovery_days ?? Infinity));
  const { frozen_v38: frozen, ma60_gated: gated } = metrics;
  const [start, end, days] = audit.splits[period];
  return <section className="card space-y-4 p-4 text-[11px]">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold">EXP-10 · 复杂策略能否跑赢 MA60？</h3>
      <div className="flex gap-1">{(['c2c', 'peer'] as const).map(k =>
        <button key={k} type="button" aria-pressed={pool === k} onClick={() => setPool(k)}
          className={`chip rounded-full ${pool === k ? 'chip-active' : ''}`}>
          {k === 'c2c' ? 'C2C 116 主池' : '117 未入选同行池'}
        </button>)}</div>
    </header>
    <div className="flex flex-wrap items-center gap-2">
      {periods.map(([k, label]) => <button key={k} type="button" aria-pressed={period === k}
        className={`chip ${period === k ? 'chip-active' : ''}`} onClick={() => setPeriod(k)}>{label}</button>)}
      <span className="text-ink-3">{start} 至 {end} · {days} 个交易日 · 先看回撤，再看谷底恢复天数</span>
    </div>
    <div className="overflow-x-auto">
      <table className="num w-full min-w-[610px] text-right">
        <thead className="bg-surface-2 text-ink-2"><tr>
          {['策略', '最大回撤', '恢复天数', '年换手与费用', '累计净收益', 'Sharpe'].map(h =>
            <th className="p-2 first:text-left" key={h}>{h}</th>)}
        </tr></thead>
        <tbody>{ranked.map(k => {
          const m = metrics[k];
          return <tr key={k} className="border-b border-line">
            <th className="p-2 text-left">{names[k]}</th>
            <td className="p-2 text-down">{fmtPct(m.max_dd_pct)}</td>
            <td className="p-2">{m.dd_recovered ? m.max_dd_recovery_days : '未恢复'}</td>
            <td className="p-2">{fmtNum(m.annual_turnover)} 倍 / {fmtPct(m.total_cost_pct, 2, false)}</td>
            <td className={`p-2 ${numClass(m.total_ret_pct)}`}>{fmtPct(m.total_ret_pct)}</td>
            <td className="p-2">{fmtNum(m.sharpe)}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    <div className="space-y-1 rounded-lg bg-surface-2 p-3">
      <b className="text-accent">V3.8-Frozen 减 MA60+闸门 · 回撤差 {fmtDelta(frozen.max_dd_pct - gated.max_dd_pct)} 个百分点
        {' · '}净收益差 {fmtDelta(frozen.total_ret_pct - gated.total_ret_pct)} 个百分点</b>
      <p>{audit.verdict.summary_zh}</p>
    </div>
    <p className="text-ink-3">以下三图均为全周期 · 每三日抽样并保留冻结日与回撤谷底 · 次开成交，买入 0.13%，卖出 0.18%。{audit.methodology}</p>
    <EvidencePlots key={pool} data={data} theme={theme} freeze={audit.freeze_date} liveSignalCount={liveSignalCount} />
  </section>;
}
