import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import report from '../../../public/data/static/physical_ai_audit.json';
import { QuantDynamicTab } from '../../components/sections/QuantDynamicTab';
import type { PhysicalAiAuditData } from '../../types/c2c';
import { engineLabel } from '../alerts';
import { filterPhysicalAiStocks, isPhysicalAiCrowded } from '../physicalAi';

const audit = report as PhysicalAiAuditData;
const { stocks, subchains } = audit.latest_snapshot;

function renderTab(physicalAiAudit: PhysicalAiAuditData | null) {
  return renderToStaticMarkup(createElement(QuantDynamicTab, {
    quantLab: null, signalAudit: null, dynamicUniverse: null, physicalAiAudit,
  }));
}

describe('EXP-08 独立观察池', () => {
  it('按子链精确筛选，取消时恢复原顺序和全量数据', () => {
    for (const chain of subchains) {
      const matches = filterPhysicalAiStocks(stocks, chain.subchain);
      expect(matches).toHaveLength(chain.count);
      expect(matches.every(stock => stock.subchain === chain.subchain)).toBe(true);
    }
    expect(filterPhysicalAiStocks(stocks, null)).toBe(stocks);
    expect(filterPhysicalAiStocks(stocks, '未知')).toEqual([]);
  });

  it('拥挤度以百分数计，含 90% 边界，缺失时不预警', () => {
    expect([null, 0, 89.99, 90, 95.2].map(isPhysicalAiCrowded)).toEqual([false, false, false, true, true]);
  });

  it('缺少可选报告时保留原量化实验室', () => {
    const html = renderTab(null);
    expect(html).toContain('量化实验室报告暂不可用');
    expect(html).not.toContain('EXP-08');
  });

  it('展示独立观察标识，区分收益百分数与随机分位小数', () => {
    const html = renderTab(audit);
    expect(engineLabel('physical_ai')).toBe('物理AI');
    expect(html).toContain('[O] 仅观察 · 不入生产信号');
    expect(html).toContain('U5 未通过');
    for (const value of ['+14.34%', '80.7%', '0.489', '-9.06%', '30.9%']) expect(html).toContain(value);
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(6);
    for (const stock of stocks) expect(html).toContain(stock.code);
  });
});
