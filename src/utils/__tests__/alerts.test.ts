import { describe, expect, it } from 'vitest';
import snapshot from '../../../public/data/signals/alerts_latest.json';
import type { AlertCandidateItem, AlertsLatestData, AlertTrackingItem, IntelLatestData, CatalystProposalsData } from '../../types/c2c';
import { buildTodayHeadline, formatEntryRange, resolveEntryPlan, alertEventSummary, alertGateTone, alertPoolLabel, engineLabel } from '../alerts';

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

describe('今日一句话结论', () => {
  const holding = (name: string, stop: number) => ({
    name, current_price: 100, invalidation_spec: { primary_stop_price: stop },
  } as AlertTrackingItem);
  const base: AlertsLatestData = {
    ...snapshot as AlertsLatestData, is_intraday: false, pending_exits: [], new_alerts: [],
    tracking_watchlist: [holding('甲', 98), holding('乙', 99)], invalidated_today: [],
  };
  const signals = [{ name: '丙' } as AlertCandidateItem];
  it('拟退出优先于新增买点', () => {
    const result = buildTodayHeadline({ ...base, pending_exits: base.tracking_watchlist, new_alerts: signals }, null, null);
    expect(result).toMatchObject({ level: 'danger', headline: '下一交易日开盘拟退出 2 只（甲、乙）' });
    expect(result.headline).not.toContain('\u660e\u65e5');
  });
  it('新增买点优先于临近止损', () => {
    expect(buildTodayHeadline({ ...base, new_alerts: signals }, null, null)).toMatchObject({
      level: 'action', headline: '今日新增买点信号 1 只（下一交易日 09:25–09:30 开盘观察）',
    });
  });
  it('提示安全垫最小的持仓并给出具体卖出动作', () => {
    expect(buildTodayHeadline(base, null, null)).toMatchObject({
      level: 'warn', headline: '持仓临近止损位（乙 · 安全垫 1.0%）· 收盘跌破 ¥99.00 下一交易日开盘卖出',
    });
  });
  it('账户距历史高点回撤达 20% 触发熔断预警', () => {
    const tripped = buildTodayHeadline(base, null, null, {
      capitalYuan: 79000, riskPerTradePct: 1, peakCapitalYuan: 100000,
      enabledBoards: { main: true, chinext: true, star: false, bse: false },
    });
    expect(tripped.level).toBe('danger');
    expect(tripped.headline).toContain('触发账户回撤熔断');
    expect(tripped.headline).toContain('-21.0%');
  });
  it('安全垫等于 3% 不报警，汇总失效、持仓和待核事件', () => {
    const intel = { stock_announcements: [{ risk_level: 'risk' }, { risk_level: 'positive' }] } as IntelLatestData;
    const proposals = { proposals: [{ status: 'pending_review' }] } as CatalystProposalsData;
    expect(buildTodayHeadline({
      ...base, tracking_watchlist: [holding('甲', 97)],
      invalidated_today: [{} as AlertsLatestData['invalidated_today'][number]],
    }, intel, proposals)).toEqual({
      level: 'idle', headline: '今日无需新开仓 · 今日已失效结算 1 只',
      detail: '在轨持有 1 只（最近止损位 ¥97.00） · 风险公告 1 · 待审催化 1',
    });
  });
  it('数据缺失时不作无需开仓判断', () => {
    expect(buildTodayHeadline(null, null, null).headline).toContain('暂不可用');
  });
});
