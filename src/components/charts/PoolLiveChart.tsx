import { useEffect, useMemo, useState } from 'react';
import type { DrawerPayload, LiveEquityRow } from '../../types/c2c';
import type { ThemeName } from '../../hooks/useTheme';
import { useEChart } from '../../hooks/useEChart';
import { getChartTheme } from '../../utils/chartTheme';
import { fmtKeyPct, fmtNum, fmtPct } from '../../utils/format';
import type { ECOption } from './echartsSetup';

type Metric = 'ytd_pct' | 'd60_pct' | 'chg_pct' | 'dd_hi52_pct';
const METRICS: Array<[Metric, string]> = [['ytd_pct', 'YTD 涨跌'], ['d60_pct', '近60日'], ['chg_pct', '今日涨跌'], ['dd_hi52_pct', '距52周高']];

interface Props {
  title: string;
  rows: LiveEquityRow[];
  etfs?: LiveEquityRow[];
  theme: ThemeName;
  onOpen: (payload: DrawerPayload) => void;
}

interface BarPoint { value: number; name: string; row: LiveEquityRow }
interface ScatterPoint { value: [number, number]; name: string; row: LiveEquityRow }

interface ChartProps { theme: ThemeName; onOpen: (payload: DrawerPayload) => void }

function BarsChartCanvas({ rows, metric, theme, onOpen }: ChartProps & { rows: LiveEquityRow[]; metric: Metric }) {
  const t = getChartTheme(theme);
  const barRows = useMemo(() => rows.filter((r) => r[metric] != null).sort((a, b) => (b[metric] ?? 0) - (a[metric] ?? 0)), [metric, rows]);
  const barOption = useMemo<ECOption>(() => ({
    animationDuration: 350,
    grid: { left: 92, right: 60, top: 18, bottom: 36 },
    tooltip: { trigger: 'item', backgroundColor: t.surface, borderColor: t.axis, textStyle: { color: t.text, fontSize: 11 }, formatter: (p: { data?: unknown }) => { const x = p.data as BarPoint | undefined; return x?.row ? `<b>${x.row.name}</b> ${x.row.code}<br/>${METRICS.find(([k]) => k === metric)?.[1]}：${fmtKeyPct(x.value)}<br/>现价：${fmtNum(x.row.last)} ｜ PE(TTM)：${fmtNum(x.row.pe_ttm)}` : ''; } },
    xAxis: { type: 'value', axisLabel: { color: t.text2, fontSize: 10, formatter: '{value}%' }, axisLine: { lineStyle: { color: t.axis } }, splitLine: { lineStyle: { color: t.split, type: 'dashed' } } },
    yAxis: { type: 'category', inverse: true, data: barRows.map((r) => r.name), axisLabel: { color: t.text, fontSize: 10 }, axisLine: { lineStyle: { color: t.axis } } },
    series: [{ type: 'bar', barMaxWidth: 16, label: { show: true, position: 'right', color: t.text, fontSize: 10, formatter: (p: { value?: unknown }) => fmtKeyPct(typeof p.value === 'number' ? p.value : null) }, data: barRows.map((r): BarPoint => ({ value: r[metric] ?? 0, name: r.name, row: r })).map((x) => ({ ...x, itemStyle: { color: x.value >= 0 ? t.up : t.down } })) }],
  }), [barRows, metric, t]);
  const { ref, chartRef } = useEChart(barOption);
  useEffect(() => {
    const handler = (p: { data?: unknown }) => { const d = p.data as BarPoint | undefined; if (d?.row) onOpen({ kind: 'equity', row: d.row }); };
    const chart = chartRef.current;
    chart?.on('click', handler);
    return () => { chart?.off('click', handler); };
  }, [chartRef, onOpen]);
  return <div ref={ref} className="h-[280px] w-full" role="img" aria-label="涨跌阶梯柱图" />;
}

function QuadrantChartCanvas({ rows, theme, onOpen }: ChartProps & { rows: LiveEquityRow[] }) {
  const t = getChartTheme(theme);
  const scatterRows = useMemo(() => rows.filter((r) => r.pe_ttm != null && r.pe_ttm > 0 && r.dd_hi52_pct != null), [rows]);
  const scatterOption = useMemo<ECOption>(() => ({
    animationDuration: 350,
    grid: { left: 54, right: 24, top: 24, bottom: 48 },
    tooltip: { trigger: 'item', backgroundColor: t.surface, borderColor: t.axis, textStyle: { color: t.text, fontSize: 11 }, formatter: (p: { data?: unknown }) => { const x = p.data as ScatterPoint | undefined; return x?.row ? `<b>${x.row.name}</b> ${x.row.code}<br/>距52周高：${fmtKeyPct(x.row.dd_hi52_pct)}<br/>PE(TTM)：${fmtNum(x.row.pe_ttm)}` : ''; } },
    xAxis: { type: 'value', name: '距 52 周高 (%)', nameLocation: 'middle', nameGap: 26, nameTextStyle: { color: t.text2, fontSize: 10 }, axisLabel: { color: t.text2, fontSize: 10, formatter: '{value}%' }, axisLine: { lineStyle: { color: t.axis } }, splitLine: { lineStyle: { color: t.split, type: 'dashed' } } },
    yAxis: { type: 'value', name: 'PE(TTM)', nameTextStyle: { color: t.text2, fontSize: 10 }, axisLabel: { color: t.text2, fontSize: 10 }, axisLine: { lineStyle: { color: t.axis } }, splitLine: { lineStyle: { color: t.split, type: 'dashed' } } },
    series: [{ type: 'scatter', symbolSize: 12, itemStyle: { color: t.accent }, data: scatterRows.map((r): ScatterPoint => ({ value: [r.dd_hi52_pct ?? 0, r.pe_ttm ?? 0], name: r.name, row: r })) }],
  }), [scatterRows, t]);
  const { ref, chartRef } = useEChart(scatterOption);
  useEffect(() => {
    const handler = (p: { data?: unknown }) => { const d = p.data as ScatterPoint | undefined; if (d?.row) onOpen({ kind: 'equity', row: d.row }); };
    const chart = chartRef.current;
    chart?.on('click', handler);
    return () => { chart?.off('click', handler); };
  }, [chartRef, onOpen]);
  return <div ref={ref} className="h-[260px] w-full" role="img" aria-label="估值回撤象限" />;
}

export function PoolLiveChart({ title, rows, etfs = [], theme, onOpen }: Props) {
  const t = getChartTheme(theme);
  const [metric, setMetric] = useState<Metric>('ytd_pct');
  const [view, setView] = useState<'bars' | 'quadrant'>('bars');
  const uniqueRows = useMemo(() => [...new Map(rows.map((r) => [r.code, r])).values()], [rows]);
  const scatterRows = useMemo(() => uniqueRows.filter((r) => r.pe_ttm != null && r.pe_ttm > 0 && r.dd_hi52_pct != null), [uniqueRows]);
  return <div className="rounded border border-line bg-surface-2/30 p-3">
    <div className="mb-2 flex flex-wrap items-center gap-1.5"><span className="text-[12px] font-semibold">{title}</span><span className="chip chip-l">[L] 当前快照直读</span><span className="ml-auto flex gap-1"><button type="button" className={`chip ${view === 'bars' ? 'border-accent text-accent' : ''}`} onClick={() => setView('bars')}>涨跌阶梯</button><button type="button" className={`chip ${view === 'quadrant' ? 'border-accent text-accent' : ''}`} onClick={() => setView('quadrant')}>估值象限</button></span></div>
    {view === 'bars' ? <><div className="mb-1 flex flex-wrap gap-1">{METRICS.map(([k, label]) => <button key={k} type="button" className={`chip ${metric === k ? 'border-accent text-accent' : ''}`} onClick={() => setMetric(k)}>{label}</button>)}</div><BarsChartCanvas rows={uniqueRows} metric={metric} theme={theme} onOpen={onOpen} /></> : <>{scatterRows.length ? <QuadrantChartCanvas rows={uniqueRows} theme={theme} onOpen={onOpen} /> : <div className="flex h-[260px] items-center justify-center text-[11px] italic text-ink-3">历史回填快照无历史 PE 口径，已切换查看涨跌阶梯</div>}<div className="mt-2 border-t border-line pt-2"><div className="mb-1 text-[10px] text-ink-3">ETF 三年位置</div><div className="space-y-1.5">{etfs.length ? etfs.map((r) => <button type="button" key={r.code} onClick={() => onOpen({ kind: 'equity', row: r })} className="w-full text-left"><div className="flex items-center gap-2 text-[10px]"><span className="w-24 truncate">{r.name}</span><span className="relative h-2 flex-1 rounded bg-surface-2"><span className="absolute inset-y-0 left-0 rounded" style={{ width: `${Math.max(0, Math.min(100, r.w3_pos_pct ?? 0))}%`, backgroundColor: t.accent }} /></span><span className="num w-14 text-right">{fmtKeyPct(r.w3_pos_pct)}</span><span className="num w-16 text-right" style={{ color: (r.chg_pct ?? 0) >= 0 ? t.up : t.down }}>{fmtPct(r.chg_pct)}</span></div></button>) : <span className="text-[11px] text-ink-3">—</span>}</div></div></>}
  </div>;
}
