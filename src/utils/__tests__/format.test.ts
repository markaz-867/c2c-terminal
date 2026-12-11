import { describe, expect, it } from 'vitest';
import {
  bandPosition,
  fmtDelta,
  fmtKeyPct,
  fmtNum,
  fmtPct,
  isNum,
  NA,
  numClass,
  toneOf,
} from '../format';

describe('format.ts · 缺失值与数值格式', () => {
  it('null / undefined / NaN 一律显示 —，绝不回落为 0', () => {
    expect(fmtNum(null)).toBe(NA);
    expect(fmtNum(undefined)).toBe(NA);
    expect(fmtNum(Number.NaN)).toBe(NA);
    expect(fmtPct(null)).toBe(NA);
    expect(fmtKeyPct(undefined)).toBe(NA);
    expect(fmtDelta(Number.NaN)).toBe(NA);
    expect(isNum(0)).toBe(true);
    expect(isNum('0')).toBe(false);
  });

  it('百分比带符号规则与 1 位小数关键列', () => {
    expect(fmtPct(1.234, 2)).toBe('+1.23%');
    expect(fmtPct(-1.236, 2)).toBe('-1.24%');
    expect(fmtPct(0, 2)).toBe('0.00%');
    expect(fmtKeyPct(-18.88)).toBe('-18.9%');
    expect(fmtKeyPct(-41.92)).toBe('-41.9%');
    expect(fmtKeyPct(-65.08)).toBe('-65.1%');
  });

  it('A 股红涨绿跌样式工具', () => {
    expect(toneOf(1)).toBe('up');
    expect(toneOf(-1)).toBe('down');
    expect(toneOf(0)).toBe('flat');
    expect(toneOf(null)).toBe('flat');
    expect(numClass(1)).toContain('text-up');
    expect(numClass(-1)).toContain('text-down');
    expect(numClass(null)).toContain('text-flat');
  });

  it('价格带位置夹紧到 0-100，缺失区间返回 0', () => {
    expect(bandPosition(50, 0, 100)).toBe(50);
    expect(bandPosition(200, 0, 100)).toBe(100);
    expect(bandPosition(-20, 0, 100)).toBe(0);
    expect(bandPosition(50, 0, 0)).toBe(0);
  });
});
