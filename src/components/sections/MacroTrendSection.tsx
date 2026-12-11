import { useEffect, useMemo, useState } from 'react';
import { Activity, CalendarRange, Thermometer } from 'lucide-react';
import type {
  DrawerPayload,
  LiveEquityRow,
  SnapshotData,
  ThermoItem,
  Trend12mData,
  UpstreamAnnual,
  WarningItem,
} from '../../types/c2c';
import type { ThemeName } from '../../hooks/useTheme';
import { useEChart } from '../../hooks/useEChart';
import { getChartTheme } from '../../utils/chartTheme';
import { fmtPct } from '../../utils/format';
import { AnnualBandChart } from '../charts/AnnualBandChart';
import { Trend12mChart } from '../charts/Trend12mChart';
import type { ECOption } from '../charts/echartsSetup';

interface Props {
  trend: Trend12mData | null;
  annual: UpstreamAnnual | null;
  thermo: ThermoItem[];
  warnings: WarningItem[];
  snapshot: SnapshotData | null;
  theme: ThemeName;
  onOpen: (payload: DrawerPayload) => void;
}

type SortKey = 'w3' | 'dd' | 'up';

interface ThermoPoint {
  value: number;
  item: ThermoItem;
}

export function MacroTrendSection({ trend, annual, thermo, warnings, snapshot, theme, onOpen }: Props) {
  return (
    <section id="sec-macro" className="section-anchor mb-8">
      <div className="mb-3">
        <h2 className="serif text-[17px] font-bold">六 · 宏观趋势与周期定位</h2>
        <p className="mt-0.5 text-[11px] text-ink-2">
          12 个月指数趋势 · 11 年逐年区间带 · 3 年板块温度计；跨日基准逐处标注，不做算术调和。
        </p>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="card p-3.5">
          <div className="mb-2 flex items-center gap-2 text-[12px] font-semibold">
            <Activity size={14} className="text-accent" /> 三大指数 12 个月趋势
          </div>
          <Trend12mChart data={trend} theme={theme} />
        </div>
        <div className="card p-3.5">
          <div className="mb-2 flex items-center gap-2 text-[12px] font-semibold">
            <CalendarRange size={14} className="text-purple" /> 2016–2026 逐年高低点（5 品种）
          </div>
          <AnnualBandChart data={annual} theme={theme} />
        </div>
      </div>
      <div className="mt-4">
        <ThermoPanel
          thermo={thermo}
          warnings={warnings}
          snapshot={snapshot}
          theme={theme}
          onOpen={onOpen}
        />
      </div>
    </section>
  );
}

function ThermoPanel({
  thermo,
  warnings,
  snapshot,
  theme,
  onOpen,
}: {
  thermo: ThermoItem[];
  warnings: WarningItem[];
  snapshot: SnapshotData | null;
  theme: ThemeName;
  onOpen: (payload: DrawerPayload) => void;
}) {
  const [sortKey, setSortKey] = useState<SortKey>('w3');
  const t = getChartTheme(theme);

  const sorted = useMemo(() => {
    const list = [...thermo];
    if (sortKey === 'w3') list.sort((a, b) => a.w3_pos_pct - b.w3_pos_pct);
    if (sortKey === 'dd') list.sort((a, b) => a.dd_hi3y_pct - b.dd_hi3y_pct);
    if (sortKey === 'up') list.sort((a, b) => b.up_lo3y_pct - a.up_lo3y_pct);
    return list;
  }, [thermo, sortKey]);

  const rowMap = useMemo(() => {
    const map = new Map<string, LiveEquityRow>();
    if (!snapshot) return map;
    [...snapshot.indices, ...snapshot.etf_proxy, ...snapshot.etfs, ...snapshot.stocks, ...snapshot.l3.etfs]
      .forEach((r) => map.set(r.code, r));
    return map;
  }, [snapshot]);

  const field = sortKey === 'w3' ? 'w3_pos_pct' : sortKey === 'dd' ? 'dd_hi3y_pct' : 'up_lo3y_pct';
  const axisName = sortKey === 'w3' ? '3 年位置 (%)' : sortKey === 'dd' ? '距 3 年高点 (%)' : '距 3 年低点 (%)';

  const option = useMemo<ECOption>(() => {
    const values: ThermoPoint[] = sorted.map((item) => ({ value: item[field], item }));
    const reversed = [...values].reverse();
    return {
      animationDuration: 500,
      grid: { left: 104, right: 56, top: 12, bottom: 36 },
      tooltip: {
        trigger: 'item',
        backgroundColor: t.surface,
        borderColor: t.axis,
        textStyle: { color: t.text, fontSize: 11 },
        formatter: (params: { data?: unknown }) => {
          const p = params.data as ThermoPoint | undefined;
          if (!p?.item) return '';
          const v = p.item;
          return [
            `<b>${v.name}</b> <span style="color:${t.text2}">${v.code}</span>`,
            `3 年位置 ${fmtPct(v.w3_pos_pct, 1, false)} ｜ 距高点 ${fmtPct(v.dd_hi3y_pct, 1, false)}`,
            `距低点 ${fmtPct(v.up_lo3y_pct, 1, false)}`,
            `区间 ${v.range_text}`,
            `<span style="color:${t.text2}">${v.asof}</span>`,
          ].join('<br/>');
        },
      },
      xAxis: {
        type: 'value',
        name: axisName,
        nameLocation: 'middle',
        nameGap: 22,
        nameTextStyle: { color: t.text2, fontSize: 10 },
        axisLabel: { color: t.text2, fontSize: 10 },
        axisLine: { lineStyle: { color: t.axis } },
        splitLine: { lineStyle: { color: t.split, type: 'dashed' } },
      },
      yAxis: {
        type: 'category',
        data: reversed.map((v) => v.item.name),
        axisLabel: { color: t.text, fontSize: 10 },
        axisLine: { lineStyle: { color: t.axis } },
        axisTick: { show: false },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 12,
          data: reversed,
          itemStyle: { color: sortKey === 'dd' ? t.down : t.accent, borderRadius: [0, 3, 3, 0] },
          label: {
            show: true,
            position: 'right',
            color: t.text2,
            fontSize: 9,
            formatter: (params: { value?: unknown }) => {
              const v = params.value;
              return typeof v === 'number' ? v.toFixed(1) : '—';
            },
          },
        },
      ],
    };
  }, [sorted, field, axisName, sortKey, t]);

  const { ref, chartRef } = useEChart(option);
  const reversedItems = useMemo(() => [...sorted].reverse(), [sorted]);
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const handler = (params: { dataIndex?: number }) => {
      const p = params.dataIndex ?? -1;
      const item = reversedItems[p];
      if (!item) return;
      const row = rowMap.get(item.code);
      if (row) onOpen({ kind: 'equity', row, note: `板块温度计 · ${item.group}` });
    };
    chart.on('click', handler);
    return () => {
      chart.off('click', handler);
    };
  }, [chartRef, rowMap, reversedItems, onOpen]);

  const lagNote = warnings.find((w) => w.key === 'sector_lag')?.text ?? '';
  const asofNote = thermo[0]?.asof ?? '';

  return (
    <div className="card p-3.5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[12px] font-semibold">
          <Thermometer size={14} className="text-amber" /> 3 年板块位置温度计 · {sorted.length} 项
        </div>
        <div className="flex gap-1 rounded border border-line p-0.5">
          {([
            ['w3', '按 3 年位置'],
            ['dd', '按距高点'],
            ['up', '按距低点'],
          ] as [SortKey, string][]).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setSortKey(k)}
              className={`rounded px-2 py-0.5 text-[10px] ${sortKey === k ? 'bg-accent text-white' : 'text-ink-2'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div ref={ref} className="h-[430px] w-full" role="img" aria-label="3年板块位置温度计" />
      <div className="mt-2 space-y-1 text-[10px] leading-relaxed text-ink-3">
        <div>C 账本 · {asofNote}</div>
        {lagNote && <div className="chip chip-l">上游 11-10 提示：{lagNote}</div>}
        <div>区间文本直读上游；点击条形打开对应 ETF 标的档案。</div>
      </div>
    </div>
  );
}
