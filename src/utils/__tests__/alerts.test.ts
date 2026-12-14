import { describe, expect, it } from 'vitest';
import { alertEventSummary, alertGateTone, alertPoolLabel } from '../alerts';

describe('alerts helpers', () => {
  it('maps the three pool labels', () => {
    expect(alertPoolLabel('breakout')).toBe('右侧拐点启动');
    expect(alertPoolLabel('bottoming')).toBe('深跌筑底潜伏');
    expect(alertPoolLabel('catalyst')).toBe('催化共振窗口');
  });
  it('maps market gate tones', () => {
    expect(alertGateTone('defensive')).toContain('text-down');
    expect(alertGateTone('cautious')).toContain('text-amber');
    expect(alertGateTone('constructive')).toContain('text-accent');
  });
  it('formats event summaries', () => {
    expect(alertEventSummary('new_alert', '东方锆业', 'bottoming')).toBe('新入池 · 东方锆业 · 深跌筑底潜伏');
    expect(alertEventSummary('invalidated', '测试标的', 'breakout')).toContain('失效移出');
  });
});
