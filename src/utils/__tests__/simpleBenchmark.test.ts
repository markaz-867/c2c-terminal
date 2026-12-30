import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import raw from '../../../public/data/static/simple_benchmark_audit.json?raw';
import rawEff from '../../../public/data/static/signal_efficacy_audit.json?raw';
import { EvidenceChartsPanel } from '../../components/charts/EvidenceChartsPanel';
import type { SignalEfficacyAudit, SimpleBenchmarkAuditData } from '../../types/c2c';
import { computeConcentrationRobustness, computeQuarterlyTradeMeans, computeUnderwaterStatus } from '../benchmarkRobustness';

const audit: SimpleBenchmarkAuditData = JSON.parse(raw);
const signalAudit: SignalEfficacyAudit = JSON.parse(rawEff);

it('EXP-10 离线扣费与冻结口径', () => {
  expect(new TextEncoder().encode(raw).length).toBeLessThanOrEqual(150000);
  expect(audit).toMatchObject({ status: 'benchmark_only_not_for_production', freeze_date: '2026-09-04',
    execution: 'next_open', buy_cost: 0.0013, sell_cost: 0.0018, c2c: { stocks: 116 }, peer: { stocks: 117 } });
  expect(audit.c2c.curves.dates[0]).toBe(audit.splits.full[0]);
  expect(audit.verdict.summary_zh).toContain('冻结后');
});

it.each(['c2c', 'peer'] as const)('%s 曲线、谷底及完整交易与指标一致', pool => {
  const data = audit[pool];
  const { curves, drawdowns, trade_distribution: dist } = data;
  const n = curves.dates.length;
  expect(curves.dates[n - 1]).toBe(audit.splits.full[1]);
  expect(curves.dates).toContain(audit.freeze_date);
  expect(drawdowns.dates).toEqual(curves.dates);
  expect(curves.kc50).toHaveLength(n);
  expect(curves.kc50[0]).toBe(1);
  for (const key of ['frozen_v38', 'ma60_plain', 'ma60_gated', 'equal_weight'] as const) {
    expect(curves[key]).toHaveLength(n);
    expect(curves[key][0]).toBe(1);
    expect(curves[key][n - 1]).toBeCloseTo(1 + data.full[key].total_ret_pct / 100, 3);
    for (const period of ['full', 'out_of_train', 'oos', 'post_freeze'] as const) {
      const m = data[period][key];
      expect(curves.dates).toContain(m.trough_date);
      expect(m.dd_recovered).toBe(m.max_dd_recovery_days !== null);
      expect(m.max_dd_pct).toBeLessThanOrEqual(0);
      expect(m.annual_turnover).toBeGreaterThanOrEqual(0);
      expect(m.total_cost_pct).toBeGreaterThanOrEqual(0);
      expect(m).toHaveProperty('sharpe');
      expect(m).toHaveProperty('win_rate_pct');
    }
    if (key !== 'ma60_plain') {
      expect(drawdowns[key]).toHaveLength(n);
      const trough = drawdowns[key][curves.dates.indexOf(data.full[key].trough_date)];
      expect(trough).toBe(Math.min(...drawdowns[key]));
      // 曲线保留两位，指标保留四位，允许两者各半个末位的舍入误差。
      expect(Math.abs(trough - data.full[key].max_dd_pct)).toBeLessThanOrEqual(0.00505);
      expect(Math.max(...drawdowns[key])).toBe(0);
    }
  }
  expect(dist.count).toBe(data.full.frozen_v38.trades);
  expect(dist.win_rate_pct).toBe(data.full.frozen_v38.win_rate_pct);
  expect(dist.buckets.map(b => b.label)).toEqual(['<-15%', '-15%~-5%', '-5%~0%', '0%~+10%', '+10%~+30%', '>+30%']);
  expect(dist.buckets.reduce((n, b) => n + b.count, 0)).toBe(dist.count);
});

it.each(['dark', 'light'] as const)('%s 静态渲染三图、默认冻结后风险排序、水下状态与稳健性视图', theme => {
  const html = renderToStaticMarkup(createElement(EvidenceChartsPanel, { audit, signalAudit, theme, liveSignalCount: 3 }));
  expect(html.match(/role="img"/g)).toHaveLength(3);
  expect(html).toContain('实盘 3 / 30 笔');
  expect(html).toContain('全样本参考 ' + audit.c2c.trade_distribution.count + ' / 100 笔');
  expect(html).toContain('冻结后（唯一严格未见区间）两池合计');
  expect(html).toContain('影子净值当前状态');
  expect(html).toContain('稳健性检验 · 去掉最佳大赢家与分季度表现');
  expect(html).toContain(audit.verdict.summary_zh);
  expect(html).not.toMatch(/NaN|Infinity/);
  const rows = html.split('<tbody>')[1].split('</tbody>')[0];
  expect(rows.indexOf('V3.8-Frozen')).toBeLessThan(rows.indexOf('MA60+闸门'));
  expect(rows.indexOf('MA60一条线')).toBeLessThan(rows.indexOf('等权持有'));
});

it('水下回撤、去极值集中度与分季度均值计算准确', () => {
  const uw = computeUnderwaterStatus(audit.c2c.curves.dates, audit.c2c.curves.frozen_v38);
  expect(uw).not.toBeNull();
  expect(uw!.isUnderwater).toBe(true);
  expect(uw!.drawdownPct).toBeLessThan(-30);
  expect(uw!.unrecoveredDays).toBeGreaterThan(100);

  const conc = computeConcentrationRobustness(signalAudit.c2c.trades ?? []);
  expect(conc.totalCount).toBe(297);
  expect(conc.rows.map((r) => r.dropTopK)).toEqual([5, 10, 25]);
  expect(conc.rows[2].trimmedMeanPct).toBeLessThan(0);

  const q = computeQuarterlyTradeMeans(signalAudit.c2c.trades ?? []);
  expect(q.some((x) => x.quarter === '2026Q2' && x.meanPct > 30)).toBe(true);
  expect(q.some((x) => x.quarter === '2026Q3' && x.meanPct < 0)).toBe(true);
});
