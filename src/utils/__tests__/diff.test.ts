import { describe, expect, it } from 'vitest';
import type { LiveEquityRow } from '../../types/c2c';
import { compareLabel, compareNullable, computeDiff } from '../diff';

function row(overrides: Partial<LiveEquityRow> & { code: string }): LiveEquityRow {
  return {
    name: overrides.code,
    date: '2026-12-01',
    last: null,
    prev_close: null,
    chg_pct: null,
    ytd_pct: null,
    d60_pct: null,
    hi52: null,
    lo52: null,
    dd_hi52_pct: null,
    up_lo52_pct: null,
    hi3y: null,
    lo3y: null,
    w3_pos_pct: null,
    pe_ttm: null,
    pb: null,
    cap_yi: null,
    float_cap_yi: null,
    kline_src: '新浪不复权日K',
    ...overrides,
  };
}

describe('diff.ts · 空值置底排序', () => {
  it('null / — 永远排在最后，不按 0 参与比较', () => {
    expect(compareNullable(null, 5, 'asc')).toBeGreaterThan(0);
    expect(compareNullable(5, null, 'asc')).toBeLessThan(0);
    expect(compareNullable(null, 5, 'desc')).toBeGreaterThan(0);
    expect(compareNullable(-10, null, 'desc')).toBeLessThan(0);
    expect(compareNullable(null, null, 'asc')).toBe(0);
    const sorted = [null, -5, 3, undefined, 0].slice().sort((a, b) => compareNullable(a, b, 'asc'));
    expect(sorted).toEqual([-5, 0, 3, null, undefined]);
  });
});

describe('diff.ts · 三种对比模式', () => {
  it('单日模式不产出 Δ', () => {
    expect(computeDiff([row({ code: '300308' })], { kind: 'none' }).rows.size).toBe(0);
    expect(compareLabel({ kind: 'none' })).toBe('单日模式');
  });

  it('vs 前收：Δ 使用 chg_pct，回撤 / PE 的 Δ 必须留空', () => {
    const current = [row({ code: '300308', last: 494.81, prev_close: 532.19, chg_pct: -7.02, dd_hi52_pct: -65.08, pe_ttm: 22.5 })];
    const diff = computeDiff(current, { kind: 'prev_close' });
    const d = diff.rows.get('300308')!;
    expect(d.baseLast).toBe(532.19);
    expect(d.deltaPct).toBe(-7.02);
    expect(d.deltaAbs).toBeCloseTo(-37.38, 2);
    expect(d.ddHi52Delta).toBeNull();
    expect(d.peDelta).toBeNull();
  });

  it('两期快照：按 code 对齐，价格 / 回撤 / PE 差值全部计算，缺失留空', () => {
    const base = [
      row({ code: 'A', last: 100, dd_hi52_pct: -30, pe_ttm: 20 }),
      row({ code: 'B', last: null, dd_hi52_pct: null, pe_ttm: null }),
    ];
    const current = [
      row({ code: 'A', last: 110, dd_hi52_pct: -25, pe_ttm: 18 }),
      row({ code: 'B', last: 10, dd_hi52_pct: -50, pe_ttm: 30 }),
    ];
    const diff = computeDiff(current, { kind: 'snapshot', baseDate: '2026-11-30' }, base);
    expect(diff.rows.get('A')!.deltaPct).toBeCloseTo(10, 6);
    expect(diff.rows.get('A')!.ddHi52Delta).toBe(5);
    expect(diff.rows.get('A')!.peDelta).toBe(-2);
    expect(diff.rows.get('B')!.deltaPct).toBeNull();
    expect(diff.rows.get('B')!.ddHi52Delta).toBeNull();
    expect(compareLabel({ kind: 'snapshot', baseDate: '2026-11-30' })).toBe('vs 2026-11-30');
  });
});
