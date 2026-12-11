import { useMemo, useState } from 'react';
import type { ThemeName } from '../../hooks/useTheme';
import type { Trend12mData } from '../../types/c2c';
import { getChartTheme } from '../../utils/chartTheme';
import type { ECOption } from './echartsSetup';
import { useEChart } from '../../hooks/useEChart';

interface Props {
  data: Trend12mData | null;
  theme: ThemeName;
}

type View = 'normalized' | 'monthly';

const SERIES_COLORS = ['#185FA5', '#D7263D', '#7C3AED'];
const DARK_COLORS = ['#3B82F6', '#F43F5E', '#A78BFA'];

export function Trend12mChart({ data, theme }: Props) {
  const [view, setView] = useState<View>('normalized');
  const t = getChartTheme(theme);

  const option = useMemo<ECOption>(() => {
    if (!data) return {};
    const source = view === 'normalized' ? data.normalized : data.monthly_chg_pct;
    const names = Object.keys(source);
    const colors = theme === 'dark' ? DARK_COLORS : SERIES_COLORS;
    return {
      animationDuration: 500,
      color: colors,
      grid: { left: 52, right: 22, top: 36, bottom: 46 },
      legend: {
        top: 4,
        textStyle: { color: t.text2, fontSize: 10 },
        inactiveColor: t.axis,
      },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'cross', lineStyle: { color: t.axis, type: 'dashed' } },
        backgroundColor: t.surface,
        borderColor: t.axis,
        textStyle: { color: t.text, fontSize: 11 },
        valueFormatter: (v: unknown) => `${fmtAxisValue(v)}${view === 'monthly' ? '%' : ''}`,
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: data.months,
        axisLabel: { color: t.text2, fontSize: 10, rotate: 30 },
        axisLine: { lineStyle: { color: t.axis } },
      },
      yAxis: {
        type: 'value',
        scale: true,
        name: view === 'normalized' ? data._meta.base : '月度涨跌 %',
        nameTextStyle: { color: t.text2, fontSize: 10 },
        axisLabel: { color: t.text2, fontSize: 10 },
        axisLine: { lineStyle: { color: t.axis } },
        splitLine: { lineStyle: { color: t.split, type: 'dashed' } },
      },
      series: names.map((name) => ({
        type: 'line',
        name,
        smooth: 0.25,
        symbol: 'circle',
        symbolSize: 5,
        data: source[name],
        lineStyle: { width: 2 },
        emphasis: { focus: 'series' },
      })),
    };
  }, [data, view, theme, t]);

  const { ref } = useEChart(option);

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11px] text-ink-3">
          [C] 账本 · 窗口 {data?._meta.window ?? '—'} · {data?._meta.base ?? '—'}
        </div>
        <div className="flex gap-1 rounded border border-line p-0.5">
          <button
            type="button"
            onClick={() => setView('normalized')}
            className={`rounded px-2 py-0.5 text-[10px] ${view === 'normalized' ? 'bg-accent text-white' : 'text-ink-2'}`}
          >
            归一化走势
          </button>
          <button
            type="button"
            onClick={() => setView('monthly')}
            className={`rounded px-2 py-0.5 text-[10px] ${view === 'monthly' ? 'bg-accent text-white' : 'text-ink-2'}`}
          >
            月度涨跌幅
          </button>
        </div>
      </div>
      <div ref={ref} className="h-[300px] w-full" role="img" aria-label="12个月三大指数趋势图" />
    </div>
  );
}

function fmtAxisValue(v: unknown): string {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(2) : '—';
}
