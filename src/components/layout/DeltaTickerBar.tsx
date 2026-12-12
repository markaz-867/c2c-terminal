import { useMemo, useState } from 'react';
import { Bell, ChevronDown, ChevronUp } from 'lucide-react';
import type {
  CompareMode,
  DeltaLatest,
  DeltaMoverRow,
  DrawerPayload,
  LiveEquityRow,
  SnapshotData,
} from '../../types/c2c';
import { compareLabel, type DiffResult } from '../../utils/diff';
import { fmtPct, numClass, shortDate } from '../../utils/format';

interface Props {
  delta: DeltaLatest | null;
  activeSnapshot: SnapshotData | null;
  compareMode: CompareMode;
  diff: DiffResult;
  onOpen: (payload: DrawerPayload) => void;
}

function flatten(s: SnapshotData | null): Map<string, LiveEquityRow> {
  const map = new Map<string, LiveEquityRow>();
  if (!s) return map;
  [...s.indices, ...s.etf_proxy, ...s.etfs, ...s.stocks, ...s.l3.stocks, ...s.l3.etfs, ...s.metal.stocks, ...s.metal.etfs]
    .forEach((r) => map.set(r.code, r));
  return map;
}

export function DeltaTickerBar({ delta, activeSnapshot, compareMode, diff, onOpen }: Props) {
  const [expanded, setExpanded] = useState(false);
  const rowMap = useMemo(() => flatten(activeSnapshot), [activeSnapshot]);

  const isHistoricalSingle =
    compareMode.kind === 'none' &&
    Boolean(activeSnapshot && delta && activeSnapshot._meta.asof_date !== delta.asof_date);

  const displayDate = activeSnapshot?._meta.asof_date ?? delta?.asof_date ?? '';

  const displayIndices = useMemo(() => {
    if (isHistoricalSingle && activeSnapshot) {
      return activeSnapshot.indices.map((i) => ({
        code: i.code,
        name: i.name,
        last: i.last,
        chg_pct: i.chg_pct,
      }));
    }
    return delta?.indices ?? [];
  }, [isHistoricalSingle, activeSnapshot, delta]);

  const movers = useMemo(() => {
    if (!delta) return { gainers: [], losers: [], deepest: [] };
    if (compareMode.kind === 'none') {
      if (isHistoricalSingle && activeSnapshot) {
        const seen = new Map<string, DeltaMoverRow>();
        const buckets: [string, LiveEquityRow[]][] = [
          ['L2 半导体', activeSnapshot.stocks],
          ['L3 AI 应用', activeSnapshot.l3.stocks],
          ['上游小金属', activeSnapshot.metal.stocks],
        ];
        buckets.forEach(([layer, list]) => {
          list.forEach((r) => {
            if (seen.has(r.code)) return;
            seen.set(r.code, {
              code: r.code,
              name: r.name,
              layer,
              tag: r.sector ?? r.app ?? r.metal ?? '—',
              last: r.last,
              chg_pct: r.chg_pct,
              dd_hi52_pct: r.dd_hi52_pct,
              pe_ttm: r.pe_ttm,
            });
          });
        });
        const all = [...seen.values()];
        const byChg = all.filter((x) => x.chg_pct != null).sort((a, b) => (b.chg_pct ?? 0) - (a.chg_pct ?? 0));
        const byDd = all.filter((x) => x.dd_hi52_pct != null).sort((a, b) => (a.dd_hi52_pct ?? 0) - (b.dd_hi52_pct ?? 0));
        return {
          gainers: byChg.slice(0, 5),
          losers: byChg.slice(-5).reverse(),
          deepest: byDd.slice(0, 5),
        };
      }
      return { gainers: delta.top_gainers, losers: delta.top_losers, deepest: delta.deepest_drawdown };
    }
    const ranked = [...diff.rows.values()]
      .filter((d) => d.deltaPct != null)
      .sort((a, b) => (b.deltaPct ?? 0) - (a.deltaPct ?? 0));
    const toMover = (code: string, name: string): DeltaMoverRow => {
      const row = rowMap.get(code);
      return {
        code,
        name,
        layer: row?.sector ?? row?.app ?? row?.metal ?? '观察池',
        tag: row?.sector ?? row?.app ?? row?.metal ?? '—',
        last: row?.last ?? null,
        chg_pct: diff.rows.get(code)?.deltaPct ?? null,
        dd_hi52_pct: row?.dd_hi52_pct ?? null,
        pe_ttm: row?.pe_ttm ?? null,
      };
    };
    return {
      gainers: ranked.slice(0, 5).map((d) => toMover(d.code, d.name)),
      losers: ranked.slice(-5).reverse().map((d) => toMover(d.code, d.name)),
      deepest: [...rowMap.values()]
        .filter((r) => (r.sector || r.app || r.metal) && r.dd_hi52_pct != null)
        .sort((a, b) => (a.dd_hi52_pct ?? 0) - (b.dd_hi52_pct ?? 0))
        .slice(0, 5)
        .map((r) => ({
          code: r.code,
          name: r.name,
          layer: r.metal ? '上游小金属' : r.app ? 'L3 AI 应用' : 'L2 半导体',
          tag: r.sector ?? r.app ?? r.metal ?? '—',
          last: r.last,
          chg_pct: r.chg_pct,
          dd_hi52_pct: r.dd_hi52_pct,
          pe_ttm: r.pe_ttm,
        })),
    };
  }, [delta, compareMode, diff, rowMap, isHistoricalSingle, activeSnapshot]);

  const openMover = (m: DeltaMoverRow) => {
    const row = rowMap.get(m.code);
    if (row) {
      onOpen({ kind: 'equity', row, note: `${m.layer} · ${m.tag}` });
      return;
    }
    onOpen({
      kind: 'evidence',
      title: m.name,
      state: 'L',
      detail: `${m.code} ${m.tag}：${compareLabel(compareMode)} ${fmtPct(m.chg_pct)}。该标的完整行情行未在当前快照中登记。`,
      source: delta?.compare_base ?? '异动简报',
    });
  };

  if (!delta) return null;

  const shortList = [...movers.gainers.slice(0, 2), ...movers.losers.slice(0, 2)];

  return (
    <div className="border-b border-line bg-surface">
      <div className="mx-auto flex min-h-10 max-w-[1600px] flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 md:px-5">
        <div className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold">
          <Bell size={13} className="text-amber" />
          <span>每日异动</span>
          <span className="font-normal text-ink-3">{shortDate(displayDate)}</span>
          {compareMode.kind !== 'none' && <span className="chip chip-l">{compareLabel(compareMode)}</span>}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
          {displayIndices.map((i) => (
            <span key={i.code} className="whitespace-nowrap">
              <span className="text-ink-3">{i.name}</span>{' '}
              <span className="num text-ink">{i.last?.toFixed(2) ?? '—'}</span>{' '}
              <span className={`num ${numClass(i.chg_pct)}`}>{fmtPct(i.chg_pct)}</span>
            </span>
          ))}
        </div>

        <div className="hidden h-3 w-px bg-line lg:block" />

        <div className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
          {shortList.map((m) => (
            <button key={`${m.code}-${m.name}`} type="button" onClick={() => openMover(m)} className="whitespace-nowrap hover:underline">
              <span className="text-ink-2">{m.name}</span>{' '}
              <span className={`num ${numClass(m.chg_pct)}`}>{fmtPct(m.chg_pct)}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="ml-auto flex shrink-0 items-center gap-1 text-[11px] text-accent hover:underline"
        >
          {expanded ? '收起异动榜' : '展开异动榜'}
          {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>
      </div>

      {expanded && (
        <div className="mx-auto grid max-w-[1600px] gap-3 border-t border-line px-3 py-3 md:grid-cols-3 md:px-5">
          <MoverGroup title="领涨 Top 5" rows={movers.gainers} onOpen={openMover} up />
          <MoverGroup title="领跌 Top 5" rows={movers.losers} onOpen={openMover} />
          <MoverGroup title="最深回撤 Top 5" rows={movers.deepest} onOpen={openMover} />
        </div>
      )}
    </div>
  );
}

function MoverGroup({
  title,
  rows,
  onOpen,
  up = false,
}: {
  title: string;
  rows: DeltaMoverRow[];
  onOpen: (m: DeltaMoverRow) => void;
  up?: boolean;
}) {
  return (
    <div className="card p-3">
      <div className="mb-2 text-[11px] font-semibold text-ink-2">{title}</div>
      <div className="space-y-1.5">
        {rows.map((m) => (
          <button
            key={`${m.code}-${m.name}`}
            type="button"
            onClick={() => onOpen(m)}
            className="flex w-full items-center justify-between gap-2 rounded px-1 py-0.5 text-left text-[11px] hover:bg-surface-2"
          >
            <span className="min-w-0 truncate">
              {m.name} <span className="code-font text-ink-3">{m.code}</span>
              <span className="ml-1 text-ink-3">{m.tag}</span>
            </span>
            <span className={`num shrink-0 ${up ? 'text-up' : numClass(m.chg_pct)}`}>{fmtPct(m.chg_pct)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
