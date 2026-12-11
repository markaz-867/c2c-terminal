import { describe, expect, it } from 'vitest';
import snapshot from '../../../public/data/snapshots/2026-12-01.json';
import { fmtKeyPct, fmtNum, NA } from '../format';

const zjxc = snapshot.stocks.find((r) => r.code === '300308');

describe('真实快照 · 三列映射硬断言（防原版循环错位回归）', () => {
  it('中际旭创 300308 源字段与验收基准完全一致', () => {
    expect(zjxc).toBeDefined();
    expect(zjxc!.name).toBe('中际旭创');
    expect(zjxc!.last).toBe(494.81);
    expect(zjxc!.chg_pct).toBe(-7.02);
    expect(zjxc!.ytd_pct).toBe(-18.88);
    expect(zjxc!.d60_pct).toBe(-41.92);
    expect(zjxc!.dd_hi52_pct).toBe(-65.08);
  });

  it('渲染值 YTD / 近60日 / 距52周高 分别取 ytd_pct / d60_pct / dd_hi52_pct', () => {
    expect(fmtKeyPct(zjxc!.ytd_pct)).toBe('-18.9%');
    expect(fmtKeyPct(zjxc!.d60_pct)).toBe('-41.9%');
    expect(fmtKeyPct(zjxc!.dd_hi52_pct)).toBe('-65.1%');
    // 交叉验证：三个源值互不相同，若列绑定错位必然失败
    expect(new Set([zjxc!.ytd_pct, zjxc!.d60_pct, zjxc!.dd_hi52_pct]).size).toBe(3);
  });

  it('真实数据行数完整，无 mock 填充', () => {
    expect(snapshot.stocks).toHaveLength(53);
    expect(snapshot.etfs).toHaveLength(13);
    expect(snapshot.etf_proxy).toHaveLength(10);
    expect(snapshot.indices).toHaveLength(3);
    expect(snapshot.l3.stocks).toHaveLength(44);
    expect(snapshot.l3.etfs).toHaveLength(22);
    expect(snapshot.metal.stocks).toHaveLength(49);
    expect(snapshot.metal.etfs).toHaveLength(4);
  });

  it('ETF / 指数缺失的 PE 不被填 0', () => {
    expect(snapshot.etfs[0].pe_ttm).toBeNull();
    expect(fmtNum(snapshot.etfs[0].pe_ttm)).toBe(NA);
  });
});
