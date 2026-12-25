import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import report from '../../../public/data/static/semi_equip_audit.json';
import universe from '../../../public/data/static/semi_equip_universe.json';
import physical from '../../../public/data/static/physical_ai_universe.json';
import policy from '../../../public/data/static/l1b_policy_events.json';
import tags from '../../../public/data/static/stock_tags.json';
import latest from '../../../public/data/snapshots/2026-12-24.json';
import alerts from '../../../public/data/signals/alerts_latest.json';
import { DecisionDeskSection } from '../../components/sections/DecisionDeskSection';
import { QuantDynamicTab } from '../../components/sections/QuantDynamicTab';
import { TodayActionBanner } from '../../components/sections/TodayActionBanner';
import type { AlertsLatestData, SemiEquipAuditData, SnapshotData, StockTags } from '../../types/c2c';
import { loadAccountProfile } from '../personalAccount';
import { filterSemiEquipStocks, formatSpreadPct, isSemiEquipCrowded } from '../semiEquip';

const audit = report as unknown as SemiEquipAuditData;
const { stocks, etfs, subchains } = audit.latest_snapshot;
const codes = (rows: { code: string }[]) => rows.map(row => row.code).sort();
const pool = new Set(codes([...stocks, ...etfs]));
const accountProfile = loadAccountProfile();
const alertsLatest = alerts as AlertsLatestData;
const noop = () => {};

function desk(tab: 1 | 5, semiEquipAudit: SemiEquipAuditData | null) {
  return renderToStaticMarkup(createElement(DecisionDeskSection, {
    tab, semiEquipAudit, accountProfile, alertsLatest, theme: 'light',
    snapshot: latest as unknown as SnapshotData, stockTags: tags as StockTags,
    quantLab: null, signalAudit: null, dynamicUniverse: null, physicalAiAudit: null,
    intelLatest: null, catalystProposals: null, backtestSummary: null, alertRules: null,
    onNavigate: noop, onOpen: noop, setTab: noop,
  }));
}

describe('EXP-09 观察隔离', () => {
  it('核对两份名单、状态及与主池和 EXP-08 的交集', () => {
    expect(universe._meta.state).toBe('O');
    expect(audit._meta.state).toBe('O');
    expect(audit.verdict.recommendation).toBe('observation_only');
    expect(stocks).toHaveLength(23);
    expect(etfs).toHaveLength(2);
    expect(pool.size).toBe(25);
    expect(codes(stocks)).toEqual(codes(universe.stocks));
    expect(codes(etfs)).toEqual(codes(universe.etfs));
    expect(Object.keys(tags)).toHaveLength(157);
    expect(physical.stocks).toHaveLength(28);
    expect([...Object.keys(tags), ...codes(physical.stocks)].filter(code => pool.has(code))).toEqual([]);
  });

  it('按子链筛选与恢复，拥挤度含 90% 边界，缺失值不补零', () => {
    expect(subchains).toHaveLength(4);
    for (const chain of subchains) {
      const subset = filterSemiEquipStocks(stocks, chain.subchain);
      expect(subset).toHaveLength(chain.count);
      expect(subset.every(s => s.subchain === chain.subchain)).toBe(true);
    }
    expect(filterSemiEquipStocks(stocks, null)).toBe(stocks);
    expect(filterSemiEquipStocks(stocks, '未知')).toEqual([]);
    expect([null, 89.99, 90, 95].map(isSemiEquipCrowded)).toEqual([false, false, true, true]);
    expect([null, 1, -8.336].map(formatSpreadPct)).toEqual(['—', '+1.00%', '-8.34%']);
  });

  it('Tab 1 仅增加紧凑条带，倒计时来自 L1-B', () => {
    const html = desk(1, audit);
    const baseline = desk(1, null);
    const count = (s: string) => s.match(/<[a-z]/g)?.length ?? 0;
    expect(count(html) - count(baseline)).toBeLessThanOrEqual(45);
    expect(html).toContain('[O] 地缘双引擎');
    expect(baseline).not.toContain('EXP-09');
    expect(html).not.toContain('设备 ETF 基准');
    for (const m of audit.engine_scissors.upcoming_milestones) {
      expect(policy.upcoming_milestones).toContainEqual(expect.objectContaining({ id: m.id, title: m.title }));
      expect(html).toContain(m.days_remaining >= 0 ? '剩 ' + m.days_remaining + ' 天' : '窗已过');
    }
  });

  it('Tab 6 展示审计、ETF 和全部核心标的', () => {
    const html = renderToStaticMarkup(createElement(QuantDynamicTab, {
      quantLab: null, signalAudit: null, dynamicUniverse: null, physicalAiAudit: null, semiEquipAudit: audit,
    }));
    for (const value of ['[O] 仅观察', 'U5 未通过', '+93.91%', '-8.03%', '41.7%', '1.175', '0/4 通过多重检验', ...pool]) {
      expect(html).toContain(value);
    }
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(4);
  });

  it('Tab 5 输出不变，今日行动与 new_alerts 无观察池标的', () => {
    expect(desk(5, audit)).toBe(desk(5, null));
    expect(alertsLatest.new_alerts.filter(row => pool.has(row.code))).toEqual([]);
    const banner = renderToStaticMarkup(createElement(TodayActionBanner, {
      accountProfile, alerts: alertsLatest, intelLatest: null, catalystProposals: null,
      catalystStatus: null, onChange: () => true, onReview: noop,
    }));
    expect(banner).not.toMatch(/EXP-09|地缘双引擎/);
    for (const code of pool) expect(banner).not.toContain(code);
  });
});
