import { describe, expect, it } from 'vitest';
import { displayModuleTitle, METAL_NAMES, METAL_VALUE_CHAIN, uniqueRowsWithMetric } from '../visuals';
import type { LiveEquityRow } from '../../types/c2c';

describe('visual helpers', () => {
  it('修正展示层遗留标题而不改原始标题', () => {
    expect(displayModuleTitle('先进封装', '⑦ A 股 HBM 标的估值')).toContain('先进封装产业链标的估值');
    expect(displayModuleTitle('国产AI芯片', '④ 中国 HBM 自给率')).toContain('国产 AI 芯片自给率');
    expect(displayModuleTitle('其他', '原始标题')).toBe('原始标题');
  });
  it('保留上游小金属 12×4 结构', () => {
    expect(METAL_NAMES).toHaveLength(12);
    expect(METAL_VALUE_CHAIN).toHaveLength(4);
  });
  it('过滤缺失指标且按代码去重，不把 null 当成 0', () => {
    const base = { code: '1', name: 'A', ytd_pct: null } as unknown as LiveEquityRow;
    const valid = { ...base, ytd_pct: 2 };
    expect(uniqueRowsWithMetric([base, valid, valid], 'ytd_pct')).toEqual([valid]);
  });
});
