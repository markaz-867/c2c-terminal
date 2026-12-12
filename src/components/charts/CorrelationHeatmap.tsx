import { useMemo } from 'react';
import type { LiveEquityRow } from '../../types/c2c';
import { computeCorrelationMatrix } from '../../utils/screener';
import { getChartTheme } from '../../utils/chartTheme';
import { useEChart } from '../../hooks/useEChart';

interface Props {
  rows: LiveEquityRow[];
  theme: 'light' | 'dark';
}

export function CorrelationHeatmap({ rows, theme }: Props) {
  const correlation = useMemo(() => computeCorrelationMatrix(rows), [rows]);
  const palette = getChartTheme(theme);
  const option = useMemo(() => {
    const data: Array<[number, number, number]> = [];
    correlation.matrix.forEach((line, y) => line.forEach((value, x) => {
      if (value != null) data.push([x, y, Number(value.toFixed(3))]);
    }));
    return {
      animation: false,
      backgroundColor: 'transparent',
      grid: { left: 12, right: 20, top: 12, bottom: 42, containLabel: true },
      tooltip: {
        position: 'top',
        formatter: (raw: unknown) => {
          const params = raw as { value?: [number, number, number] };
          const value = params.value?.[2];
          if (value == null) return '—';
          return `${correlation.labels[params.value?.[1] ?? 0] ?? '—'} × ${correlation.labels[params.value?.[0] ?? 0] ?? '—'}<br/>相关系数：${value.toFixed(3)}${value > 0.75 ? '<br/><b>高相关提示：> 0.75</b>' : ''}`;
        },
      },
      xAxis: { type: 'category', data: correlation.labels, splitArea: { show: true }, axisLabel: { color: palette.text2, rotate: 45, fontSize: 9 } },
      yAxis: { type: 'category', data: correlation.labels, splitArea: { show: true }, axisLabel: { color: palette.text2, fontSize: 9 } },
      visualMap: { min: -1, max: 1, calculable: false, orient: 'horizontal', left: 'center', bottom: 4, textStyle: { color: palette.text2, fontSize: 9 }, inRange: { color: [palette.down, palette.surface, palette.up] } },
      series: [{ type: 'heatmap', data, label: { show: false }, emphasis: { itemStyle: { shadowBlur: 8, shadowColor: 'rgba(0,0,0,.25)' } } }],
    };
  }, [correlation, palette]);
  const chart = useEChart(option);

  if (!correlation.valid) {
    return <div className="flex min-h-40 items-center justify-center rounded border border-dashed border-line px-5 text-center text-[11px] text-ink-3">{correlation.message ?? '相关性矩阵暂不可用'}</div>;
  }
  return <div ref={chart.ref} className="h-[360px] w-full" aria-label="候选池20日收益率相关性热力图" />;
}
