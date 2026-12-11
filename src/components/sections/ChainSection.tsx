import { useMemo, useState } from 'react';
import { ArrowUpRight, GitBranch, Info } from 'lucide-react';
import type { DrawerPayload, LedgerVerified, LiveEquityRow, SnapshotData } from '../../types/c2c';
import type { ThemeName } from '../../hooks/useTheme';
import { compareNullable } from '../../utils/diff';
import { fmtKeyPct, fmtNum, fmtPct, isNum, NA, numClass } from '../../utils/format';
import { ConductionGraph, type GraphSelection } from '../charts/ConductionGraph';

interface Props {
  ledger: LedgerVerified;
  snapshot: SnapshotData;
  theme: ThemeName;
  onOpen: (payload: DrawerPayload) => void;
  onNavigate: (where: 'l2' | 'l3', target: string) => void;
}

function median(values: number[]): number | null {
  const v = values.filter(isNum);
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** 一 · 可交互四层传导图谱 + 链路穿透聚合卡 */
export function ChainSection({ ledger, snapshot, theme, onOpen, onNavigate }: Props) {
  const [selection, setSelection] = useState<GraphSelection | null>(null);

  const stats = useMemo(() => {
    if (!selection) return null;
    const pool = selection.pool;
    const dd = pool.map((r) => r.dd_hi52_pct).filter(isNum) as number[];
    const pe = pool.map((r) => r.pe_ttm).filter((v): v is number => isNum(v) && v > 0);
    const ranked = [...pool].sort((a, b) => compareNullable(b.chg_pct, a.chg_pct, 'asc'));
    return {
      pool,
      avgDd: dd.length ? dd.reduce((a, b) => a + b, 0) / dd.length : null,
      medPe: median(pe),
      best: ranked.slice(0, 3),
      worst: ranked.slice(-3).reverse(),
    };
  }, [selection]);

  const jumpTarget = () => {
    if (!selection) return;
    const base = selection.name.replace(/池$/, '');
    if (selection.layer === 'L1') {
      document.getElementById('sec-l1')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    const isL2 = Object.keys(ledger.l2_verified_by_sector).includes(base)
      || snapshot.metal.metals.includes(base);
    onNavigate(isL2 ? 'l2' : 'l3', base);
  };

  return (
    <section className="mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="serif text-[17px] font-bold">一 · 可交互四层传导图谱</h2>
          <p className="mt-0.5 text-[11px] text-ink-2">
            点击任意节点，上下游路径高亮并在下方穿透至 A 股定价池。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="chip chip-s">结构映射路径 [S] · 非实证因果权重</span>
          <span className="chip">{ledger.conduction_edges.length} 条登记边</span>
        </div>
      </div>

      <div className="card p-3.5">
        <ConductionGraph
          ledger={ledger}
          snapshot={snapshot}
          theme={theme}
          selected={selection?.id ?? null}
          onSelect={setSelection}
        />
      </div>

      <div className="card mt-3 p-4">
        {!selection || !stats ? (
          <div className="flex items-center gap-2 text-[11px] text-ink-3">
            <Info size={14} />
            点击图谱中的节点，查看关联标的清单、平均回撤、中位 PE 与今日最强 / 最弱 Top3。
          </div>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <GitBranch size={14} className="text-accent" />
                <span className="text-[13px] font-bold">{selection.name}</span>
                <span className={`chip ${selection.layer === 'L3' ? 'chip-s' : 'chip-c'}`}>{selection.layer}</span>
                <span className="chip chip-l">{snapshot._meta.asof_date}</span>
                <span className="text-[10px] text-ink-3">链路穿透聚合卡</span>
              </div>
              <button type="button" className="chip" onClick={jumpTarget}>
                进入所属深度工作台 <ArrowUpRight size={12} />
              </button>
            </div>

            <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4">
              <Stat label="关联定价标的" value={`${stats.pool.length}`} unit="只" />
              <Stat label="平均距52周高" value={fmtKeyPct(stats.avgDd)} tone={numClass(stats.avgDd)} />
              <Stat label="中位 PE(TTM)" value={fmtNum(stats.medPe)} />
              <Stat label="今日均涨跌" value={fmtPct(
                stats.pool.map((r) => r.chg_pct).filter(isNum).length
                  ? stats.pool.map((r) => r.chg_pct).filter(isNum).reduce((a, b) => a + b, 0) / stats.pool.map((r) => r.chg_pct).filter(isNum).length
                  : null,
              )} />
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <TopList title="今日最强 Top3" rows={stats.best} onOpen={onOpen} up />
              <TopList title="今日最弱 Top3" rows={stats.worst} onOpen={onOpen} />
            </div>

            {stats.pool.length > 0 && (
              <details className="mt-3">
                <summary className="cursor-pointer text-[11px] font-semibold text-ink-2">
                  关联标的清单（{stats.pool.length} 只）· 点击查看档案
                </summary>
                <div className="mt-2 grid max-h-[240px] gap-1.5 overflow-y-auto sm:grid-cols-2 scrollbar-thin">
                  {stats.pool.map((r, i) => (
                    <button
                      key={`${r.code}-${i}`}
                      type="button"
                      onClick={() => onOpen({ kind: 'equity', row: r })}
                      className="flex items-center justify-between rounded border border-line px-2 py-1 text-left text-[11px] hover:border-accent"
                    >
                      <span className="truncate">{r.name} <span className="code-font text-ink-3">{r.code}</span></span>
                      <span className={`num shrink-0 ${numClass(r.chg_pct)}`}>{fmtPct(r.chg_pct)}</span>
                    </button>
                  ))}
                </div>
              </details>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function Stat({ label, value, unit, tone }: { label: string; value: string; unit?: string; tone?: string }) {
  return (
    <div className="rounded border border-line bg-surface-2/50 p-2">
      <div className="text-[10px] text-ink-3">{label}</div>
      <div className={`num mt-1 text-[15px] font-semibold ${tone ?? ''}`}>
        {value} {unit && <span className="text-[10px] font-normal text-ink-3">{unit}</span>}
      </div>
    </div>
  );
}

function TopList({ title, rows, onOpen, up = false }: {
  title: string;
  rows: LiveEquityRow[];
  onOpen: (p: DrawerPayload) => void;
  up?: boolean;
}) {
  return (
    <div>
      <div className={`mb-1.5 text-[11px] font-semibold ${up ? 'text-up' : 'text-down'}`}>{title}</div>
      <div className="space-y-1">
        {rows.map((r, i) => (
          <button
            key={`${r.code}-${i}`}
            type="button"
            onClick={() => onOpen({ kind: 'equity', row: r })}
            className="flex w-full items-center justify-between gap-2 rounded border border-line px-2 py-1.5 text-left text-[11px] hover:border-accent"
          >
            <span className="min-w-0 truncate">{r.name} <span className="code-font text-ink-3">{r.code}</span></span>
            <span className={`num shrink-0 ${numClass(r.chg_pct)}`}>{fmtPct(r.chg_pct) === NA ? NA : fmtPct(r.chg_pct)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
