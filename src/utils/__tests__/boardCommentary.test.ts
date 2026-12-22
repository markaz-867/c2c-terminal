import { describe, expect, it } from 'vitest';
import type { LiveEquityRow, SectorRegime } from '../../types/c2c';
import { buildLiveSectorCommentary } from '../boardCommentary';

const row = (code: string, name: string, chg_pct: number, ytd_pct: number, dd_hi52_pct: number, pe_ttm: number): LiveEquityRow => ({
  code, name, last: 100, chg_pct, ytd_pct, d60_pct: 0, dd_hi52_pct, pe_ttm, pb: 5,
} as unknown as LiveEquityRow);

describe('buildLiveSectorCommentary', () => {
  it('generates real-time commentary with leader, laggard, drawdown range and regime', () => {
    const rows = [
      row('688498', '源杰科技', 2.0, 60.5, -12.0, 80),
      row('300502', '新易盛', -1.0, -42.2, -48.0, 32),
      row('300308', '中际旭创', 0.5, -33.1, -35.0, 28),
    ];
    const regime: SectorRegime = {
      name: '光模块', layer: 'L2', regime: 'S2', breadth_ma20_pct: 60, avg_chg_pct: 0.5,
      avg_drawdown_pct: -31.7, action: '右侧试探观察', sample_size: 3, crowd_pct: 99.2, crowd_alert: true,
    };
    const text = buildLiveSectorCommentary('光模块', '2026-12-22', rows, regime);
    expect(text).toContain('2026-12-22 实时研判');
    expect(text).toContain('源杰科技（+60.5%）领跑');
    expect(text).toContain('新易盛（-42.2%）相对承压');
    expect(text).toContain('-48.0% ~ -12.0%');
    expect(text).toContain('中位 PE(TTM) 约 32.0×');
    expect(text).toContain('S2（企稳确认');
    expect(text).toContain('99.2%（🔥 高拥挤警戒）');
  });
});
