import { useEffect, useMemo } from 'react';
import type { DrawerPayload, L1Observation } from '../../types/c2c';
import type { ThemeName } from '../../hooks/useTheme';
import { useEChart } from '../../hooks/useEChart';
import { getChartTheme } from '../../utils/chartTheme';
import { fmtNum } from '../../utils/format';
import type { ECOption } from './echartsSetup';

interface BarPoint {
  value: number;
  name: string;
  observation: L1Observation;
}

interface Props {
  l1: L1Observation[];
  theme: ThemeName;
  onOpen: (payload: DrawerPayload) => void;
}

export function CapexBarChart({ l1, theme, onOpen }: Props) {
  const t = getChartTheme(theme);
  const vendors = useMemo(
    () => l1.filter((x) => x.direction !== 'flat' && x.value_num != null),
    [l1],
  );

  const option = useMemo<ECOption>(() => {
    const data: BarPoint[] = vendors.map((x) => ({
      value: x.value_num ?? 0,
      name: x.entity,
      observation: x,
      itemStyle: { color: x.direction === 'up' ? t.up : t.down, borderRadius: [3, 3, 0, 0] },
    })) as BarPoint[];

    return {
      animationDuration: 500,
      grid: { left: 58, right: 18, top: 26, bottom: 44 },
      tooltip: {
        trigger: 'item',
        backgroundColor: t.surface,
        borderColor: t.axis,
        textStyle: { color: t.text, fontSize: 11 },
        formatter: (params: { data?: unknown }) => {
          const p = params.data as BarPoint | undefined;
          if (!p?.observation) return '';
          const o = p.observation;
          return [
            `<b>${o.entity}</b> · ${o.period}`,
            `指引 / 实际：${o.value_display}`,
            `${o.direction === 'up' ? '上调' : o.direction === 'down' ? '下调' : '持平'} ｜ 发布 ${o.published_at}`,
            `<span style="color:${t.text2}">${o.remark}</span>`,
          ].join('<br/>');
        },
      },
      xAxis: {
        type: 'category',
        data: vendors.map((x) => x.entity),
        axisLabel: { color: t.text2, fontSize: 10, interval: 0, rotate: 22 },
        axisLine: { lineStyle: { color: t.axis } },
      },
      yAxis: {
        type: 'value',
        name: '十亿美元',
        nameTextStyle: { color: t.text2, fontSize: 10 },
        axisLabel: { color: t.text2, fontSize: 10 },
        axisLine: { lineStyle: { color: t.axis } },
        splitLine: { lineStyle: { color: t.split, type: 'dashed' } },
      },
      series: [
        {
          type: 'bar',
          name: 'Capex 指引',
          barMaxWidth: 38,
          data,
          label: {
            show: true,
            position: 'top',
            color: t.text,
            fontSize: 10,
            formatter: (params: { value?: unknown }) => fmtNum(params.value as number, 0),
          },
        },
      ],
    };
  }, [vendors, t]);

  const { ref, chartRef } = useEChart(option);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const handler = (params: { data?: unknown }) => {
      const p = params.data as BarPoint | undefined;
      if (!p?.observation) return;
      const o = p.observation;
      onOpen({
        kind: 'evidence',
        title: o.title,
        state: o.state,
        detail: o.remark,
        source: o.source,
        id: o.evidence_id,
        published_at: o.published_at,
      });
    };
    chart.on('click', handler);
    return () => {
      chart.off('click', handler);
    };
  }, [chartRef, onOpen]);

  return <div ref={ref} className="h-[270px] w-full" role="img" aria-label="L1 六大厂 Capex 交互柱图" />;
}
