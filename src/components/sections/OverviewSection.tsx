import { useMemo, useState } from 'react';
import { LayoutList, TrendingDown } from 'lucide-react';
import type { ThemeName } from '../../hooks/useTheme';
import type {
  DrawerPayload,
  LiveEquityRow,
  SnapshotData,
  SnapshotIndexItem,
  UpstreamAnnual,
} from '../../types/c2c';
import type { DiffResult } from '../../utils/diff';
import { DrawdownStripChart } from '../charts/DrawdownStripChart';
import { MispricingRadar } from '../charts/MispricingRadar';
import { MarketDataTable } from '../tables/MarketDataTable';

interface Props {
  snapshot: SnapshotData | null;
  indexItem: SnapshotIndexItem | null;
  annual: UpstreamAnnual | null;
  diff: DiffResult;
  theme: ThemeName;
  onOpen: (payload: DrawerPayload) => void;
}

type SubKey = 'broad' | 'l2etf' | 'l3etf' | 'l2stock' | 'l3stock' | 'metalstock' | 'metaletf';
interface SubTable {
  key: SubKey;
  id: string;
  label: string;
  title: string;
  note: string;
  rows: LiveEquityRow[];
}

export function upstreamFutures(annual: UpstreamAnnual | null): LiveEquityRow[] {
  const blank = {
    prev_close: null, chg_pct: null, ytd_pct: null, d60_pct: null,
    hi52: null, lo52: null, dd_hi52_pct: null, up_lo52_pct: null,
    hi3y: null, lo3y: null, w3_pos_pct: null, pe_ttm: null, pb: null,
    cap_yi: null, float_cap_yi: null,
  };
  return ['IC主力连续', 'IM主力连续'].flatMap((key) => {
    const live = annual?.live[key];
    if (!live) return [];
    return [{
      ...blank,
      code: annual?.indices[key]?.code ?? key,
      name: key,
      date: live.last_date,
      last: live.last_close,
      kline_src: '上游收盘层（未刷新）',
      asof_note: `上游 ${live.last_date}（未刷新）`,
    }];
  });
}

export function broadTable(s: SnapshotData | null, annual: UpstreamAnnual | null, intradayNote: string): SubTable {
  const liveFutures = s?.futures ?? [];
  const hasLiveFutures = liveFutures.length > 0;
  const rows = [...(s?.indices ?? []), ...(s?.etf_proxy ?? []), ...(hasLiveFutures ? liveFutures : upstreamFutures(annual))];
  const prefix = `${intradayNote}${s?._meta.window_caliber ?? ''}｜实时 ${s?.indices.length ?? 0} 指数 + ${s?.etf_proxy.length ?? 0} ETF 代理`;
  const stamp = `（${s?._meta.asof_date?.slice(5) ?? '—'} [L]）`;
  return {
    key: 'broad',
    id: 'tbl-broad',
    label: `② 宽基+代理 (${rows.length})`,
    title: `② 宽基指数 + ETF 代理（${rows.length} 行）`,
    note: hasLiveFutures
      ? `${prefix} + ${liveFutures.length} 股指期货主连${stamp}，全部已同步刷新。`
      : `${prefix}${stamp}；IC / IM 为上游 2026-11-30 收盘层（未刷新），实时列显示 —，两组时点不调和。`,
    rows,
  };
}

export function OverviewSection({ snapshot, indexItem, annual, diff, theme, onOpen }: Props) {
  const [tab, setTab] = useState<'tables' | 'drawdown' | 'radar'>('tables');
  const [sub, setSub] = useState<SubKey>('l2stock');
  const [expandAll, setExpandAll] = useState(false);
  const s = snapshot;

  const intradayNote = indexItem?.is_intraday
    ? `${indexItem.date} 现价为盘中快照，非全日收盘；`
    : '';

  const subTables = useMemo<SubTable[]>(() => [
    broadTable(s, annual, intradayNote),
    {
      key: 'l2etf',
      id: 'tbl-l2-etf',
      label: `③ L2 ETF (${s?.etfs.length ?? 0})`,
      title: '③ L2 板块 ETF',
      note: 'L2 板块 ETF 为研究主题映射，非账本观测；ETF 的 PE / PB 缺失一律显示 —。',
      rows: s?.etfs ?? [],
    },
    {
      key: 'l3etf',
      id: 'tbl-l3-etf',
      label: `③b L3 ETF (${s?.l3.etfs.length ?? 0})`,
      title: '③b L3 主题 ETF',
      note: `L3 七应用主题编排观察池：${s?.l3.etfs.length ?? 0} 行 / ${s?.l3.etf_unique.length ?? 0} 唯一，跨应用重复如实保留计次。`,
      rows: s?.l3.etfs ?? [],
    },
    {
      key: 'l2stock',
      id: 'tbl-l2-stock',
      label: `④ L2 个股 (${s?.stocks.length ?? 0}/${s?._meta.counts.stock_unique ?? 0})`,
      title: '④ L2 半导体个股',
      note: `${intradayNote}YTD / 近60日 / 距52周高 严格绑定 ytd_pct / d60_pct / dd_hi52_pct；${s?._meta.counts.stock_unique ?? 0} 只唯一标的。`,
      rows: s?.stocks ?? [],
    },
    {
      key: 'l3stock',
      id: 'tbl-l3-stock',
      label: `④b L3 个股 (${s?.l3.stocks.length ?? 0}/${s?.l3.stock_unique.length ?? 0})`,
      title: '④b L3 AI 应用个股',
      note: 'L3 个股为页面主题编排观察池（非账本观测），跨应用重复标的如实保留计次。',
      rows: s?.l3.stocks ?? [],
    },
    {
      key: 'metalstock',
      id: 'tbl-metal-stock',
      label: `④c 小金属 (${s?.metal.stocks.length ?? 0}/${s?.metal.stock_unique.length ?? 0})`,
      title: '④c 上游小金属个股',
      note: '第八赛道上游小金属：12 种金属按半导体实际用途人工归类，非账本观测。',
      rows: s?.metal.stocks ?? [],
    },
    {
      key: 'metaletf',
      id: 'tbl-metal-etf',
      label: `④c 小金属ETF (${s?.metal.etfs.length ?? 0})`,
      title: '④c-ETF 上游小金属 ETF',
      note: `${s?.metal.etfs.length ?? 0} 只小金属主题 ETF，缺失估值字段显示 —。`,
      rows: s?.metal.etfs ?? [],
    },
  ], [s, annual, intradayNote]);

  const visibleTables = expandAll ? subTables : subTables.filter((t) => t.key === sub);

  return (
    <section id="sec-overview" className="section-anchor mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="serif text-[17px] font-bold">零 · L4 三层穿透总览</h2>
          <p className="mt-0.5 text-[11px] text-ink-2">
            宽基 → 板块 ETF → 主题 ETF → 个股 → 上游小金属，全部直读 [L] 快照，点击任意行穿透标的档案。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 rounded-md border border-line bg-surface-2 p-0.5">
          {([
            ['tables', '专业看盘总表'],
            ['drawdown', '三层回撤梯度'],
            ['radar', '错杀雷达'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`rounded px-2.5 py-1 text-[11px] ${tab === key ? 'bg-surface font-semibold text-accent shadow-card' : 'text-ink-2'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'radar' ? (
        <div id="sec-radar" className="card p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] font-semibold">
              错杀雷达 · 基本面 / 估值 × 市场定价四象限
            </div>
            <span className="text-[10px] text-ink-3">悬停看详情 · 点击气泡开标的抽屉</span>
          </div>
          <MispricingRadar snapshot={snapshot} theme={theme} onOpen={onOpen} />
        </div>
      ) : tab === 'drawdown' ? (
        <div id="sec-drawdown" className="card p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] font-semibold">
              <TrendingDown size={14} className="text-down" /> 三层回撤梯度：宽基 / ETF 代理 · L2 板块 ETF · L2 唯一标的
            </div>
            <span className="text-[10px] text-ink-3">悬停看详情 · 点击圆点打开标的抽屉</span>
          </div>
          <DrawdownStripChart snapshot={snapshot} theme={theme} onOpen={onOpen} />
          <div className="mt-1 text-[10px] text-ink-3">
            [L] 快照 {indexItem?.quote_ts_bjt ?? '—'}；{indexItem?.is_intraday ? '盘中快照，非全日收盘' : '全日收盘'}。横轴为距 52 周高点回撤，越靠左越深。
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="card flex flex-wrap items-center gap-1.5 p-2">
            <LayoutList size={13} className="shrink-0 text-accent" />
            {subTables.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setSub(t.key)}
                className={`chip ${!expandAll && sub === t.key ? 'border-accent text-accent' : ''}`}
                aria-current={!expandAll && sub === t.key ? 'true' : undefined}
              >
                {t.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setExpandAll((v) => !v)}
              className={`chip ml-auto shrink-0 ${expandAll ? 'border-accent text-accent' : ''}`}
              aria-pressed={expandAll}
            >
              {expandAll ? '收起为单表' : '展开全部 7 表'}
            </button>
          </div>
          {visibleTables.map((t, i) => (
            <MarketDataTable
              key={t.id}
              id={t.id}
              title={t.title}
              note={t.note}
              rows={t.rows}
              onOpen={onOpen}
              diff={diff}
              searchId={i === 0 ? 'overview-search' : undefined}
            />
          ))}
        </div>
      )}
    </section>
  );
}
