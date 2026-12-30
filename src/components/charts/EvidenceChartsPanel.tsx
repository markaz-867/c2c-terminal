import { useState } from 'react';
import { useEChart } from '../../hooks/useEChart';
import type { ThemeName } from '../../hooks/useTheme';
import type { AuditPeriod, BenchmarkStrategy, SignalEfficacyAudit, SimpleBenchmarkAuditData } from '../../types/c2c';
import { computeConcentrationRobustness, computeQuarterlyTradeMeans, computeUnderwaterStatus } from '../../utils/benchmarkRobustness';
import { getChartTheme } from '../../utils/chartTheme';
import { fmtDelta, fmtNum, fmtPct, numClass, NA } from '../../utils/format';
import type { ECOption } from './echartsSetup';

interface Props {
  audit: SimpleBenchmarkAuditData;
  signalAudit?: SignalEfficacyAudit | null;
  liveSignalCount?: number;
  theme: ThemeName;
}
const names = {
  frozen_v38: 'V3.8-Frozen', ma60_gated: 'MA60+闸门', ma60_plain: 'MA60一条线',
  equal_weight: '等权持有', kc50: '科创50',
};
const periods: [AuditPeriod, string][] = [
  ['post_freeze', '冻结后（默认）'], ['oos', '样本外'], ['out_of_train', '训练外'], ['full', '全周期'],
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

function RobustnessBlock({ trades }: { trades: NonNullable<SignalEfficacyAudit['c2c']['trades']> }) {
  const conc = computeConcentrationRobustness(trades, [5, 10, 25]);
  const quarters = computeQuarterlyTradeMeans(trades);
  const maxAbs = Math.max(10, ...quarters.map((q) => Math.abs(q.meanPct)));
  if (!conc.totalCount) return null;
  return <div className="space-y-3 rounded-lg border border-line bg-surface-2/60 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <b className="text-ink">稳健性检验 · 去掉最佳大赢家与分季度表现（全周期 {conc.totalCount} 笔）</b>
      <span className="text-ink-3">单笔等权均值 {fmtPct(conc.allMeanPct, 1)} · 检验利润是否高度依赖少数大赢家</span>
    </div>
    <div className="grid gap-2 sm:grid-cols-3">
      {conc.rows.map((r) => (
        <div key={r.dropTopK} className="rounded border border-line bg-surface p-2 num">
          <div className="text-ink-3">去掉最佳 {r.dropTopK} 笔（剩 {r.remainingCount} 笔）</div>
          <div className="mt-1 flex items-baseline justify-between">
            <b className={`text-sm ${numClass(r.trimmedMeanPct)}`}>均值 {fmtPct(r.trimmedMeanPct, 1)}</b>
            {r.topKProfitSharePct != null && <span className="text-[10px] text-ink-3">前 {r.dropTopK} 笔占总盈利 {fmtNum(r.topKProfitSharePct, 0)}%</span>}
          </div>
        </div>
      ))}
    </div>
    {quarters.length > 0 && (
      <div className="space-y-1.5">
        <div className="text-[10px] text-ink-3">按信号季度拆解逐笔均值（直观区分趋势大季与震荡亏季）</div>
        <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
          {quarters.map((q) => {
            const width = `${Math.min(100, Math.max(4, Math.abs(q.meanPct) / maxAbs * 100))}%`;
            return <div key={q.quarter} className="flex items-center gap-2 rounded bg-surface px-2 py-1 num">
              <span className="w-12 shrink-0 text-ink-2">{q.quarter}</span>
              <span className="w-9 shrink-0 text-[10px] text-ink-3">{q.count}笔</span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                <div className={`h-full rounded-full ${q.meanPct >= 0 ? 'bg-up' : 'bg-down'}`} style={{ width }} />
              </div>
              <b className={`w-12 shrink-0 text-right ${numClass(q.meanPct)}`}>{fmtPct(q.meanPct, 1)}</b>
            </div>;
          })}
        </div>
      </div>
    )}
  </div>;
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

export function EvidenceChartsPanel({ audit, signalAudit, theme, liveSignalCount }: Props) {
  const [pool, setPool] = useState<'c2c' | 'peer'>('c2c');
  const [period, setPeriod] = useState<AuditPeriod>('post_freeze');
  const data = audit[pool];
  const metrics = data[period];
  const ranked = (Object.keys(metrics) as BenchmarkStrategy[]).sort((a, b) =>
    metrics[b].max_dd_pct - metrics[a].max_dd_pct ||
    (metrics[a].max_dd_recovery_days ?? Infinity) - (metrics[b].max_dd_recovery_days ?? Infinity));
  const { frozen_v38: frozen, ma60_gated: gated } = metrics;
  const [start, end, days] = audit.splits[period];
  const underwater = computeUnderwaterStatus(data.curves.dates, data.curves.frozen_v38);
  const pfC2cTrades = audit.c2c.post_freeze.frozen_v38.trades;
  const pfPeerTrades = audit.peer.post_freeze.frozen_v38.trades;
  const pfCombinedTrades = pfC2cTrades + pfPeerTrades;
  const poolTrades = signalAudit?.[pool]?.trades;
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
    {period === 'post_freeze' ? (
      <div className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-ink-2 num">
        <b>冻结后（唯一严格未见区间）两池合计</b>：主池 {pfC2cTrades} 笔（{fmtPct(audit.c2c.post_freeze.frozen_v38.total_ret_pct)}）/ 同行池 {pfPeerTrades} 笔（{fmtPct(audit.peer.post_freeze.frozen_v38.total_ret_pct)}）· 共 <b>{pfCombinedTrades} / 100 笔</b>（距统计参考还差 {Math.max(0, 100 - pfCombinedTrades)} 笔）
      </div>
    ) : (
      (period === 'out_of_train' || period === 'oos') && (
        <p className="text-[10px] text-amber">口径提示：规则演进过程中曾复核此区间数据，非严格未见前向样本；最保守验证请切回「冻结后」。</p>
      )
    )}
    {underwater && (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-surface-2 px-3 py-2 num">
        <span>影子净值当前状态（截至 {underwater.currentDate}）：{underwater.isUnderwater
          ? <b className="text-down">距前高（{underwater.peakDate}，{fmtNum(underwater.peakNav)} 倍）回撤 {fmtPct(underwater.drawdownPct, 1)} · 已 {underwater.unrecoveredDays} 天未恢复</b>
          : <b className="text-up">处于前高附近（{fmtNum(underwater.currentNav)} 倍）</b>}</span>
        <span className="text-ink-3">现净值 {fmtNum(underwater.currentNav)} 倍</span>
      </div>
    )}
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
    {poolTrades && poolTrades.length > 0 && <RobustnessBlock trades={poolTrades} />}
    <p className="text-ink-3">以下三图均为全周期 · 每三日抽样并保留冻结日与回撤谷底 · 次开成交，买入 0.13%，卖出 0.18%。{audit.methodology}</p>
    <EvidencePlots key={pool} data={data} theme={theme} freeze={audit.freeze_date} liveSignalCount={liveSignalCount} />
  </section>;
}
