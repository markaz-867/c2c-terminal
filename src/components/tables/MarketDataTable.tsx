import { MiniSparkline } from '../common/MicroCharts';
import { Fragment, useMemo, useState } from 'react';
import type { ReactNode, KeyboardEvent } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Download, Search, Table2 } from 'lucide-react';
import type { DataState, DrawerPayload, LiveEquityRow } from '../../types/c2c';
import { compareLabel, compareNullable, type DiffResult } from '../../utils/diff';
import { exportCsv } from '../../utils/exportCsv';
import { fmtKeyPct, fmtNum, fmtPct, fmtPrice, NA, numClass } from '../../utils/format';

type ColumnKey =
  | 'name'
  | 'last'
  | 'chg_pct'
  | 'ytd_pct'
  | 'd60_pct'
  | 'dd_hi52_pct'
  | 'w3_pos_pct'
  | 'pe_ttm'
  | 'pb'
  | 'cap_yi'
  | 'deltaPct'
  | 'ddDelta'
  | 'peDelta';

interface Column {
  key: ColumnKey;
  label: string;
  value?: (row: LiveEquityRow) => number | null;
  render: (row: LiveEquityRow) => ReactNode;
  csv: (row: LiveEquityRow) => string | number | null;
  bar?: { max: number; color: string };
  align?: 'left' | 'right';
}

interface Props {
  id?: string;
  title: string;
  note?: string;
  state?: DataState;
  rows: LiveEquityRow[];
  onOpen: (payload: DrawerPayload) => void;
  diff?: DiffResult;
  searchId?: string;
  defaultDedupe?: boolean;
  compact?: boolean;
}

function tagOf(row: LiveEquityRow): string {
  return row.sector ?? row.app ?? row.metal ?? row.group ?? row.maps_to ?? '';
}

function BarCell({ text, value, max, color }: { text: string; value: number; max: number; color: string }) {
  const width = Math.max(0, Math.min(100, (Math.abs(value) / max) * 100));
  return (
    <div className="databar-track min-w-[74px] text-center">
      <div className="databar-fill" style={{ width: `${width}%`, background: color }} />
      <span className="num relative z-10 block px-1.5 leading-4">{text}</span>
    </div>
  );
}

/** 专业看盘表格：全列排序 / 空值置底 / 搜索 / 多维过滤 / 去重切换 / DataBar / CSV */
export function MarketDataTable({
  id,
  title,
  note,
  state = 'L',
  rows,
  onOpen,
  diff,
  searchId,
  defaultDedupe = false,
  compact = false,
}: Props) {
  const [sort, setSort] = useState<{ key: ColumnKey; dir: 'asc' | 'desc' }>({
    key: 'dd_hi52_pct',
    dir: 'asc',
  });
  const [query, setQuery] = useState('');
  const [dimension, setDimension] = useState('');
  const [dedupe, setDedupe] = useState(defaultDedupe);

  const showDiff = Boolean(diff && diff.mode.kind !== 'none');
  const diffLabel = diff ? compareLabel(diff.mode) : '';

  const columns = useMemo<Column[]>(() => {
    const cols: Column[] = [
      {
        key: 'name',
        label: '标的 / 代码',
        render: (r) => (
          <div className="flex items-center gap-1.5">
            <span className="font-medium">{r.name}</span>
            <span className="code-font text-[10px] text-ink-3">{r.code}</span>
            {tagOf(r) && <span className="chip hidden xl:inline-flex">{tagOf(r)}</span>}
            {r.asof_note && <span className="chip chip-l">{r.asof_note}</span>}
          </div>
        ),
        csv: (r) => r.name,
        align: 'left',
      },
      {
        key: 'last',
        label: '现价',
        value: (r) => r.last,
        render: (r) => <span className="num">{fmtPrice(r.last)}</span>,
        csv: (r) => r.last,
      },
      {
        key: 'chg_pct',
        label: '今日',
        value: (r) => r.chg_pct,
        render: (r) => <span className={numClass(r.chg_pct)}>{fmtPct(r.chg_pct)}</span>,
        csv: (r) => r.chg_pct,
      },
      {
        key: 'ytd_pct',
        label: 'YTD',
        value: (r) => r.ytd_pct,
        render: (r) => <span className={numClass(r.ytd_pct)}>{fmtKeyPct(r.ytd_pct)}</span>,
        csv: (r) => r.ytd_pct,
      },
      {
        key: 'd60_pct',
        label: '近60日',
        value: (r) => r.d60_pct,
        render: (r) => <span className={numClass(r.d60_pct)}>{fmtKeyPct(r.d60_pct)}</span>,
        csv: (r) => r.d60_pct,
      },
      {
        key: 'dd_hi52_pct',
        label: '距52周高',
        value: (r) => r.dd_hi52_pct,
        render: (r) =>
          r.dd_hi52_pct == null ? (
            <span className="num text-ink-3 italic">{NA}</span>
          ) : (
            <BarCell
              text={fmtKeyPct(r.dd_hi52_pct)}
              value={r.dd_hi52_pct}
              max={100}
              color="var(--down)"
            />
          ),
        csv: (r) => r.dd_hi52_pct,
        bar: { max: 100, color: 'var(--down)' },
      },
      {
        key: 'w3_pos_pct',
        label: '3年位置',
        value: (r) => r.w3_pos_pct,
        render: (r) =>
          r.w3_pos_pct == null ? (
            <span className="num text-ink-3 italic">{NA}</span>
          ) : (
            <BarCell text={fmtPct(r.w3_pos_pct, 1, false)} value={r.w3_pos_pct} max={100} color="var(--accent)" />
          ),
        csv: (r) => r.w3_pos_pct,
      },
      {
        key: 'pe_ttm',
        label: 'PE(TTM)',
        value: (r) => r.pe_ttm,
        render: (r) => <span className="num">{fmtNum(r.pe_ttm)}</span>,
        csv: (r) => r.pe_ttm,
      },
      {
        key: 'pb',
        label: 'PB',
        value: (r) => r.pb,
        render: (r) => <span className="num">{fmtNum(r.pb)}</span>,
        csv: (r) => r.pb,
      },
      {
        key: 'cap_yi',
        label: '总市值(亿)',
        value: (r) => r.cap_yi,
        render: (r) => <span className="num">{fmtNum(r.cap_yi)}</span>,
        csv: (r) => r.cap_yi,
      },
    ];

    if (showDiff && diff) {
      cols.push(
        {
          key: 'deltaPct',
          label: `Δ涨跌 · ${diffLabel}`,
          value: (r) => diff.rows.get(r.code)?.deltaPct ?? null,
          render: (r) => {
            const v = diff.rows.get(r.code)?.deltaPct ?? null;
            return <span className={numClass(v)}>{fmtPct(v)}</span>;
          },
          csv: (r) => diff.rows.get(r.code)?.deltaPct ?? null,
        },
        {
          key: 'ddDelta',
          label: 'Δ距高点',
          value: (r) => diff.rows.get(r.code)?.ddHi52Delta ?? null,
          render: (r) => {
            const v = diff.rows.get(r.code)?.ddHi52Delta ?? null;
            return <span className={numClass(v)}>{v == null ? NA : `${v > 0 ? '+' : ''}${v.toFixed(1)}pp`}</span>;
          },
          csv: (r) => diff.rows.get(r.code)?.ddHi52Delta ?? null,
        },
      );
    }
    return cols;
  }, [showDiff, diff, diffLabel]);

  const dimensions = useMemo(() => {
    const set = new Set<string>();
    rows.forEach((r) => [r.sector, r.app, r.metal, r.group, r.maps_to].forEach((v) => v && set.add(v)));
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [rows]);

  const uniqueCount = useMemo(() => new Set(rows.map((r) => r.code)).size, [rows]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (dedupe && r !== rows.find((x) => x.code === r.code)) return false;
      if (q && !`${r.name}${r.code}${tagOf(r)}`.toLowerCase().includes(q)) return false;
      if (
        dimension &&
        ![r.sector, r.app, r.metal, r.group, r.maps_to].some((v) => v === dimension)
      )
        return false;
      return true;
    });
    const col = columns.find((c) => c.key === sort.key);
    return [...filtered].sort((a, b) => {
      if (col?.value) return compareNullable(col.value(a), col.value(b), sort.dir);
      const left = sort.dir === 'asc' ? a : b;
      const right = sort.dir === 'asc' ? b : a;
      return `${left.name}${left.code}`.localeCompare(`${right.name}${right.code}`, 'zh-CN');
    });
  }, [rows, query, dimension, dedupe, columns, sort]);

  const toggleSort = (key: ColumnKey) => {
    setSort((s) => ({ key, dir: s.key === key && s.dir === 'asc' ? 'desc' : 'asc' }));
  };

  const doExport = () => {
    exportCsv(
      `${title.replace(/[\\/:*?"<>|]/g, '_')}_${rows[0]?.date ?? 'snapshot'}.csv`,
      columns.map((c) => c.label),
      visible.map((r) => columns.map((c) => c.csv(r))),
    );
  };

  const onRowKey = (e: KeyboardEvent<HTMLTableRowElement>, row: LiveEquityRow) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen({ kind: 'equity', row });
    }
  };

  return (
    <section id={id} className="card overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5">
        <Table2 size={14} className="text-accent" />
        <h3 className="text-[12px] font-semibold">{title}</h3>
        <span className={`chip ${state === 'C' ? 'chip-c' : state === 'S' ? 'chip-s' : 'chip-l'}`}>[{state}]</span>
        <span className="num text-[10px] text-ink-3">
          {visible.length} 行 / {uniqueCount} 唯一
        </span>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-ink-3" />
            <input
              id={searchId}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="名称 / 代码"
              className="h-7 w-[120px] rounded border border-line bg-surface pl-6 pr-2 text-[11px] outline-none focus:border-accent md:w-[150px]"
              aria-label={`搜索${title}`}
            />
          </div>
          <select
            value={dimension}
            onChange={(e) => setDimension(e.target.value)}
            className="h-7 rounded border border-line bg-surface px-1.5 text-[11px] outline-none focus:border-accent"
            aria-label={`${title}维度过滤`}
          >
            <option value="">全部赛道/应用/金属</option>
            {dimensions.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
          <div className="flex overflow-hidden rounded border border-line">
            <button
              type="button"
              onClick={() => setDedupe(false)}
              className={`h-7 px-2 text-[10px] ${!dedupe ? 'bg-accent text-white' : 'text-ink-2 hover:bg-surface-2'}`}
            >
              按赛道展开
            </button>
            <button
              type="button"
              onClick={() => setDedupe(true)}
              className={`h-7 px-2 text-[10px] ${dedupe ? 'bg-accent text-white' : 'text-ink-2 hover:bg-surface-2'}`}
            >
              唯一标的
            </button>
          </div>
          <button
            type="button"
            onClick={doExport}
            className="flex h-7 items-center gap-1 rounded border border-line px-2 text-[10px] text-ink-2 hover:border-accent hover:text-accent"
            title="导出 CSV（UTF-8 BOM）"
          >
            <Download size={12} /> CSV
          </button>
        </div>
      </div>

      {note && <div className="border-b border-line px-3 py-1.5 text-[10px] leading-relaxed text-ink-3">{note}</div>}

      <div className="table-shell scrollbar-thin">
        <table className="market-table">
          <thead>
            <tr>
              {columns.map((c) => (
                <Fragment key={c.key}>
                  <th
                    onClick={() => toggleSort(c.key)}
                    className={`${c.align === 'left' ? 'sticky-col left-0 text-left' : 'text-right'} ${c.align === 'left' ? '' : 'num'}`}
                    title={`点击按${c.label}排序`}
                  >
                    <span className="inline-flex items-center gap-1">
                      {c.label}
                      {sort.key === c.key ? (
                        sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />
                      ) : (
                        <ArrowUpDown size={10} className="opacity-30" />
                      )}
                    </span>
                  </th>
                  {c.key === 'chg_pct' && <th className="hidden !cursor-default text-right sm:table-cell">20日走势</th>}
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((r, idx) => (
              <tr
                key={`${r.code}-${idx}-${tagOf(r)}`}
                onClick={() => onOpen({ kind: 'equity', row: r })}
                onKeyDown={(e) => onRowKey(e, r)}
                tabIndex={0}
                className={compact ? 'py-1' : ''}
              >
                {columns.map((c) => (
                  <Fragment key={c.key}>
                    <td className={`${c.align === 'left' ? 'sticky-col left-0 text-left' : 'text-right'}`}>
                      {c.render(r)}
                    </td>
                    {c.key === 'chg_pct' && <td className="hidden sm:table-cell"><MiniSparkline series={r.ret20_series} className="ml-auto" /></td>}
                  </Fragment>
                ))}
              </tr>
            ))}
            {!visible.length && (
              <tr>
                <td colSpan={columns.length + 1} className="py-6 text-center text-[11px] italic text-ink-3">
                  当前筛选条件下无数据（未以 0 填充缺失值）
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
