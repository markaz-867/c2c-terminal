import { useMemo, useState } from 'react';
import { TrendingDown } from 'lucide-react';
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

export function OverviewSection({ snapshot, indexItem, annual, diff, theme, onOpen }: Props) {
  const [tab, setTab] = useState<'tables' | 'drawdown' | 'radar'>('tables');
  const s = snapshot;

  /** IC / IM 为上游 2026-11-30 收盘层，未随 12-01 刷新；实时列必须留空 */
  const upstreamRows = useMemo<LiveEquityRow[]>(() => {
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
  }, [annual]);

  const windowNote = s?._meta.window_caliber ?? '';
  const intradayNote = indexItem?.is_intraday
    ? `${indexItem.date} 现价为盘中快照，非全日收盘；`
    : '';

  return (
    <section id="sec-overview" className="section-anchor mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="serif text-[17px] font-bold">零 · L4 三层穿透总览</h2>
          <p className="mt-0.5 text-[11px] text-ink-2">
            宽基 → 板块 ETF → 主题 ETF → 个股 → 上游小金属，全部直读 [L] 快照，点击任意行穿透标的档案。
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-md border border-line bg-surface-2 p-0.5">
          <button
            type="button"
            onClick={() => setTab('tables')}
            className={`rounded px-2.5 py-1 text-[11px] ${tab === 'tables' ? 'bg-surface font-semibold text-accent shadow-card' : 'text-ink-2'}`}
          >
            专业看盘总表
          </button>
          <button
            type="button"
            onClick={() => setTab('drawdown')}
            className={`rounded px-2.5 py-1 text-[11px] ${tab === 'drawdown' ? 'bg-surface font-semibold text-accent shadow-card' : 'text-ink-2'}`}
          >
            三层回撤梯度
          </button>
          <button
            type="button"
            onClick={() => setTab('radar')}
            className={`rounded px-2.5 py-1 text-[11px] ${tab === 'radar' ? 'bg-surface font-semibold text-accent shadow-card' : 'text-ink-2'}`}
          >
            错杀雷达
          </button>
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
        <div className="space-y-4">
          <MarketDataTable
            id="tbl-broad"
            title="② 宽基指数 + ETF 代理（15 行）"
            note={`${intradayNote}${windowNote}｜实时 ${s?.indices.length ?? 0} 指数 + ${s?.etf_proxy.length ?? 0} ETF 代理（12-01 [L]）；IC / IM 为上游 2026-11-30 收盘层（未刷新），实时列显示 —，两组时点不调和。`}
            rows={[...(s?.indices ?? []), ...(s?.etf_proxy ?? []), ...upstreamRows]}
            onOpen={onOpen}
            diff={diff}
            searchId="overview-search"
          />
          <MarketDataTable
            id="tbl-l2-etf"
            title="③ L2 板块 ETF"
            note="L2 板块 ETF 为研究主题映射，非账本观测；ETF 的 PE / PB 缺失一律显示 —。"
            rows={s?.etfs ?? []}
            onOpen={onOpen}
            diff={diff}
          />
          <MarketDataTable
            id="tbl-l3-etf"
            title="③b L3 主题 ETF"
            note={`L3 七应用主题编排观察池：${s?.l3.etfs.length ?? 0} 行 / ${s?.l3.etf_unique.length ?? 0} 唯一，跨应用重复如实保留计次。`}
            rows={s?.l3.etfs ?? []}
            onOpen={onOpen}
            diff={diff}
          />
          <MarketDataTable
            id="tbl-l2-stock"
            title="④ L2 半导体个股"
            note={`${intradayNote}YTD / 近60日 / 距52周高 严格绑定 ytd_pct / d60_pct / dd_hi52_pct；${s?._meta.counts.stock_unique ?? 0} 只唯一标的。`}
            rows={s?.stocks ?? []}
            onOpen={onOpen}
            diff={diff}
          />
          <MarketDataTable
            id="tbl-l3-stock"
            title="④b L3 AI 应用个股"
            note="L3 个股为页面主题编排观察池（非账本观测），跨应用重复标的如实保留计次。"
            rows={s?.l3.stocks ?? []}
            onOpen={onOpen}
            diff={diff}
          />
          <MarketDataTable
            id="tbl-metal-stock"
            title="④c 上游小金属个股"
            note="第八赛道上游小金属：12 种金属按半导体实际用途人工归类，非账本观测。"
            rows={s?.metal.stocks ?? []}
            onOpen={onOpen}
            diff={diff}
          />
          <MarketDataTable
            id="tbl-metal-etf"
            title="④c-ETF 上游小金属 ETF"
            note={`${s?.metal.etfs.length ?? 0} 只小金属主题 ETF，缺失估值字段显示 —。`}
            rows={s?.metal.etfs ?? []}
            onOpen={onOpen}
            diff={diff}
          />
        </div>
      )}
    </section>
  );
}
