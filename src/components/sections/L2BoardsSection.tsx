import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Layers3 } from 'lucide-react';
import type {
  BoardsData,
  DrawerPayload,
  LedgerVerified,
  MatrixCell,
  SnapshotData,
} from '../../types/c2c';
import type { DiffResult } from '../../utils/diff';
import { MarketDataTable } from '../tables/MarketDataTable';

interface Props {
  boards: BoardsData;
  ledger: LedgerVerified;
  snapshot: SnapshotData;
  diff: DiffResult;
  active: string | null;
  onChange: (key: string) => void;
  onOpen: (payload: DrawerPayload) => void;
}

export const VERIFIED_NOTE = '账本 VERIFIED（L2 18 条 / L3 13 条，按模块引用展开为 58 / 7 组）';

const stripMd = (s: string) => s.replace(/\*\*/g, '');

function gradeOf(g: string): 'F' | 'I' | 'O' {
  return g === '事实' ? 'F' : g === '推断' ? 'I' : 'O';
}

/** L2 八赛道深度工作台：严格懒加载，同一时刻只渲染一个赛道 */
export function L2BoardsSection({ boards, ledger, snapshot, diff, active, onChange, onOpen }: Props) {
  const sectorKeys = useMemo(() => Object.keys(ledger.l2_verified_by_sector), [ledger]);
  const boardOf = (key: string) =>
    boards.l2_boards.find((b) => b.title.replace(/\s/g, '').includes(key)) ?? null;

  const activeKey = active && sectorKeys.includes(active) ? active : sectorKeys[0];
  const board = boardOf(activeKey);
  const cells: MatrixCell[] = boards.matrices_by_sector[activeKey] ?? [];
  const cellRows = activeKey === '上游小金属' ? snapshot.metal.stocks : snapshot.stocks.filter((r) => r.sector === activeKey);
  const [openMods, setOpenMods] = useState<Record<number, boolean>>({ 0: true });
  const [metalFilter, setMetalFilter] = useState('');

  const shownRows = metalFilter
    ? cellRows.filter((r) => r.metal === metalFilter || r.element === metalFilter)
    : cellRows;

  const toggleAll = (open: boolean) => {
    const next: Record<number, boolean> = {};
    (board?.mods ?? []).forEach((_, i) => { next[i] = open; });
    setOpenMods(next);
  };

  const openCell = (c: MatrixCell) => {
    onOpen({
      kind: 'evidence',
      title: c.title,
      state: c.state,
      grade: gradeOf(c.grade),
      detail: c.status ? `${c.status}\n${c.detail}` : c.detail,
      source: c.source,
      id: `${activeKey} · 覆盖矩阵`,
    });
  };

  return (
    <section className="mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="serif text-[17px] font-bold">三 · L2 半导体八赛道深度工作台</h2>
          <p className="mt-0.5 text-[11px] text-ink-2">
            [S] 研究快照 原 7 赛道 asof {boards._meta.ref_asof} / 上游小金属 asof {boards._meta.metal_asof ?? '2026-12-01'} · {VERIFIED_NOTE}。
          </p>
        </div>
        <span className="chip chip-s">懒加载 · 当前仅渲染 1 / {sectorKeys.length} 赛道</span>
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5">
        {sectorKeys.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => { onChange(k); setMetalFilter(''); }}
            className={`chip ${k === activeKey ? 'border-accent text-accent' : ''}`}
            aria-current={k === activeKey ? 'true' : undefined}
          >
            {k}
            <span className="num text-ink-3">
              {k === '上游小金属' ? snapshot.metal.stock_unique.length : snapshot.stocks.filter((r) => r.sector === k).length}
            </span>
          </button>
        ))}
      </div>

      {!board ? (
        <div className="card p-4 text-[11px] text-ink-3 italic">该赛道在 [S] 研究快照中暂无结构化模块内容（缺失如实留白）。</div>
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {board.kpis.map((k, i) => (
              <div key={`${k.lab}-${i}`} className="card p-3">
                <div className="text-[10px] text-ink-3">{stripMd(k.lab)}</div>
                <div className="num mt-1 text-[16px] font-semibold text-accent">{k.val}</div>
                {k.note && <div className="mt-1 text-[10px] text-ink-3">{stripMd(k.note)}</div>}
              </div>
            ))}
          </div>

          <div className="card mt-3 p-3.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] font-semibold">
                <Layers3 size={14} className="text-slate" /> 赛道内模块目录 · {board.mods.length} 个模块
              </div>
              <div className="flex gap-1">
                <button type="button" className="chip" onClick={() => toggleAll(true)}>全部展开</button>
                <button type="button" className="chip" onClick={() => toggleAll(false)}>全部收起</button>
              </div>
            </div>
            <div className="mb-3 flex flex-wrap gap-1.5 border-b border-line pb-3">
              {board.mods.map((m, i) => (
                <button
                  key={`${m.h2}-${i}`}
                  type="button"
                  className="chip"
                  onClick={() => document.getElementById(`l2-mod-${i}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                >
                  {m.h2.slice(0, 12)}
                </button>
              ))}
            </div>

            <div className="space-y-3">
              {board.mods.map((m, i) => {
                const open = openMods[i] ?? i === 0;
                return (
                  <article key={`${m.h2}-${i}`} id={`l2-mod-${i}`} className="rounded border border-line">
                    <button
                      type="button"
                      onClick={() => setOpenMods((s) => ({ ...s, [i]: !open }))}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-surface-2"
                      aria-expanded={open}
                    >
                      {open ? <ChevronDown size={14} className="shrink-0 text-accent" /> : <ChevronRight size={14} className="shrink-0 text-ink-3" />}
                      <span className="text-[12px] font-semibold">{m.h2}</span>
                      {m.kinds.includes('matrix') && <span className="chip chip-s">覆盖矩阵</span>}
                    </button>
                    {open && (
                      <div className="space-y-2 border-t border-line px-3 py-3">
                        {m.cap && <div className="text-[10px] text-ink-3">{stripMd(m.cap)}</div>}
                        {m.lede && <p className="text-[11px] leading-relaxed text-ink-2">{stripMd(m.lede)}</p>}
                        {m.legend.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {m.legend.map((l, j) => <span key={`${l}-${j}`} className="chip">{stripMd(l)}</span>)}
                          </div>
                        )}
                        {Array.isArray(m.takeaway) && m.takeaway.length > 0 && (
                          <ul className="list-inside list-disc space-y-1 text-[11px] leading-relaxed text-ink-2">
                            {m.takeaway.filter((x): x is string => typeof x === 'string').map((x, j) => <li key={j}>{stripMd(x)}</li>)}
                          </ul>
                        )}
                        {m.kinds.includes('matrix') && (
                          cells.length ? (
                            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                              {cells.map((c, j) => (
                                <button
                                  key={`${c.title}-${j}`}
                                  type="button"
                                  onClick={() => openCell(c)}
                                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCell(c); } }}
                                  className={`matrix-cell rounded p-2 text-left matrix-${['green', 'amber', 'red', 'gray'].includes(c.color) ? c.color : 'gray'}`}
                                >
                                  <div className="text-[11px] font-semibold leading-snug">{c.title}</div>
                                  <div className="mt-1 text-[10px] text-ink-3">
                                    {c.grade} · {c.source}
                                  </div>
                                </button>
                              ))}
                            </div>
                          ) : (
                            <div className="text-[11px] italic text-ink-3">该赛道覆盖矩阵在 [S] 快照中为空，如实留白。</div>
                          )
                        )}
                        {m.hint && <div className="text-[10px] leading-relaxed text-ink-3">说明：{stripMd(m.hint)}</div>}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
        </>
      )}

      {activeKey === '上游小金属' && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded border border-line bg-surface p-2.5">
          <span className="text-[11px] font-semibold text-ink-2">按金属分组：</span>
          <button type="button" className={`chip ${!metalFilter ? 'border-accent text-accent' : ''}`} onClick={() => setMetalFilter('')}>全部 12 种</button>
          {snapshot.metal.metals.map((m) => (
            <button key={m} type="button" className={`chip ${metalFilter === m ? 'border-accent text-accent' : ''}`} onClick={() => setMetalFilter(m)}>
              {m}
              <span className="num text-ink-3">{snapshot.metal.stocks.filter((r) => r.metal === m).length}</span>
            </button>
          ))}
        </div>
      )}

      <div className="mt-3 space-y-3">
        <MarketDataTable
          id={`l2-tbl-${activeKey}`}
          title={`${activeKey} · 赛道专属行情表`}
          note={`${VERIFIED_NOTE}；行情直读 [L] 快照并与顶栏对比模式联动。缺失字段显示 —。`}
          rows={shownRows}
          onOpen={onOpen}
          diff={diff}
        />
        {activeKey === '上游小金属' && (
          <MarketDataTable
            id="l2-tbl-metal-etf"
            title="上游小金属 · 4 只主题 ETF"
            note="4 只小金属主题 ETF，均为真实登记标的；估值缺失显示 —。"
            rows={snapshot.metal.etfs}
            onOpen={onOpen}
            diff={diff}
          />
        )}
      </div>
    </section>
  );
}
