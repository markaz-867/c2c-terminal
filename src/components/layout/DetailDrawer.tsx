import { useEffect, useMemo } from 'react';
import { ArrowUpRight, CalendarDays, FileText, X } from 'lucide-react';
import type { BoardsData, DrawerPayload, SnapshotIndexItem, StockTags } from '../../types/c2c';
import { bandPosition, fmtKeyPct, fmtNum, fmtPct, NA, numClass } from '../../utils/format';
import { classifyRegime, getInvalidation, getRegimeMeta } from '../../utils/screener';

interface Props {
  payload: DrawerPayload | null;
  onClose: () => void;
  onOpen: (payload: DrawerPayload) => void;
  indexItem: SnapshotIndexItem | null;
  boards: BoardsData | null;
  stockTags: StockTags;
  onCalendar?: () => void;
  onNavigate?: (where: 'l2' | 'l3', target: string) => void;
}

const GRADE_LABEL: Record<string, string> = { F: '事实', I: '推断', O: '观点' };

function GradeChip({ grade }: { grade: string }) {
  return <span className="chip chip-c">[{grade}] {GRADE_LABEL[grade] ?? grade}</span>;
}

export function DetailDrawer({ payload, onClose, onOpen, indexItem, boards, stockTags, onNavigate, onCalendar }: Props) {
  const open = payload !== null;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  const catalysts = useMemo(() => {
    if (payload?.kind !== 'equity' || !boards) return [];
    const row = payload.row;
    const keys = [row.sector, row.app, row.metal, row.element, row.maps_to].filter(
      (k): k is string => Boolean(k),
    );
    return boards.catalysts
      .filter((c) => keys.some((k) => c.sector.includes(k) || c.title.includes(k)))
      .slice(0, 8);
  }, [payload, boards]);

  if (!payload) return null;

  const badges =
    payload.kind === 'equity'
      ? [
          payload.row.sector,
          payload.row.app,
          payload.row.metal,
          payload.row.element,
          payload.row.maps_to,
        ].filter((b): b is string => Boolean(b))
      : [];

  const jumpTo = (id: string) => {
    if (id === 'sec-calendar' && onCalendar) onCalendar();
    else document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    onClose();
  };

  const jumpToSector = (target: string, where: 'l2' | 'l3' = 'l2') => {
    if (onNavigate) onNavigate(where, target);
    else jumpTo(where === 'l2' ? 'sec-l2' : 'sec-l3');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[60]" role="presentation">
      <div
        className="absolute inset-0 bg-black/45"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className="absolute right-0 top-0 h-full w-full overflow-y-auto border-l border-line bg-surface shadow-drawer scrollbar-thin sm:w-[440px]"
        role="dialog"
        aria-modal="true"
        aria-label="深度穿透抽屉"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-surface px-5 py-3">
          <div className="text-[11px] font-semibold tracking-widest text-ink-3">深度穿透 · DETAIL</div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-ink-2 hover:bg-surface-2 hover:text-ink"
            aria-label="关闭抽屉"
          >
            <X size={18} />
          </button>
        </div>

        {payload.kind === 'equity' && (
          <EquityBody
            payload={payload}
            indexItem={indexItem}
            badges={badges}
            catalysts={catalysts}
            onOpen={onOpen}
            onJumpSector={jumpToSector}
            stockTags={stockTags}
          />
        )}

        {payload.kind === 'evidence' && (
          <div className="space-y-4 px-5 py-5">
            <div className="flex flex-wrap items-center gap-2">
              <EvidenceStateChip state={payload.state} />
              {payload.grade && <GradeChip grade={payload.grade} />}
            </div>
            <h2 className="serif text-xl font-bold leading-snug">{payload.title}</h2>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-3">
              {payload.published_at && <span>发布日：{payload.published_at}</span>}
              {payload.id && <span className="code-font">编号：{payload.id}</span>}
            </div>
            <div className="card whitespace-pre-wrap p-4 text-[12px] leading-relaxed text-ink-2">
              {payload.detail || NA}
            </div>
            {payload.source && (
              <div className="flex items-start gap-2 text-[11px] text-ink-3">
                <FileText size={13} className="mt-0.5 shrink-0" />
                <span>来源：{payload.source}</span>
              </div>
            )}
          </div>
        )}

        {payload.kind === 'catalyst' && (
          <div className="space-y-4 px-5 py-5">
            <div className="flex flex-wrap items-center gap-2">
              <EvidenceStateChip state={payload.item.state} />
              <GradeChip grade={payload.item.grade} />
              {payload.item.isKey && <span className="chip chip-l">关键节点</span>}
            </div>
            <h2 className="serif text-xl font-bold leading-snug">{payload.item.title}</h2>
            <div className="flex items-center gap-2 text-[11px] text-ink-3">
              <CalendarDays size={13} />
              <span>{payload.item.window}</span>
              <span>·</span>
              <span>{payload.item.sector}</span>
            </div>
            <div className="card whitespace-pre-wrap p-4 text-[12px] leading-relaxed text-ink-2">
              {payload.item.detail || NA}
            </div>
            <div className="flex items-start gap-2 text-[11px] text-ink-3">
              <FileText size={13} className="mt-0.5 shrink-0" />
              <span>来源：{payload.item.source}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className="chip" onClick={() => jumpTo('sec-calendar')}>
                跳回催化日历 <ArrowUpRight size={12} />
              </button>
              <button type="button" className="chip" onClick={() => jumpToSector(payload.item.sector)}>
                跳回对应 L2 赛道 <ArrowUpRight size={12} />
              </button>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

function EvidenceStateChip({ state }: { state: string }) {
  const cls = state === 'C' ? 'chip-c' : state === 'S' ? 'chip-s' : state === 'L' ? 'chip-l' : 'chip-na';
  return <span className={`chip ${cls}`}>[{state}] {state === 'C' ? '账本 VERIFIED' : state === 'S' ? '研究快照' : state === 'L' ? '实时行情' : '缺失'}</span>;
}

interface EquityBodyProps {
  payload: Extract<DrawerPayload, { kind: 'equity' }>;
  indexItem: SnapshotIndexItem | null;
  badges: string[];
  catalysts: BoardsData['catalysts'];
  onOpen: (payload: DrawerPayload) => void;
  onJumpSector: (target: string, where?: 'l2' | 'l3') => void;
  stockTags: StockTags;
}

function EquityBody({ payload, indexItem, badges, catalysts, onOpen, onJumpSector, stockTags }: EquityBodyProps) {
  const row = payload.row;
  const tag = stockTags[row.code];
  const currentRegime = row.regime ?? classifyRegime(row);
  const pos = bandPosition(row.last ?? 0, row.lo52 ?? 0, row.hi52 ?? 0);
  const hasBand = row.lo52 != null && row.hi52 != null && row.hi52 > row.lo52;

  const metrics = [
    { label: '今日涨跌', value: fmtPct(row.chg_pct), cls: numClass(row.chg_pct) },
    { label: 'YTD', value: fmtKeyPct(row.ytd_pct), cls: numClass(row.ytd_pct) },
    { label: '近 60 日', value: fmtKeyPct(row.d60_pct), cls: numClass(row.d60_pct) },
    { label: 'PE(TTM)', value: fmtNum(row.pe_ttm), cls: 'num' },
    { label: 'PB', value: fmtNum(row.pb), cls: 'num' },
    { label: '总市值(亿)', value: fmtNum(row.cap_yi), cls: 'num' },
    { label: '流通市值(亿)', value: fmtNum(row.float_cap_yi), cls: 'num' },
    { label: '3 年位置', value: fmtPct(row.w3_pos_pct, 1, false), cls: 'num' },
    { label: 'K 线数据源', value: row.kline_src || NA, cls: 'text-[11px]' },
  ];

  return (
    <div className="space-y-5 px-5 py-5">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="serif text-2xl font-bold leading-tight">{row.name}</h2>
          <span className="code-font text-[12px] text-ink-3">{row.code}</span>
          <span className="chip chip-l">[L] {indexItem?.is_intraday ? '盘中快照' : '行情快照'}</span>
        </div>
        {payload.note && <p className="mt-1 text-[11px] text-ink-3">{payload.note}</p>}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {badges.length ? badges.map((b) => <span key={b} className="chip">{b}</span>) : <span className="chip">未归属研究赛道</span>}
        </div>
      </div>

      <section>
        <div className="mb-2 text-[11px] font-semibold text-ink-2">52 周价格带</div>
        {hasBand ? (
          <>
            <div className="relative h-3 rounded bg-surface-2">
              <div className="absolute inset-y-0 left-0 rounded bg-accent/25" style={{ width: `${pos}%` }} />
              <div
                className="absolute -top-0.5 h-4 w-[3px] rounded bg-accent"
                style={{ left: `${pos}%`, transform: 'translateX(-50%)' }}
              />
            </div>
            <div className="mt-1.5 flex justify-between text-[10px] text-ink-3">
              <span className="num">低 {fmtNum(row.lo52)}</span>
              <span className="num font-semibold text-ink">现价 {fmtNum(row.last)}</span>
              <span className="num">高 {fmtNum(row.hi52)}</span>
            </div>
          </>
        ) : (
          <div className="text-[11px] italic text-ink-3">价格带数据 {NA}</div>
        )}
        <div className="mt-1 text-[10px] text-ink-3 num">
          距 52 周高 {fmtKeyPct(row.dd_hi52_pct)} ｜ 距 52 周低 {fmtPct(row.up_lo52_pct, 1, false)}
        </div>
      </section>

      <section className="rounded border border-line bg-surface-2/40 p-3">
        <div className="mb-2 text-[11px] font-semibold text-ink-2">3.0 择时与风控快照</div>
        <div className="flex flex-wrap items-center gap-2">
          {(() => { const meta = getRegimeMeta(currentRegime); return meta ? <span className="rounded px-1.5 py-0.5 text-[10px] font-bold text-white" style={{ backgroundColor: meta.color }}>{currentRegime} {meta.name}</span> : <span className="chip">状态 {NA}</span>; })()}
          {row.raw_regime && row.raw_regime !== currentRegime && <span className="rounded border border-amber/60 bg-amber/10 px-1.5 py-0.5 text-[10px] text-amber">原始态 {row.raw_regime} · 待2日确认</span>}
          {(tag?.track_tier ?? row.track_tier) ? <span className="chip">{(tag?.track_tier ?? row.track_tier) === 'core' ? '纯算力主线' : (tag?.track_tier ?? row.track_tier) === 'adjacent' ? '关联延展' : '外围泛 AI'}</span> : <span className="chip">主线/外围 {NA}</span>}
          {(tag?.is_cyclical ?? row.is_cyclical) == null ? <span className="chip">周期标签 {NA}</span> : <span className="chip">{(tag?.is_cyclical ?? row.is_cyclical) ? '强周期' : '成长'}</span>}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2 text-[10px]">
          <span>MA20 位置 <b className="num">{row.above_ma20 == null ? NA : row.above_ma20 ? '站上' : '下方'}</b></span>
          <span>MA60 位置 <b className="num">{row.above_ma60 == null ? NA : row.above_ma60 ? '站上' : '下方'}</b></span>
          <span>20日均成交额 <b className="num">{row.avg_amount_20d_yi == null ? NA : `${fmtNum(row.avg_amount_20d_yi)}亿`}</b></span>
          <span>20日年化波动率 <b className="num">{row.vol20_ann_pct == null ? NA : `${fmtNum(row.vol20_ann_pct, 1)}%`}</b></span>
          <span>近5日超额 <b className={numClass(row.rs5_kc50_pct)}>{fmtPct(row.rs5_kc50_pct, 1)}</b></span>
          <span>近20日超额 <b className={numClass(row.rs20_kc50_pct)}>{fmtPct(row.rs20_kc50_pct, 1)}</b></span>
        </div>
        {tag?.role_note && <div className="mt-2 text-[10px] text-ink-2">角色说明：{tag.role_note}</div>}
        <div className="mt-2 text-[10px] text-down">失效红线：{getInvalidation({ ...row, regime: currentRegime })}</div>
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between text-[11px] font-semibold text-ink-2">
          <span>3 年区间位置</span>
          <span className="num">{fmtPct(row.w3_pos_pct, 1, false)}</span>
        </div>
        <div className="h-2 rounded bg-surface-2">
          <div
            className="h-2 rounded bg-purple/60"
            style={{ width: `${Math.max(0, Math.min(100, row.w3_pos_pct ?? 0))}%` }}
          />
        </div>
        <div className="mt-1 text-[10px] text-ink-3 num">
          3 年区间 {fmtNum(row.lo3y)} ～ {fmtNum(row.hi3y)}
        </div>
      </section>

      <section>
        <div className="mb-2 text-[11px] font-semibold text-ink-2">核心指标九宫格</div>
        <div className="grid grid-cols-3 gap-2">
          {metrics.map((m) => (
            <div key={m.label} className="rounded border border-line bg-surface-2/50 p-2">
              <div className="text-[10px] text-ink-3">{m.label}</div>
              <div className={`mt-1 text-[13px] font-semibold ${m.cls}`}>{m.value}</div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-semibold text-ink-2">关联催化事件</span>
          <span className="text-[10px] text-ink-3">自动匹配 · {catalysts.length} 条</span>
        </div>
        {catalysts.length ? (
          <div className="space-y-2">
            {catalysts.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onOpen({ kind: 'catalyst', item: c })}
                className="w-full rounded border border-line p-2.5 text-left hover:border-accent"
              >
                <div className="flex items-center gap-2 text-[10px] text-ink-3">
                  <span className="num">{c.window}</span>
                  <GradeChip grade={c.grade} />
                  {c.isKey && <span className="chip chip-l">关键</span>}
                </div>
                <div className="mt-1 text-[12px] font-medium leading-snug">{c.title}</div>
              </button>
            ))}
          </div>
        ) : (
          <div className="text-[11px] italic text-ink-3">该标的暂无自动匹配的催化事件</div>
        )}
        {(row.sector || row.app || row.metal) && (
          <button
            type="button"
            className="chip mt-3"
            onClick={() => {
              const where: 'l2' | 'l3' = row.app && !row.sector && !row.metal ? 'l3' : 'l2';
              onJumpSector(where === 'l3' ? row.app ?? '' : row.metal ?? row.sector ?? '', where);
            }}
          >
            进入所属深度工作台 <ArrowUpRight size={12} />
          </button>
        )}
      </section>
    </div>
  );
}
