import { useEffect, useRef } from 'react';
import type { MutableRefObject, RefObject } from 'react';
import type { EChartsType } from 'echarts/core';
import { echarts, type ECOption } from '../components/charts/echartsSetup';

/** 统一的 ECharts 生命周期：初始化 / setOption / 自适应 / 卸载 */
export function useEChart(option: ECOption): {
  ref: RefObject<HTMLDivElement>;
  chartRef: MutableRefObject<EChartsType | null>;
} {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<EChartsType | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: 'canvas' });
    chartRef.current = chart;
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    chartRef.current?.setOption(option, true);
  }, [option]);

  return { ref, chartRef };
}
