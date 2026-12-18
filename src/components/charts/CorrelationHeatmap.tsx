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
    const n = correlation.labels.length;
    const data: Array<{ value: [number, number, number]; label: { color: string } }> = [];
    correlation.matrix.forEach((line, y) => line.forEach((value, x) => {
      if (value != null) {
        const rounded = Number(value.toFixed(2));
        data.push({
          value: [x, y, Number(value.toFixed(3))],
          label: { color: Math.abs(rounded) >= 0.55 ? '#FFFFFF' : palette.text },
        });
      }
    }));
    return {
      animation: false,
      backgroundColor: 'transparent',
      grid: { left: 12, right: 20, top: 12, bottom: 52, containLabel: true },
      tooltip: {
        position: 'top',
        formatter: (raw: unknown) => {
          const params = raw as { value?: [number, number, number] };
          const xIdx = params.value?.[0] ?? 0;
          const yIdx = params.value?.[1] ?? 0;
          const value = params.value?.[2];
          if (value == null) return '—';
          if (xIdx === yIdx) return `${correlation.labels[yIdx] ?? '—'}（自身对照）<br/>相关系数：1.00`;
          const hint = value > 0.75
            ? '<br/><b style="color:#D7263D">⚠️ 高相关（> 0.75）：同涨同跌明显，建议二选一</b>'
            : value < 0.3
              ? '<br/><span style="color:#1B7F4B">✅ 低相关：走势较独立，分散效果好</span>'
              : '<br/><span>中等相关：可搭配观察</span>';
          return `${correlation.labels[yIdx] ?? '—'} × ${correlation.labels[xIdx] ?? '—'}<br/>20日相关系数：<b>${value.toFixed(2)}</b>${hint}`;
        },
      },
      xAxis: { type: 'category', data: correlation.labels, splitArea: { show: true }, axisLabel: { color: palette.text2, rotate: 35, fontSize: 10 } },
      yAxis: { type: 'category', data: correlation.labels, splitArea: { show: true }, axisLabel: { color: palette.text2, fontSize: 10 } },
      visualMap: {
        min: -1,
        max: 1,
        calculable: false,
        orient: 'horizontal',
        left: 'center',
        bottom: 4,
        itemWidth: 12,
        itemHeight: 160,
        text: ['+1 同涨同跌（高风险捆绑）', '-1 反向对冲（分散极佳）'],
        textStyle: { color: palette.text2, fontSize: 10 },
        inRange: { color: [palette.down, palette.surface, palette.up] },
      },
      series: [{
        type: 'heatmap',
        data,
        label: {
          show: true,
          fontSize: n > 10 ? 9 : 11,
          fontWeight: 600,
          formatter: (raw: unknown) => {
            const p = raw as { value?: [number, number, number] };
            const v = p.value?.[2];
            return v == null ? '' : v.toFixed(2);
          },
        },
        emphasis: { itemStyle: { shadowBlur: 8, shadowColor: 'rgba(0,0,0,.25)' } },
      }],
    };
  }, [correlation, palette]);
  const chart = useEChart(option);

  if (!correlation.valid) {
    return <div className="flex min-h-40 items-center justify-center rounded border border-dashed border-line px-5 text-center text-[11px] text-ink-3">{correlation.message ?? '相关性矩阵暂不可用'}</div>;
  }
  return <div className="space-y-2">
    <div className="rounded border border-line bg-surface-2 px-3 py-1.5 text-[10px] text-ink-2">
      📖 <b>怎么看：</b>方格数字为两只股票近 20 日收益率相关系数（<code>-1 ~ +1</code>）。对角线 <code>1.00</code> 为自身对比跳过不看；<b>非对角线越红（&gt; 0.75）代表越容易同涨同跌，建议二选一防“假分散”</b>；越白或越绿代表走势越独立。
    </div>
    <div ref={chart.ref} className="h-[380px] w-full" aria-label="候选池20日收益率相关性热力图" />
  </div>;
}
