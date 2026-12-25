import type { CompareMode, LiveEquityRow, SnapshotData } from '../types/c2c';
import { isNum } from './format';

export function allRows(s: SnapshotData | null): LiveEquityRow[] {
  if (!s) return [];
  return [
    ...s.indices,
    ...s.etf_proxy,
    ...(s.futures ?? []),
    ...s.etfs,
    ...s.stocks,
    ...s.l3.stocks,
    ...s.l3.etfs,
    ...s.metal.stocks,
    ...s.metal.etfs,
  ];
}

export interface RowDiff {
  code: string;
  name: string;
  baseLast: number | null;
  currentLast: number | null;
  deltaAbs: number | null;
  deltaPct: number | null;
  ddHi52Delta: number | null;
  peDelta: number | null;
}

export interface DiffResult {
  mode: CompareMode;
  baseLabel: string;
  rows: Map<string, RowDiff>;
}

function diffNum(a: number | null | undefined, b: number | null | undefined): number | null {
  if (!isNum(a) || !isNum(b)) return null;
  return a - b;
}

function diffPct(base: number | null | undefined, cur: number | null | undefined): number | null {
  if (!isNum(base) || !isNum(cur) || base === 0) return null;
  return ((cur - base) / base) * 100;
}

export function compareLabel(mode: CompareMode): string {
  if (mode.kind === 'none') return '单日模式';
  if (mode.kind === 'prev_close') return 'vs 前一交易日收盘';
  return `vs ${mode.baseDate}`;
}

/**
 * 两期快照 Diff 引擎。
 * - 'none'：单日模式，不产出 Δ
 * - 'prev_close'：对比前一交易日收盘（首日即可用，不伪造历史快照）
 * - 'snapshot'：当前快照 vs 任意历史快照（按 code 对齐）
 */
export function computeDiff(
  currentRows: LiveEquityRow[],
  mode: CompareMode,
  baseRows: LiveEquityRow[] = [],
  baseLabel = '',
): DiffResult {
  const rows = new Map<string, RowDiff>();

  if (mode.kind === 'none') {
    return { mode, baseLabel: '', rows };
  }

  if (mode.kind === 'prev_close') {
    currentRows.forEach((r) => {
      rows.set(r.code, {
        code: r.code,
        name: r.name,
        baseLast: r.prev_close ?? null,
        currentLast: r.last ?? null,
        deltaAbs: diffNum(r.last, r.prev_close),
        deltaPct: isNum(r.chg_pct) ? r.chg_pct : diffPct(r.prev_close, r.last),
        // prev_close 只有价格基准，回撤 / PE 的 Δ 必须留空，不得伪造
        ddHi52Delta: null,
        peDelta: null,
      });
    });
    return { mode, baseLabel: baseLabel || '前一交易日收盘', rows };
  }

  const baseMap = new Map(baseRows.map((r) => [r.code, r]));
  currentRows.forEach((r) => {
    const b = baseMap.get(r.code);
    rows.set(r.code, {
      code: r.code,
      name: r.name,
      baseLast: b?.last ?? null,
      currentLast: r.last ?? null,
      deltaAbs: diffNum(r.last, b?.last),
      deltaPct: diffPct(b?.last, r.last),
      ddHi52Delta: diffNum(r.dd_hi52_pct, b?.dd_hi52_pct),
      peDelta: diffNum(r.pe_ttm, b?.pe_ttm),
    });
  });
  return { mode, baseLabel: baseLabel || mode.baseDate, rows };
}

/** 排序核心：null / — 永远置底，不按 0 参与比较 */
export function compareNullable(
  a: number | null | undefined,
  b: number | null | undefined,
  dir: 'asc' | 'desc',
): number {
  const av = isNum(a) ? a : null;
  const bv = isNum(b) ? b : null;
  if (av === null && bv === null) return 0;
  if (av === null) return 1;
  if (bv === null) return -1;
  return dir === 'asc' ? av - bv : bv - av;
}
