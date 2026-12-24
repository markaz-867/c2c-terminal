import { describe, expect, it } from 'vitest';
import type { AlertCandidateItem } from '../../types/c2c';
import { formatEntryRange, resolveEntryPlan, alertEventSummary, alertGateTone, alertPoolLabel, engineLabel } from '../alerts';

describe('alerts helpers', () => {
  it('maps the three pool labels', () => {
    expect(alertPoolLabel('trend_pullback')).toBe('主升回踩买点');
    expect(alertPoolLabel('breakout')).toBe('右侧拐点启动');
    expect(alertPoolLabel('bottoming')).toBe('深跌筑底潜伏');
    expect(alertPoolLabel('catalyst')).toBe('催化共振窗口');
    expect(alertPoolLabel('unknown')).toBe('—');
  });
  it('maps market gate tones', () => {
    expect(alertGateTone('defensive')).toContain('text-down');
    expect(alertGateTone('cautious')).toContain('text-amber');
    expect(alertGateTone('constructive')).toContain('text-accent');
    expect(alertGateTone('active')).toContain('text-accent');
  });
  it('maps engine labels with a safe fallback', () => {
    expect(engineLabel('overseas')).toBe('出海链');
    expect(engineLabel('unknown')).toBe('—');
  });
  it('formats event summaries', () => {
    expect(alertEventSummary('new_alert', '东方锆业', 'bottoming')).toBe('新入池 · 东方锆业 · 深跌筑底潜伏');
    expect(alertEventSummary('invalidated', '测试标的', 'breakout')).toContain('失效移出');
  });
});

describe('entry plan', () => {
  const item: AlertCandidateItem = {
    code: '000001', name: '测试', sector: 'A', track_tier: 'core', regime: 'S2',
    primary_pool: 'trend_pullback', matched_pools: ['trend_pullback'], score: 60,
    last: 100, chg_pct: null, avg_amount_20d_yi: null, stop_price: null,
    invalidation: '', trigger_reasons: [],
  };

  it('caps high ATR at 3% for confirmed signals', () => {
    const plan = resolveEntryPlan({ ...item, atr14_pct: 9 });
    expect(plan).toMatchObject({
      execution_stage: 'confirmed_close', action_window_short: '下一交易日开盘(09:25–09:30)',
      band_pct: 3, no_chase_above_pct: 3, abort_below: null, discipline_note: '高开超+3.0%不追高',
    });
    expect(formatEntryRange(plan)).toBe('97.00–103.00');
  });

  it('halves low ATR and marks previews as awaiting confirmation', () => {
    const plan = resolveEntryPlan({ ...item, atr14_pct: 2.5 }, true);
    expect(plan).toMatchObject({
      execution_stage: 'intraday_preview', action_window_short: '盘中预览·待收盘确认后次日开盘',
      band_pct: 1.25, discipline_note: '高开超+1.2%不追高',
    });
    expect(plan?.action_window).toContain('16:50');
    expect(formatEntryRange(plan)).toBe('98.75–101.25');
  });

  it('uses the stop buffer without pushing the lower bound above the reference', () => {
    expect(resolveEntryPlan({ ...item, stop_price: 98 })).toMatchObject({
      price_low: 98.49, band_pct: 2.5, discipline_note: '低开破止损(98.00)放弃 · 高开超+2.5%不追高',
    });
    expect(resolveEntryPlan({ ...item, stop_price: 99.9 })?.price_low).toBe(99.9);
    expect(resolveEntryPlan({ ...item, stop_price: 101 })?.price_low).toBe(100);
  });

  it('uses Python rounding for half cents and missing values for invalid references', () => {
    expect(resolveEntryPlan({ ...item, last: 10.125 })?.reference_price).toBe(10.12);
    expect(resolveEntryPlan({ ...item, last: 2.675 })?.reference_price).toBe(2.67);
    expect(resolveEntryPlan({ ...item, last: 0 })).toBeNull();
    expect(formatEntryRange(resolveEntryPlan({ ...item, last: null }))).toBe('—');
  });

  it('passes through the backend plan even if the reference is unavailable', () => {
    const plan = resolveEntryPlan(item, true);
    expect(plan).not.toBeNull();
    expect(resolveEntryPlan({ ...item, last: null, entry_plan: plan })).toBe(plan);
  });
});
