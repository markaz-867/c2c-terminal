import { Pin } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Layers3 } from 'lucide-react';
import type {
  BoardsData,
  DrawerPayload,
  L2VisualLayer,
  L2VisualsData,
  LedgerVerified,
  MatrixCell,
  SnapshotData,
} from '../../types/c2c';
import type { CatalystStatusMap } from '../../types/c2c';
import type { ThemeName } from '../../hooks/useTheme';
import type { DiffResult } from '../../utils/diff';
import { MarketDataTable } from '../tables/MarketDataTable';
import { PoolLiveChart } from '../charts/PoolLiveChart';
import { SmallMetalVisuals } from '../charts/SmallMetalVisuals';
import { CATALYST_STATUS_LABEL, mergeCatalystStatuses } from '../../utils/catalyst';
import { displayModuleTitle } from '../../utils/visuals';
import { buildLiveSectorCommentary } from '../../utils/boardCommentary';

interface Props {
  boards: BoardsData;
  ledger: LedgerVerified;
  snapshot: SnapshotData;
  l2Visuals?: L2VisualsData | null;
  diff: DiffResult;
  active: string | null;
  onChange: (key: string) => void;
  onOpen: (payload: DrawerPayload) => void;
  theme: ThemeName;
  catalystStatus?: CatalystStatusMap | null;
}

export const VERIFIED_NOTE = '账本 VERIFIED（L2 18 条 / L3 13 条，按模块引用展开为 58 / 7 组）';

const stripMd = (s: string) => s.replace(/\*\*/g, '');

function gradeOf(g: string): 'F' | 'I' | 'O' {
  return g === '事实' ? 'F' : g === '推断' ? 'I' : 'O';
}

/** L2 八赛道深度工作台：严格懒加载，同一时刻只渲染一个赛道 */
export function L2BoardsSection({ boards, ledger, snapshot, l2Visuals, diff, active, onChange, onOpen, theme, catalystStatus }: Props) {
  const sectorKeys = useMemo(() => Object.keys(ledger.l2_verified_by_sector), [ledger]);
  const boardOf = (key: string) =>
    boards.l2_boards.find((b) => b.title.replace(/\s/g, '').includes(key)) ?? null;

  const activeKey = active && sectorKeys.includes(active) ? active : sectorKeys[0];
  const board = boardOf(activeKey);
  const cells: MatrixCell[] = boards.matrices_by_sector[activeKey] ?? [];
  const cellRows = activeKey === '上游小金属' ? snapshot.metal.stocks : snapshot.stocks.filter((r) => r.sector === activeKey);
  const [openMods, setOpenMods] = useState<Record<number, boolean>>({ 0: true });
  const [metalFilter, setMetalFilter] = useState('');
  const [liveMode, setLiveMode] = useState<Record<number, boolean>>({ 6: true });
  const statuses = useMemo(() => mergeCatalystStatuses(catalystStatus ?? null, typeof localStorage === 'undefined' ? null : localStorage), [catalystStatus]);
  const activeCatalysts = useMemo(() => boards.catalysts.filter((c) => c.sector === activeKey), [boards.catalysts, activeKey]);

  const shownRows = metalFilter
    ? cellRows.filter((r) => r.metal === metalFilter || r.element === metalFilter)
    : cellRows;

  const toggleAll = (open: boolean) => {
    const next: Record<number, boolean> = {};
    (board?.mods ?? []).forEach((_, i) => { next[i] = open; });
    setOpenMods(next);
  };

  const openDataBody = (title: string, rawBody: string, tagId: string) => {
    const parts = rawBody.split(' |@| ').map((s) => s.trim()).filter(Boolean);
    let grade = '';
    let source = '';
    const notes: string[] = [];
    parts.forEach((p) => {
      if (p.startsWith('分级：')) grade = p.slice(3).trim();
      else if (p.startsWith('来源：')) source = p.slice(3).trim();
      else notes.push(p);
    });
    onOpen({
      kind: 'evidence',
      title,
      state: 'S',
      grade: grade ? gradeOf(grade) : undefined,
      detail: notes.join('\n') || rawBody,
      source: source || undefined,
      id: tagId,
    });
  };

  const openLayer = (layer: L2VisualLayer) => {
    openDataBody(layer.title || layer.name, layer.body, `${activeKey} · 国产化进度`);
  };

  const handleSvgClick = (e: React.MouseEvent<HTMLDivElement>, modTitle: string) => {
    const target = (e.target as Element | null)?.closest?.('[data-title][data-body]');
    if (!target) return;
    const title = target.getAttribute('data-title') ?? modTitle;
    const body = target.getAttribute('data-body') ?? '';
    if (body) openDataBody(title, body, `${activeKey} · ${modTitle.slice(0, 14)}`);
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
            [S] 研究快照 原 7 赛道 asof {boards._meta.ref_asof} / 上游小金属 asof {boards._meta.metal_asof ?? '2026-12-01'} · {boards._meta.q4_update_asof ? `Q4 产业纪要更新至 ${boards._meta.q4_update_asof} · ` : ''}{VERIFIED_NOTE}。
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

          {board.q4_update && (
            <div className="card mt-3 border-accent/40 bg-accent/5 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                  <span><Pin size={15} strokeWidth={1.75} aria-hidden className="mr-1 inline-block align-text-bottom" />2026 Q4 最新产业动态</span>
                  <span className="chip border-accent text-accent">[O] {board.q4_update.asof} 更新</span>
                </div>
                <span className="text-[10px] text-ink-3">来源：{board.q4_update.sources}</span>
              </div>
              <div className="mt-1.5 text-[11px] font-semibold text-accent">{board.q4_update.headline}</div>
              <ul className="mt-1.5 list-inside list-disc space-y-1 text-[11px] leading-relaxed text-ink-2">
                {board.q4_update.points.map((pt, idx) => <li key={idx}>{pt}</li>)}
              </ul>
            </div>
          )}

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
                  onClick={() => {
                    setOpenMods((s) => ({ ...s, [i]: true }));
                    window.setTimeout(() => {
                      document.getElementById(`l2-mod-${i}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }, 40);
                  }}
                >
                  {displayModuleTitle(activeKey, m.h2).slice(0, 12)}
                </button>
              ))}
            </div>

            <div className="space-y-3">
              {board.mods.map((m, i) => {
                const open = openMods[i] ?? i === 0;
                const modVis = l2Visuals?.by_sector[activeKey]?.[String(i)];
                const hasSvgs = Boolean(modVis?.svgs?.length);
                const hasLayers = Boolean(modVis?.layers?.length);
                return (
                  <article key={`${m.h2}-${i}`} id={`l2-mod-${i}`} className="rounded border border-line">
                    <button
                      type="button"
                      onClick={() => setOpenMods((s) => ({ ...s, [i]: !open }))}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-surface-2"
                      aria-expanded={open}
                    >
                      {open ? <ChevronDown size={14} className="shrink-0 text-accent" /> : <ChevronRight size={14} className="shrink-0 text-ink-3" />}
                      <span className="text-[12px] font-semibold">{displayModuleTitle(activeKey, m.h2)}</span>
                      {m.kinds.includes('matrix') && <span className="chip chip-s">覆盖矩阵</span>}
                      {hasSvgs && <span className="chip chip-c">含图谱</span>}
                      {hasLayers && <span className="chip chip-c">进度条</span>}
                      {(m.kinds.includes('cal') || m.kinds.includes('calendar')) && <span className="chip chip-l">含日历</span>}
                      {activeKey === '上游小金属' && i <= 8 && <span className="chip chip-c">{i === 5 ? '进度条' : i === 8 ? '含日历' : '含图谱'}</span>}
                    </button>
                    {open && (() => {
                      const isLiveModule = i === 6 && activeKey !== '上游小金属' && Boolean(liveMode[i]);
                      const sectorRegime = snapshot._derived?.sector_regimes?.find((s) => s.layer === 'L2' && s.name === activeKey) ?? null;
                      return (
                      <div className="space-y-2 border-t border-line px-3 py-3">
                        {isLiveModule ? (
                          <div className="text-[10px] text-ink-3">[L] 当前快照直读 · 行情时点 {snapshot._meta.asof_date}（前复权 QFQ）· 点击柱条或下方行情表查看单只详情</div>
                        ) : (
                          m.cap && <div className="text-[10px] text-ink-3">{stripMd(m.cap)}</div>
                        )}
                        {isLiveModule ? (
                          <p className="text-[11px] leading-relaxed text-ink-2">
                            {buildLiveSectorCommentary(activeKey, snapshot._meta.asof_date, cellRows, sectorRegime)}
                          </p>
                        ) : (
                          m.lede && <p className="text-[11px] leading-relaxed text-ink-2">{stripMd(m.lede)}</p>
                        )}
                        {(m.kinds.includes('cal') || m.kinds.includes('calendar')) && <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">{activeCatalysts.map((item) => <button type="button" key={item.id} onClick={() => onOpen({ kind: 'catalyst', item })} className="rounded border border-line p-2.5 text-left hover:border-accent"><div className="flex items-center gap-1.5 text-[10px] text-ink-3"><span className="num">{item.window}</span><span className="chip chip-c">[{item.grade}]</span>{item.isKey && <span className="chip chip-l">关键节点</span>}{statuses?.items[item.id] && <span className="chip">{CATALYST_STATUS_LABEL[statuses.items[item.id].status]}</span>}</div><div className="mt-1 text-[11px] font-semibold">{item.title}</div><div className="mt-1 text-[10px] text-ink-2">{item.detail}</div></button>)}</div>}
                        {activeKey === '上游小金属' && i <= 8 && <SmallMetalVisuals modIndex={i} snapshot={snapshot} theme={theme} onOpen={onOpen} />}
                        {m.legend.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {m.legend.map((l, j) => <span key={`${l}-${j}`} className="chip">{stripMd(l)}</span>)}
                          </div>
                        )}
                        {hasSvgs && (
                          <div className="space-y-2">
                            {i === 6 && !liveMode[i] && (
                              <div className="rounded border border-amber/40 bg-amber/5 px-2.5 py-1 text-[10px] text-amber">
                                [S] 2026-09-04 研究快照原图（仅供结构对照）· 最新前复权行情与估值请切换「[L] 实时前复权图谱」或见下方 [L] 赛道专属行情表
                              </div>
                            )}
                            {(!liveMode[i] || i !== 6) && modVis?.svgs.map((svgHtml, si) => (
                              <div
                                key={si}
                                onClick={(e) => handleSvgClick(e, m.h2)}
                                className="overflow-x-auto rounded-md border border-line bg-white p-2.5 scrollbar-thin [&_svg]:h-auto [&_svg]:w-full [&_svg]:min-w-[760px] [&_svg_.rv_clk]:cursor-pointer"
                                dangerouslySetInnerHTML={{ __html: svgHtml }}
                              />
                            ))}
                            {i === 6 && <div className="flex gap-1"><button type="button" className={`chip ${liveMode[i] ? 'border-accent text-accent' : ''}`} onClick={() => setLiveMode((s) => ({ ...s, [i]: true }))}>[L] 实时前复权图谱</button><button type="button" className={`chip ${!liveMode[i] ? 'border-accent text-accent' : ''}`} onClick={() => setLiveMode((s) => ({ ...s, [i]: false }))}>[S] 2026-09-04 研究原图</button></div>}
                            <div className="text-[10px] text-ink-3">
                              提示：图谱支持点击气泡/节点查看来源与可信度分级（[S] 参考看板矢量原图，窄屏可左右滑动）。
                            </div>
                          </div>
                        )}
                        {hasLayers && (
                          <div className="space-y-1.5">
                            {modVis?.layers.map((layer, li) => (
                              <button
                                key={`${layer.name}-${li}`}
                                type="button"
                                onClick={() => openLayer(layer)}
                                className="flex w-full flex-col gap-1.5 rounded border border-line bg-surface-2/40 p-2.5 text-left transition hover:border-accent sm:flex-row sm:items-center"
                              >
                                <div className="min-w-[140px] shrink-0">
                                  <div className="text-[11px] font-semibold text-ink">{layer.name}</div>
                                  {layer.stage && <div className="text-[10px] text-ink-3">{layer.stage}</div>}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="h-4 w-full overflow-hidden rounded bg-surface-2">
                                    <div
                                      className="flex h-full items-center justify-end pr-1.5 text-[10px] font-semibold text-white num"
                                      style={{ width: `${Math.max(10, Math.min(100, layer.pct))}%`, backgroundColor: layer.color }}
                                    >
                                      {layer.pct_label}
                                    </div>
                                  </div>
                                  {layer.who && <div className="mt-1 text-[10px] text-ink-3">{layer.who}</div>}
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5 sm:w-[130px] sm:justify-end">
                                  <span className="text-[11px] font-semibold" style={{ color: layer.color }}>{layer.verdict}</span>
                                  <span className="chip chip-c">{layer.grade}</span>
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                        {Array.isArray(m.takeaway) && m.takeaway.length > 0 && (
                          <ul className="list-inside list-disc space-y-1 text-[11px] leading-relaxed text-ink-2">
                            {m.takeaway.filter((x): x is string => typeof x === 'string').map((x, j) => <li key={j}>{stripMd(x)}</li>)}
                          </ul>
                        )}
                        {m.kinds.includes('matrix') && !(activeKey === '上游小金属' && i === 0) && (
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
                        {i === 6 && activeKey !== '上游小金属' && liveMode[i] && <PoolLiveChart title={`${activeKey} · 实时行情与估值图谱`} rows={cellRows} theme={theme} onOpen={onOpen} />}
                        {isLiveModule ? (
                          <div className="text-[10px] leading-relaxed text-ink-3">说明：[L] 实时行情来自腾讯/东财双源前复权（{snapshot._meta.asof_date}），PE(TTM)/PB 来自实时快照；中国股市惯例红涨绿跌。切换至「[S] 2026-09-04 研究原图」可回看 V1 历史研报结论。</div>
                        ) : (
                          m.hint && <div className="text-[10px] leading-relaxed text-ink-3">说明：{stripMd(m.hint)}</div>
                        )}
                      </div>
                      );
                    })()}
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
