import { useMemo, useState } from 'react';
import type { AnnualYear, UpstreamAnnual } from '../../types/c2c';
import type { ThemeName } from '../../hooks/useTheme';
import { useEChart } from '../../hooks/useEChart';
import { getChartTheme } from '../../utils/chartTheme';
import { fmtNum } from '../../utils/format';
import type { ECOption } from './echartsSetup';

interface Props {
  data: UpstreamAnnual | null;
  theme: ThemeName;
}

interface BandPoint {
  value: [number, number, number, number, number, number, number];
  year: string;
  info: AnnualYear;
}

interface CustomApi {
  value(dim: number): number;
  coord(data: number[]): number[];
}

export function AnnualBandChart({ data, theme }: Props) {
  const names = Object.keys(data?.indices ?? {});
  const [name, setName] = useState(names[0] ?? '');
  const t = getChartTheme(theme);
  const activeName = names.includes(name) ? name : names[0] ?? '';

  const option = useMemo<ECOption>(() => {
    if (!data || !activeName) return {};
    const index = data.indices[activeName];
    const years = Object.keys(index.years).sort();
    const points: BandPoint[] = years.map((y, i) => {
      const v = index.years[y];
      return {
        value: [i, v.annual_low, v.annual_high, v.low_band_low, v.low_band_high, v.high_band_low, v.high_band_high],
        year: y,
        info: v,
      };
    });

    const bounds: number[] = years.flatMap((y) => {
      const v = index.years[y];
      return [v.annual_low, v.annual_high, v.low_band_low, v.low_band_high, v.high_band_low, v.high_band_high];
    });
    const live = data.live[activeName];
    if (live) {
      bounds.push(live.low_anchor, live.high_anchor, live.ytd_low_close, live.ytd_high_close, live.last_close);
    }
    const rawMin = bounds.length ? Math.min(...bounds) : 0;
    const rawMax = bounds.length ? Math.max(...bounds) : 100;
    const padding = (rawMax - rawMin) * 0.07 || 1;
    const yMin = rawMin - padding;
    const yMax = rawMax + padding;

    const renderItem = (_params: unknown, api: CustomApi) => {
      const x = api.value(0);
      const low = api.value(1);
      const high = api.value(2);
      const lowBL = Math.min(api.value(3), api.value(4));
      const lowBH = Math.max(api.value(3), api.value(4));
      const highBL = Math.min(api.value(5), api.value(6));
      const highBH = Math.max(api.value(5), api.value(6));

      const [cx, yLow] = api.coord([x, low]);
      const [, yHigh] = api.coord([x, high]);
      const [, yLowBL] = api.coord([x, lowBL]);
      const [, yLowBH] = api.coord([x, lowBH]);
      const [, yHighBL] = api.coord([x, highBL]);
      const [, yHighBH] = api.coord([x, highBH]);
      const [cxNext] = api.coord([Math.min(x + 1, years.length - 1), low]);
      const [cxPrev] = api.coord([Math.max(x - 1, 0), low]);
      const span = Math.abs(cxNext - cx) || Math.abs(cx - cxPrev) || 16;
      const w = Math.max(5, Math.min(22, span * 0.55));

      return {
        type: 'group',
        children: [
          {
            type: 'rect',
            shape: { x: cx - w / 2, y: yLowBH, width: w, height: Math.max(1, yLowBL - yLowBH) },
            style: { fill: t.down, opacity: 0.16 },
          },
          {
            type: 'rect',
            shape: { x: cx - w / 2, y: yHighBH, width: w, height: Math.max(1, yHighBL - yHighBH) },
            style: { fill: t.up, opacity: 0.16 },
          },
          {
            type: 'rect',
            shape: { x: cx - 1, y: yHigh, width: 2, height: Math.max(1, yLow - yHigh) },
            style: { fill: t.accent, opacity: 0.85 },
          },
          {
            type: 'rect',
            shape: { x: cx - w / 2, y: yHigh - 1, width: w, height: 2 },
            style: { fill: t.up },
          },
          {
            type: 'rect',
            shape: { x: cx - w / 2, y: yLow - 1, width: w, height: 2 },
            style: { fill: t.down },
          },
        ],
      };
    };

    return {
      animationDuration: 500,
      grid: { left: 58, right: 22, top: 24, bottom: 44 },
      tooltip: {
        trigger: 'item',
        backgroundColor: t.surface,
        borderColor: t.axis,
        textStyle: { color: t.text, fontSize: 11 },
        formatter: (params: { data?: unknown }) => {
          const p = params.data as BandPoint | undefined;
          if (!p?.info) return '';
          const v = p.info;
          const amp = v.annual_low > 0 ? ((v.annual_high - v.annual_low) / v.annual_low) * 100 : null;
          return [
            `<b>${p.year}</b> · 振幅 ${amp == null ? '—' : `${amp.toFixed(1)}%`}`,
            `年内低 ${fmtNum(v.annual_low)}（${v.annual_low_date}）`,
            `年内高 ${fmtNum(v.annual_high)}（${v.annual_high_date}）`,
            `低点 ±5% 锚定带 ${fmtNum(v.low_band_low)} ～ ${fmtNum(v.low_band_high)}`,
            `高点 ±5% 锚定带 ${fmtNum(v.high_band_low)} ～ ${fmtNum(v.high_band_high)}`,
          ].join('<br/>');
        },
      },
      xAxis: {
        type: 'category',
        data: years,
        axisLabel: { color: t.text2, fontSize: 10, interval: 0, rotate: years.length > 8 ? 35 : 0 },
        axisLine: { lineStyle: { color: t.axis } },
      },
      yAxis: {
        type: 'value',
        // 范围必须纳入逐年高低点与上游 ±5% 锚定带，并上下各留 7% 安全留白，
        // 否则 2021 / 2026 年内高点会被顶边裁切（不得只按收盘价推算）
        min: yMin,
        max: yMax,
        name: '点位',
        nameTextStyle: { color: t.text2, fontSize: 10 },
        axisLabel: { color: t.text2, fontSize: 10 },
        axisLine: { lineStyle: { color: t.axis } },
        splitLine: { lineStyle: { color: t.split, type: 'dashed' } },
      },
      series: [
        {
          type: 'custom',
          name: activeName,
          renderItem,
          data: points,
        },
      ],
    };
  }, [data, activeName, t]);

  const { ref } = useEChart(option);
  const live = data?.live[activeName];

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {names.map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => setName(n)}
            className={`chip ${n === activeName ? 'border-accent text-accent' : ''}`}
          >
            {n}
          </button>
        ))}
      </div>
      {live && (
        <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-ink-3">
          <span>收盘层 {live.last_date}：收 {fmtNum(live.last_close)}</span>
          <span>年内低 {fmtNum(live.ytd_low_close)}（{live.ytd_low_date}）</span>
          <span>年内高 {fmtNum(live.ytd_high_close)}（{live.ytd_high_date}）</span>
          <span className="chip chip-l">{live.zone}</span>
        </div>
      )}
      <div ref={ref} className="h-[300px] w-full" role="img" aria-label="2016-2026逐年高低点区间带" />
      <div className="mt-1 text-[10px] text-ink-3">
        [C] 上游收盘层 {data?.meta.gen_date ?? '—'}；与 LIVE 盘中快照跨日并列，绝不混算。虚色带为 ±5% 低点 / 高点锚定带。
      </div>
    </div>
  );
}
