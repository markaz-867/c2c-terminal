import { describe, expect, it } from 'vitest';
import type { LiveEquityRow, StockTags } from '../../types/c2c';
import { classifyRegime, computeCorrelationMatrix, getInvalidation, runScreener, scoreCandidate } from '../screener';

function row(code: string, overrides: Partial<LiveEquityRow> = {}): LiveEquityRow {
  return {
    code, name: code, date: '2026-12-11', last: 100, prev_close: 99, chg_pct: 1,
    ytd_pct: 5, d60_pct: 2, hi52: 120, lo52: 80, dd_hi52_pct: -16.7, up_lo52_pct: 25,
    hi3y: 140, lo3y: 60, w3_pos_pct: 50, pe_ttm: 20, pb: 2, cap_yi: 120,
    float_cap_yi: 100, kline_src: 'test', sector: '光模块', ma20: 98, ma60: 95,
    ma20_slope_pct: 1, ma60_slope_pct: 1, above_ma20: true, above_ma60: true,
    bias_ma20_pct: 2, bias_ma20_z: 0.5, days_no_new_low: 20, vol_ratio_20_60: 1,
    amount_yi: 2, avg_amount_20d_yi: 2, turnover_pct: 1, vol20_ann_pct: 30,
    atr14_pct: 3, limit_up_60d: 1, rs5_kc50_pct: 2, rs20_kc50_pct: 4,
    ret20_series: Array.from({ length: 20 }, (_, i) => i / 100), regime: 'S3',
    ...overrides,
  };
}

const tags: StockTags = {
  a: { track_tier: 'core', is_cyclical: false, role_note: 'core' },
  b: { track_tier: 'core', is_cyclical: true, role_note: 'cyclical' },
  c: { track_tier: 'peripheral', is_cyclical: false, role_note: 'peripheral' },
};

describe('screener', () => {
  it('按 S4 → S3 → S2 → S1 → S0 优先级判定状态', () => {
    expect(classifyRegime({ bias_ma20_z: 2, w3_pos_pct: 50, above_ma20: true, above_ma60: true, ma20_slope_pct: 1, ma60_slope_pct: 1, rs5_kc50_pct: 1, up_lo52_pct: 20, days_no_new_low: 0, vol_ratio_20_60: 1 })).toBe('S4');
    expect(classifyRegime({ bias_ma20_z: 0, w3_pos_pct: 50, above_ma20: true, above_ma60: true, ma20_slope_pct: 1, ma60_slope_pct: 1, rs5_kc50_pct: 1, up_lo52_pct: 20, days_no_new_low: 0, vol_ratio_20_60: 1 })).toBe('S3');
    expect(classifyRegime({ bias_ma20_z: 0, w3_pos_pct: 50, above_ma20: true, above_ma60: false, ma20_slope_pct: 1, ma60_slope_pct: -1, rs5_kc50_pct: 1, up_lo52_pct: 20, days_no_new_low: 0, vol_ratio_20_60: 1 })).toBe('S2');
    expect(classifyRegime({ bias_ma20_z: 0, w3_pos_pct: 50, above_ma20: false, above_ma60: false, ma20_slope_pct: -1, ma60_slope_pct: -1, rs5_kc50_pct: -1, up_lo52_pct: 10, days_no_new_low: 10, vol_ratio_20_60: 0.7 })).toBe('S1');
    expect(classifyRegime({ bias_ma20_z: 0, w3_pos_pct: 50, above_ma20: false, above_ma60: false, ma20_slope_pct: -1, ma60_slope_pct: -1, rs5_kc50_pct: -1, up_lo52_pct: 20, days_no_new_low: 0, vol_ratio_20_60: 1 })).toBe('S0');
  });

  it('记录每只硬过滤标的的具体原因', () => {
    const result = runScreener([
      row('a', { avg_amount_20d_yi: 0.2, cap_yi: 50, pe_ttm: -2, regime: 'S0', above_ma60: false }),
    ], tags, { trackTier: 'all' });
    expect(result.candidates).toHaveLength(0);
    expect(result.excluded[0].reasons.join(' ')).toContain('20日均成交额');
    expect(result.excluded[0].reasons.join(' ')).toContain('总市值');
    expect(result.excluded[0].reasons.join(' ')).toContain('亏损股');
    expect(result.excluded[0].reasons.join(' ')).toContain('S0');
  });

  it('周期股估值安全分数使用 PB 与三年位置而非只看 PE', () => {
    const cyclical = row('b', { pe_ttm: 3, pb: 1.5, w3_pos_pct: 20 });
    const ordinary = row('a', { pe_ttm: 3, pb: 1.5, w3_pos_pct: 20 });
    const peers = [cyclical, ordinary, row('c', { pe_ttm: 40, pb: 5, w3_pos_pct: 80 })];
    expect(scoreCandidate(cyclical, peers, tags.b).valuation).not.toBeNull();
    expect(scoreCandidate(cyclical, peers, tags.b).valuation).toBeGreaterThanOrEqual(scoreCandidate(ordinary, peers, tags.a).valuation ?? 0);
  });

  it('缺失因子按可用权重归一化，不把 null 当作零分', () => {
    const missing = row('a', { pe_ttm: null, pb: null, w3_pos_pct: null, rs5_kc50_pct: null, rs20_kc50_pct: null });
    const scored = scoreCandidate(missing, [missing, row('b')], tags.a);
    expect(scored.valuation).toBeNull();
    expect(scored.momentum).toBeGreaterThan(0);
    expect(scored.riskLiquidity).toBeGreaterThan(0);
  });

  it('计算候选池收益率皮尔逊相关性矩阵', () => {
    const result = computeCorrelationMatrix([
      row('a', { ret20_series: [1, 2, 3, 4] }),
      row('b', { ret20_series: [2, 4, 6, 8] }),
      row('c', { ret20_series: [4, 3, 2, 1] }),
    ]);
    expect(result.valid).toBe(true);
    expect(result.matrix[0][1]).toBeCloseTo(1, 8);
    expect(result.matrix[0][2]).toBeCloseTo(-1, 8);
  });

  it('支持三层主线过滤', () => {
    const rows = [row('a', { sector: 'S1' }), row('b', { sector: 'S2' }), row('c', { sector: 'S3' })];
    const tieredTags = { ...tags, b: { ...tags.b, track_tier: 'adjacent' as const } };
    expect(runScreener(rows, tieredTags, { trackTier: 'core' }).candidates.map((x) => x.row.code)).toEqual(['a']);
    expect(runScreener(rows, tieredTags, { trackTier: 'core_adjacent' }).candidates.map((x) => x.row.code).sort()).toEqual(['a', 'b']);
    expect(runScreener(rows, tieredTags, { trackTier: 'all' }).candidates.map((x) => x.row.code).sort()).toEqual(['a', 'b', 'c']);
  });

  it('先按全赛道标准化再过滤，阈值变化不改变留存标的子分', () => {
    const rows = [row('a', { avg_amount_20d_yi: 2 }), row('b', { avg_amount_20d_yi: 0.5 }), row('c', { avg_amount_20d_yi: 3 })];
    const keptWithLowThreshold = runScreener(rows, tags, { trackTier: 'all', minAmountYi: 0 }).candidates.find((x) => x.row.code === 'a');
    const keptWithHighThreshold = runScreener(rows, tags, { trackTier: 'all', minAmountYi: 1 }).candidates.find((x) => x.row.code === 'a');
    expect(keptWithLowThreshold?.subscores).toEqual(keptWithHighThreshold?.subscores);
  });

  it('价格子分偏好低三年位置与深回撤', () => {
    const low = row('a', { w3_pos_pct: 10, dd_hi52_pct: -45 });
    const high = row('b', { w3_pos_pct: 85, dd_hi52_pct: -5 });
    const peers = [low, high, row('c', { w3_pos_pct: 50, dd_hi52_pct: -20 })];
    expect(scoreCandidate(low, peers, tags.a).price ?? 0).toBeGreaterThan(scoreCandidate(high, peers, tags.a).price ?? 0);
  });

  it('S2/S3 破位会硬过滤并记录明确理由', () => {
    const result = runScreener([row('a', { regime: 'S2', last: 90, ma20: 100 }), row('b', { regime: 'S3', last: 90, ma60: 100 })], tags, { trackTier: 'all' });
    expect(result.candidates).toHaveLength(0);
    expect(result.excluded.every((x) => x.reasons.some((reason) => reason.includes('关键均线')))).toBe(true);
  });

  it('个性化 OR 失效红线包含具体低点与 2×ATR 数值', () => {
    const text = getInvalidation(row('a', { regime: 'S1', low_10d: 91, last: 100, atr14_pct: 3 }));
    expect(text).toContain('91.00');
    expect(text).toContain('94.00');
    expect(text).toContain('2×ATR');
  });
});
