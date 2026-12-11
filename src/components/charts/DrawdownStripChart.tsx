import { useEffect, useMemo } from 'react';
import type { DrawerPayload, LiveEquityRow, SnapshotData } from '../../types/c2c';
import type { ThemeName } from '../../hooks/useTheme';
import { useEChart } from '../../hooks/useEChart';
import { getChartTheme } from '../../utils/chartTheme';
import { fmtKeyPct, fmtNum, fmtPct } from '../../utils/format';
import type { ECOption } from './echartsSetup';

interface Point {
  value: [number, number];
  name: string;
  row: LiveEquityRow;
}

interface Props {
  snapshot: SnapshotData | null;
  theme: ThemeName;
  onOpen: (payload: DrawerPayload) => void;
}

const LAYERS = ['宽基 / ETF 代理', 'L2 板块 ETF', 'L2 唯一标的'];

export function DrawdownStripChart({ snapshot, theme, onOpen }: Props) {
  const t = getChartTheme(theme);

  const groups = useMemo(() => {
    const uniqueStocks = new Map<string, LiveEquityRow>();
    snapshot?.stocks.forEach((r) => {
      if (!uniqueStocks.has(r.code)) uniqueStocks.set(r.code, r);
    });
    return [
      [...(snapshot?.indices ?? []), ...(snapshot?.etf_proxy ?? [])],
      snapshot?.etfs ?? [],
      [...uniqueStocks.values()],
    ];
  }, [snapshot]);

  const option = useMemo<ECOption>(() => {
    const colors = [t.accent, t.slate, t.purple];
    const series = groups.map((rows, idx) => ({
      type: 'scatter',
      name: LAYERS[idx],
      symbolSize: idx === 2 ? 8 : 11,
      itemStyle: { color: colors[idx], opacity: 0.8 },
      emphasis: { scale: 1.8, itemStyle: { opacity: 1 } },
      data: rows
        .filter((r) => r.dd_hi52_pct != null)
        .map((r): Point => ({ value: [r.dd_hi52_pct ?? 0, idx], name: r.name, row: r })),
    }));

    return {
      animationDuration: 500,
      grid: { left: 116, right: 26, top: 30, bottom: 40 },
      tooltip: {
        trigger: 'item',
        backgroundColor: t.surface,
        borderColor: t.axis,
        textStyle: { color: t.text, fontSize: 11 },
        formatter: (params: { data?: unknown }) => {
          const p = params.data as Point | undefined;
          if (!p?.row) return '';
          const r = p.row;
          return [
            `<b>${r.name}</b> <span style="color:${t.text2}">${r.code}</span>`,
            `现价 ${fmtNum(r.last)} ｜ 今日 ${fmtPct(r.chg_pct)}`,
            `YTD ${fmtKeyPct(r.ytd_pct)} ｜ 近60日 ${fmtKeyPct(r.d60_pct)}`,
            `距52周高 <b style="color:${t.up}">${fmtKeyPct(r.dd_hi52_pct)}</b>`,
          ].join('<br/>');
        },
      },
      xAxis: {
        type: 'value',
        name: '距 52 周高 (%)',
        nameLocation: 'middle',
        nameGap: 26,
        nameTextStyle: { color: t.text2, fontSize: 10 },
        axisLabel: { color: t.text2, fontSize: 10, formatter: '{value}%' },
        axisLine: { lineStyle: { color: t.axis } },
        splitLine: { lineStyle: { color: t.split, type: 'dashed' } },
      },
      yAxis: {
        type: 'category',
        data: LAYERS,
        axisLabel: { color: t.text, fontSize: 10 },
        axisLine: { lineStyle: { color: t.axis } },
        axisTick: { show: false },
      },
      series,
    };
  }, [groups, t]);

  const { ref, chartRef } = useEChart(option);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const handler = (params: { data?: unknown }) => {
      const p = params.data as Point | undefined;
      if (p?.row) onOpen({ kind: 'equity', row: p.row });
    };
    chart.on('click', handler);
    return () => {
      chart.off('click', handler);
    };
  }, [chartRef, onOpen]);

  return <div ref={ref} className="h-[280px] w-full" role="img" aria-label="三层回撤梯度交互图" />;
}

