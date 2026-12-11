import { useEffect, useMemo, useState } from 'react';
import type { DrawerPayload, LiveEquityRow, SnapshotData } from '../../types/c2c';
import type { ThemeName } from '../../hooks/useTheme';
import { useEChart } from '../../hooks/useEChart';
import { getChartTheme } from '../../utils/chartTheme';
import { fmtKeyPct, fmtNum, fmtPct, isNum, NA, numClass } from '../../utils/format';
import type { ECOption } from './echartsSetup';

interface Props {
  snapshot: SnapshotData | null;
  theme: ThemeName;
  onOpen: (payload: DrawerPayload) => void;
}

type LayerKey = 'l2' | 'metal' | 'l3';
type XKey = 'dd' | 'w3';
type YKey = 'pe' | 'd60';

interface RadarPoint {
  value: [number, number];
  name: string;
  row: LiveEquityRow;
  layer: LayerKey;
  symbolSize: number;
  itemStyle: { color: string; opacity: number; borderColor: string };
}

const LAYER_LABEL: Record<LayerKey, string> = {
  l2: 'L2 半导体',
  metal: '上游小金属',
  l3: 'L3 AI 应用',
};

function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** 基本面 / 估值 × 市场定价 错杀雷达（四象限气泡） */
export function MispricingRadar({ snapshot, theme, onOpen }: Props) {
  const [xKey, setXKey] = useState<XKey>('dd');
  const [yKey, setYKey] = useState<YKey>('pe');
  const [logPe, setLogPe] = useState(false);
  const [layer, setLayer] = useState<LayerKey | 'all'>('all');
  const [sector, setSector] = useState('');
  const t = getChartTheme(theme);

  const universe = useMemo(() => {
    const rows: { row: LiveEquityRow; layer: LayerKey }[] = [];
    if (snapshot) {
      const dedupe = new Set<string>();
      snapshot.stocks.forEach((r) => {
        if (dedupe.has(r.code)) return;
        dedupe.add(r.code);
        rows.push({ row: r, layer: 'l2' });
      });
      snapshot.metal.stock_unique.forEach((r) => {
        if (dedupe.has(r.code)) return;
        dedupe.add(r.code);
        rows.push({ row: r, layer: 'metal' });
      });
      snapshot.l3.stock_unique.forEach((r) => {
        if (dedupe.has(r.code)) return;
        dedupe.add(r.code);
        rows.push({ row: r, layer: 'l3' });
      });
    }
    return rows;
  }, [snapshot]);

  const sectorOptions = useMemo(() => {
    const set = new Set<string>();
    universe.forEach(({ row, layer: k }) => {
      if (layer !== 'all' && k !== layer) return;
      const v = k === 'l3' ? row.app : k === 'metal' ? row.metal : row.sector;
      if (v) set.add(v);
    });
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [universe, layer]);

  const filtered = useMemo(() => {
    return universe.filter(({ row, layer: k }) => {
      if (layer !== 'all' && k !== layer) return false;
      if (!sector) return true;
      const v = k === 'l3' ? row.app : k === 'metal' ? row.metal : row.sector;
      return v === sector;
    });
  }, [universe, layer, sector]);

  const points = useMemo<RadarPoint[]>(() => {
    const colors: Record<LayerKey, string> = { l2: t.accent, metal: t.amber, l3: t.purple };
    return filtered.flatMap(({ row, layer: k }) => {
      const x = xKey === 'dd' ? row.dd_hi52_pct : row.w3_pos_pct;
      const y = yKey === 'pe' ? row.pe_ttm : row.d60_pct;
      if (!isNum(x) || !isNum(y)) return [];
      if (yKey === 'pe' && (y as number) <= 0) return [];
      if (yKey === 'pe' && logPe && (y as number) <= 0) return [];
      const cap = isNum(row.cap_yi) ? row.cap_yi as number : null;
      return [{
        value: [x as number, y as number],
        name: row.name,
        row,
        layer: k,
        symbolSize: cap == null ? 9 : Math.max(8, Math.min(32, Math.sqrt(cap) * 0.9)),
        itemStyle: { color: colors[k], opacity: 0.78, borderColor: t.surface },
      }];
    });
  }, [filtered, xKey, yKey, logPe, t]);

  const warns = useMemo(
    () => filtered.filter(({ row }) => row.pe_ttm == null || row.pe_ttm < 0),
    [filtered],
  );

  const option = useMemo<ECOption>(() => {
    const xs = points.map((p) => p.value[0]);
    const ys = points.map((p) => p.value[1]);
    const mx = median(xs);
    const my = median(ys);
    const markData: Record<string, unknown>[] = [];
    if (mx != null) markData.push({ xAxis: mx });
    if (my != null) markData.push({ yAxis: my });
    const xName = xKey === 'dd' ? '距 52 周高点回撤 (%)' : '3 年位置分位 (0-100%)';
    const yName = yKey === 'pe' ? 'PE(TTM)' : '近 60 日涨跌幅 (%)';

    return {
      animationDuration: 400,
      grid: { left: 64, right: 28, top: 24, bottom: 48 },
      tooltip: {
        trigger: 'item',
        backgroundColor: t.surface,
        borderColor: t.axis,
        textStyle: { color: t.text, fontSize: 11 },
        formatter: (params: { data?: unknown }) => {
          const p = params.data as RadarPoint | undefined;
          if (!p?.row) return '';
          const r = p.row;
          return [
            `<b>${r.name}</b> <span style="color:${t.text2}">${r.code}</span> · ${LAYER_LABEL[p.layer]}`,
            `现价 ${fmtNum(r.last)} ｜ 今日 <span style="color:${r.chg_pct != null && r.chg_pct > 0 ? t.up : t.down}">${fmtPct(r.chg_pct)}</span>`,
            `距52周高 ${fmtKeyPct(r.dd_hi52_pct)} ｜ 3年位置 ${fmtPct(r.w3_pos_pct, 1, false)}`,
            `PE(TTM) ${fmtNum(r.pe_ttm)} ｜ 总市值 ${fmtNum(r.cap_yi)} 亿`,
          ].join('<br/>');
        },
      },
      xAxis: {
        type: 'value',
        name: xName,
        nameLocation: 'middle',
        nameGap: 28,
        scale: true,
        nameTextStyle: { color: t.text2, fontSize: 10 },
        axisLabel: { color: t.text2, fontSize: 10 },
        axisLine: { lineStyle: { color: t.axis } },
        splitLine: { lineStyle: { color: t.split, type: 'dashed' } },
      },
      yAxis: {
        type: yKey === 'pe' && logPe ? 'log' : 'value',
        name: yName,
        scale: true,
        min: yKey === 'pe' && logPe ? 1 : undefined,
        nameTextStyle: { color: t.text2, fontSize: 10 },
        axisLabel: { color: t.text2, fontSize: 10 },
        axisLine: { lineStyle: { color: t.axis } },
        splitLine: { lineStyle: { color: t.split, type: 'dashed' } },
      },
      series: [
        {
          type: 'scatter',
          name: '错杀雷达',
          data: points,
          emphasis: { scale: 1.35 },
          markLine: markData.length
            ? {
                silent: true,
                symbol: 'none',
                lineStyle: { color: t.text2, type: 'dashed', opacity: 0.55 },
                label: { color: t.text2, fontSize: 9 },
                data: markData,
              }
            : undefined,
          markArea: mx != null && my != null
            ? {
                silent: true,
                z: 12,
                itemStyle: { color: t.down, opacity: 0.07 },
                label: {
                  show: true,
                  position: 'insideBottomLeft',
                  distance: 8,
                  color: t.text,
                  fontSize: 10,
                  fontWeight: 'bold',
                  backgroundColor: theme === 'dark' ? 'rgba(18,24,36,0.88)' : 'rgba(255,255,255,0.88)',
                  borderColor: t.axis,
                  borderWidth: 1,
                  borderRadius: 4,
                  padding: [3, 6],
                  z: 20,
                  formatter: '深回调 × 低估值关注区',
                },
                data: [[{ xAxis: 'min', yAxis: 'min' }, { xAxis: mx, yAxis: my }]],
              }
            : undefined,
        },
      ],
    };
  }, [points, xKey, yKey, logPe, t]);

  const { ref, chartRef } = useEChart(option);
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const handler = (params: { data?: unknown }) => {
      const p = params.data as RadarPoint | undefined;
      if (p?.row) onOpen({ kind: 'equity', row: p.row, note: `错杀雷达 · ${LAYER_LABEL[p.layer]}` });
    };
    chart.on('click', handler);
    return () => {
      chart.off('click', handler);
    };
  }, [chartRef, onOpen]);

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-[10px]">
        <div className="flex gap-1 rounded border border-line p-0.5">
          {(['all', 'l2', 'metal', 'l3'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => { setLayer(k); setSector(''); }}
              className={`rounded px-1.5 py-0.5 ${layer === k ? 'bg-accent text-white' : 'text-ink-2'}`}
            >
              {k === 'all' ? '全部层级' : LAYER_LABEL[k]}
            </button>
          ))}
        </div>
        <select
          value={sector}
          onChange={(e) => setSector(e.target.value)}
          className="h-6 rounded border border-line bg-surface px-1 text-[10px]"
          aria-label="按赛道过滤错杀雷达"
        >
          <option value="">全部赛道 / 应用 / 金属</option>
          {sectorOptions.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
        <div className="flex gap-1 rounded border border-line p-0.5">
          <button type="button" onClick={() => setXKey('dd')} className={`rounded px-1.5 py-0.5 ${xKey === 'dd' ? 'bg-accent text-white' : 'text-ink-2'}`}>X: 距52周高</button>
          <button type="button" onClick={() => setXKey('w3')} className={`rounded px-1.5 py-0.5 ${xKey === 'w3' ? 'bg-accent text-white' : 'text-ink-2'}`}>X: 3年分位</button>
        </div>
        <div className="flex gap-1 rounded border border-line p-0.5">
          <button type="button" onClick={() => setYKey('pe')} className={`rounded px-1.5 py-0.5 ${yKey === 'pe' ? 'bg-accent text-white' : 'text-ink-2'}`}>Y: PE(TTM)</button>
          <button type="button" onClick={() => setYKey('d60')} className={`rounded px-1.5 py-0.5 ${yKey === 'd60' ? 'bg-accent text-white' : 'text-ink-2'}`}>Y: 近60日</button>
        </div>
        {yKey === 'pe' && (
          <label className="flex items-center gap-1 text-ink-2">
            <input type="checkbox" checked={logPe} onChange={(e) => setLogPe(e.target.checked)} />
            对数轴
          </label>
        )}
        <span className="ml-auto num text-ink-3">在册 {points.length} 个有效气泡 · 过滤后 {filtered.length} 行</span>
      </div>

      <div ref={ref} className="h-[400px] w-full" role="img" aria-label="错杀雷达四象限气泡图" />

      {yKey === 'pe' && points.length === 0 && filtered.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-surface-2 px-3 py-2 text-[11px] text-ink-2">
          <span>当前为历史收盘回填快照，按诚实口径不穿越今日 PE 估值（全部留空 —，非数据异常）。</span>
          <button
            type="button"
            onClick={() => setYKey('d60')}
            className="rounded border border-accent bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent hover:bg-accent/20"
          >
            切换 Y 轴为近 60 日涨跌
          </button>
        </div>
      )}

      <div className="mt-3 rounded border border-amber/40 bg-amber/5 p-2.5">
        <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-amber">
          <span>负 PE / 无估值警示带（不静默丢弃）</span>
          <span className="num">{warns.length} 条</span>
        </div>
        {warns.length ? (
          <div className="flex flex-wrap gap-1.5">
            {warns.slice(0, 18).map(({ row, layer: k }) => (
              <button
                key={`${row.code}-${k}`}
                type="button"
                onClick={() => onOpen({ kind: 'equity', row, note: `估值警示带 · ${LAYER_LABEL[k]}` })}
                className="chip hover:border-accent"
                title={`${row.name} PE(TTM)=${fmtNum(row.pe_ttm)}`}
              >
                {row.name} <span className="code-font text-ink-3">{row.code}</span>
                <span className={numClass(row.pe_ttm)}>PE {row.pe_ttm == null ? NA : fmtNum(row.pe_ttm)}</span>
              </button>
            ))}
            {warns.length > 18 && <span className="chip chip-na">另有 {warns.length - 18} 条未展开</span>}
          </div>
        ) : (
          <div className="text-[10px] text-ink-3">当前筛选下无负 PE / 空估值标的</div>
        )}
      </div>
    </div>
  );
}
