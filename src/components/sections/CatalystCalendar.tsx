import { useMemo, useState } from 'react';
import { CalendarClock, Search } from 'lucide-react';
import type { BoardsData, CatalystStatusMap, CatalystStatusValue, DrawerPayload, EvidenceGrade } from '../../types/c2c';
import { CATALYST_STATUS_LABEL, diffDays, isDueSoon, mergeCatalystStatuses, overdueCount, saveCatalystOverride } from '../../utils/catalyst';

interface Props {
  boards: BoardsData;
  onOpen: (payload: DrawerPayload) => void;
  onNavigate: (sector: string) => void;
  catalystStatus: CatalystStatusMap | null;
  asofDate: string;
}

const GRADE_LABEL: Record<EvidenceGrade, string> = { F: '事实', I: '推断', O: '观点' };

/** 五 · 全链路统一催化日历（54 条聚合 + 组合筛选） */
export function CatalystCalendar({ boards, onOpen, onNavigate, catalystStatus, asofDate }: Props) {
  const all = boards.catalysts;
  const [sector, setSector] = useState('');
  const [grade, setGrade] = useState('');
  const [onlyKey, setOnlyKey] = useState(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<CatalystStatusValue | ''>('');
  const [statusVersion, setStatusVersion] = useState(0);
  const statuses = useMemo(() => mergeCatalystStatuses(catalystStatus, typeof localStorage === 'undefined' ? null : localStorage), [catalystStatus, statusVersion]);

  const sectors = useMemo(
    () => [...new Set(all.map((c) => c.sector))].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    [all],
  );
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((c) =>
      (!sector || c.sector === sector) &&
      (!grade || c.grade === grade) &&
      (!onlyKey || c.isKey) &&
      (!status || statuses?.items[c.id]?.status === status) &&
      (!q || `${c.title}${c.detail}${c.source}${c.sector}`.toLowerCase().includes(q)),
    );
  }, [all, sector, grade, onlyKey, query, status, statuses]);
  const exportReview = () => { const blob = new Blob([JSON.stringify(statuses, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `c2c-catalyst-review-${asofDate}.json`; a.click(); URL.revokeObjectURL(url); };

  return (
    <section className="mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="serif text-[17px] font-bold">五 · 全链路统一催化日历</h2>
          <p className="mt-0.5 text-[11px] text-ink-2">
            研究快照 · {all.length} 条关键催化与跟踪节点聚合，精确单日事件自动标注倒计时，点击卡片查看全文。
          </p>
        </div>
        <span className="chip chip-s num">{filtered.length} / {all.length} 条</span>
      </div>

      <div className="card p-3.5">
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded border border-line bg-surface-2 px-2.5 py-2 text-[10px]"><span className="text-amber">待核销 {overdueCount(statuses)} 条</span><span className="text-accent">未来 14 天内到期 {all.filter((c) => isDueSoon(statuses?.items[c.id], asofDate)).length} 条</span><button type="button" className="chip ml-auto" onClick={exportReview}>导出核销记录 JSON</button></div>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <CalendarClock size={14} className="text-amber" />
          <select
            value={sector}
            onChange={(e) => setSector(e.target.value)}
            className="h-7 rounded border border-line bg-surface px-1.5 text-[11px]"
            aria-label="按赛道筛选催化"
          >
            <option value="">全部赛道</option>
            {sectors.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value as CatalystStatusValue | '')} className="h-7 rounded border border-line bg-surface px-1.5 text-[11px]" aria-label="按核销状态筛选催化"><option value="">全部核销状态</option>{Object.entries(CATALYST_STATUS_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
          <select
            value={grade}
            onChange={(e) => setGrade(e.target.value)}
            className="h-7 rounded border border-line bg-surface px-1.5 text-[11px]"
            aria-label="按证据分级筛选催化"
          >
            <option value="">全部分级</option>
            <option value="F">[F] 事实</option>
            <option value="I">[I] 推断</option>
            <option value="O">[O] 观点</option>
          </select>
          <label className="flex items-center gap-1 text-[11px] text-ink-2">
            <input type="checkbox" checked={onlyKey} onChange={(e) => setOnlyKey(e.target.checked)} />
            仅看关键节点（红标）
          </label>
          <div className="relative ml-auto">
            <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-ink-3" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索催化 / 来源"
              className="h-7 w-[160px] rounded border border-line bg-surface pl-6 pr-2 text-[11px] outline-none focus:border-accent"
              aria-label="搜索催化日历"
            />
          </div>
        </div>

        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((c) => (
            <div
              key={c.id}
              role="button"
              tabIndex={0}
              onClick={() => onOpen({ kind: 'catalyst', item: c })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onOpen({ kind: 'catalyst', item: c });
                }
              }}
              className={`rounded border p-2.5 text-left transition hover:border-accent ${statuses?.items[c.id]?.status === 'overdue_review' ? 'border-amber bg-amber/5' : 'border-line'}`}
            >
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-ink-3">
                <span className="num">{c.window}</span>
                {statuses?.items[c.id]?.date_precision === 'day' && statuses.items[c.id].event_date && (() => {
                  const d = diffDays(statuses.items[c.id].event_date ?? null, asofDate);
                  return d != null && d >= 0 ? <span className="chip border-accent text-accent num">精确日 · 距今 {d} 天</span> : null;
                })()}
                <span className="chip chip-c">[{c.grade}] {GRADE_LABEL[c.grade]}</span>
                {c.isKey && <span className="chip chip-l">关键节点</span>}
                {statuses?.items[c.id] && <span className="chip">{CATALYST_STATUS_LABEL[statuses.items[c.id].status]}</span>}
                <span className="ml-auto code-font">{c.id}</span>
              </div>
              <div className="mt-1.5 text-[12px] font-semibold leading-snug">{c.title}</div>
              <div className="mt-1 line-clamp-2 text-[10px] leading-relaxed text-ink-2">{c.detail}</div>
              <div className="mt-1.5 flex items-center justify-between text-[10px] text-ink-3">
                <span>{c.sector} · {c.source}</span>
                <button
                  type="button"
                  className="text-accent hover:underline"
                  onClick={(e) => { e.stopPropagation(); onNavigate(c.sector); }}
                >
                  跳回赛道
                </button>
              </div>
              {statuses?.items[c.id] && <select value={statuses.items[c.id].status} onClick={(e) => e.stopPropagation()} onChange={(e) => { e.stopPropagation(); saveCatalystOverride(c.id, e.target.value as CatalystStatusValue); setStatusVersion((v) => v + 1); }} className="mt-2 h-6 w-full rounded border border-line bg-surface px-1 text-[10px]" aria-label={`${c.title}核销状态`}>{Object.entries(CATALYST_STATUS_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>}
            </div>
          ))}
        </div>
        {!filtered.length && (
          <div className="py-8 text-center text-[11px] italic text-ink-3">当前筛选条件下无催化节点</div>
        )}
      </div>
    </section>
  );
}
