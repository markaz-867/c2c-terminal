import { describe, expect, it } from 'vitest';
import { alertEventSummary, alertGateTone, alertPoolLabel, engineLabel } from '../alerts';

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
