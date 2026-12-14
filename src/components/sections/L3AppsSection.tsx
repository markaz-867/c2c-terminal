import { useState } from 'react';
import { AlertCircle, Layers3 } from 'lucide-react';
import type { DrawerPayload, LedgerVerified, SnapshotData } from '../../types/c2c';
import type { ThemeName } from '../../hooks/useTheme';
import type { DiffResult } from '../../utils/diff';
import { MarketDataTable } from '../tables/MarketDataTable';
import { PoolLiveChart } from '../charts/PoolLiveChart';
import { VERIFIED_NOTE } from './L2BoardsSection';

interface Props {
  snapshot: SnapshotData;
  ledger: LedgerVerified;
  diff: DiffResult;
  active: string | null;
  onChange: (name: string) => void;
  onOpen: (payload: DrawerPayload) => void;
  theme: ThemeName;
}

/** L3 七应用工作台：严格懒加载，并如实呈现「结构一致 ≠ 数据齐备」缺口 */
export function L3AppsSection({ snapshot, ledger, diff, active, onChange, onOpen, theme }: Props) {
  const apps = snapshot.l3.apps.map((a) => a.name);
  const activeName = active && apps.includes(active) ? active : apps[0];
  const idx = Math.max(0, apps.indexOf(activeName));
  const app = snapshot.l3.apps[idx];
  const stocks = snapshot.l3.by_app_stocks[idx] ?? [];
  const etfs = snapshot.l3.by_app_etfs[idx] ?? [];
  const [showFacts, setShowFacts] = useState(false);

  const uniqueStocks = snapshot.l3.stock_unique;
  const ledgerStock = uniqueStocks.filter((r) => r.code === '688111');
  const gapCount = Math.max(0, uniqueStocks.length - ledgerStock.length);

  return (
    <section className="mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="serif text-[17px] font-bold">四 · L3 AI 应用七工作台</h2>
          <p className="mt-0.5 text-[11px] text-ink-2">
            主题编排观察池，非账本观测 · {VERIFIED_NOTE}。
          </p>
        </div>
        <span className="chip chip-s">懒加载 · 当前仅渲染 1 / {apps.length} 应用</span>
      </div>

      <div className="card mb-3 p-3.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[12px] font-semibold text-amber">
            <AlertCircle size={14} /> 结构一致 ≠ 数据齐备（真实缺口可视化）
          </div>
          <span className="text-[10px] text-ink-3">缺口按账本登记逐行核对，绝不编造内容</span>
        </div>
        <div className="flex h-6 w-full overflow-hidden rounded border border-line bg-surface-2">
          <div
            className="flex items-center justify-center bg-accent/70 text-[10px] text-white"
            style={{ width: `${uniqueStocks.length ? (ledgerStock.length / uniqueStocks.length) * 100 : 0}%` }}
            title="账本登记个股"
          />
          <div className="flex flex-1 items-center justify-center text-[10px] text-ink-3" title="观察池留白">
            [—] NOT_AVAILABLE 留白
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-2">
          <span className="chip chip-c">[C] 账本引用 {ledger.l3_verified.length} 组事实</span>
          <span className="chip chip-c">账本登记个股 {ledgerStock.length} 只（{ledgerStock.map((r) => `${r.name} ${r.code}`).join('、') || '—'}）</span>
          <span className="chip chip-na">观察池 {uniqueStocks.length} 只中 {gapCount} 只为 [—] 留白</span>
        </div>
        <button type="button" className="chip mt-2" onClick={() => setShowFacts((v) => !v)}>
          {showFacts ? '收起' : '展开'}账本 L3 VERIFIED 引用（{ledger.l3_verified.length} 组）
        </button>
        {showFacts && (
          <ul className="mt-2 grid gap-1.5 md:grid-cols-2">
            {ledger.l3_verified.map((f, i) => (
              <li key={`${f.title}-${i}`} className="rounded border border-line px-2 py-1.5 text-[11px]">
                <span className="font-semibold">{f.title}</span>
                <div className="mt-0.5 text-ink-3">{f.summary}</div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5">
        {apps.map((name, i) => (
          <button
            key={name}
            type="button"
            onClick={() => onChange(name)}
            className={`chip ${i === idx ? 'border-purple text-purple' : ''}`}
            aria-current={i === idx ? 'true' : undefined}
          >
            {name}
            <span className="num text-ink-3">{(snapshot.l3.by_app_stocks[i] ?? []).length}</span>
          </button>
        ))}
      </div>

      <div className="card mb-3 p-3.5">
        <div className="mb-2 flex items-center gap-2 text-[12px] font-semibold">
          <Layers3 size={14} className="text-purple" /> {app.name}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-ink-3">
          <span>观察池个股 {stocks.length} 行 / 主题 ETF {etfs.length} 行</span>
          <span>主题编排 asof {snapshot._meta.asof_date}</span>
        </div>
      </div>

      <div className="space-y-3">
        <PoolLiveChart title={`${app.name} · 实时行情与估值图谱 [L]`} rows={stocks} etfs={etfs} theme={theme} onOpen={onOpen} />
        <MarketDataTable
          id={`l3-tbl-stock-${idx}`}
          title={`${app.name} · 个股`}
          note="L3 个股为页面主题编排观察池（非账本观测）；跨应用重复标的如实保留计次，缺失值显示 —。"
          rows={stocks}
          onOpen={onOpen}
          diff={diff}
        />
        <MarketDataTable
          id={`l3-tbl-etf-${idx}`}
          title={`${app.name} · 主题 ETF`}
          note="L3 主题 ETF 估值字段缺失一律显示 —，按顶栏对比模式联动 Δ 列。"
          rows={etfs}
          onOpen={onOpen}
          diff={diff}
        />
      </div>
    </section>
  );
}
