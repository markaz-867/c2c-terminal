import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  boardOfCode, buildTradeLogCsv, computeAccountDrawdown, computeExecutionDeviation, exportTradeLogsJson, mergeTradeLogs,
  parseTradeLogsBackup, summarizeTradeDeviations, fallbackEtfForSector, loadAccountProfile, loadTradeLogs,
  saveAccountProfile, saveTradeLogs, sizeSignalForAccount, type PersonalTradeLogItem,
} from '../personalAccount';

const profile = loadAccountProfile();
const signal = { code: '300502', sector: '光模块', last: 202, stop_price: 195 };
const trade: PersonalTradeLogItem = {
  id: '1', signalDate: '2026-12-22', code: '000001', name: '平安银行', systemAction: '买入,跟踪',
  myAction: 'skipped', fillPrice: null, shares: null, deviationReason: '跳空,"超预算"\n观望', createdAt: '2026-12-22T08:00:00Z',
};

describe('个人账户与整手测算', () => {
  it('默认 10 万元、1% 单笔风险无法买入一手新易盛', () => {
    expect(profile).toEqual({ capitalYuan: 100000, riskPerTradePct: 1, enabledBoards: { main: true, chinext: true, star: false, bse: false } });
    expect(sizeSignalForAccount(signal, profile)).toMatchObject({
      status: 'insufficient_budget', shares: 0, minOrderYuan: 20200, maxAmount: 10000,
      atr2Pct: 10, fallbackEtf: '515880 通信ETF',
    });
  });
  it('44 元华懋科技按 6% ATR 计算，可买 100 股', () => {
    expect(sizeSignalForAccount({ code: '603306', sector: '光刻胶', last: 44, stop_price: 42, atr14_pct: 6 }, profile))
      .toMatchObject({ status: 'buyable', shares: 100, amount: 4400, estWorstLossYuan: 528, estLossPct: 12 });
  });
  it('科创板权限优先，开通后按 200 股取整', () => {
    const star = { ...signal, code: '688981', last: 30, stop_price: 29 };
    expect(sizeSignalForAccount(star, profile)).toMatchObject({ minLot: 200, status: 'no_permission' });
    expect(sizeSignalForAccount(star, { ...profile, enabledBoards: { ...profile.enabledBoards, star: true } }))
      .toMatchObject({ status: 'buyable', shares: 200, minOrderYuan: 6000 });
    expect(sizeSignalForAccount({ ...star, last: 202 }, profile).status).toBe('no_permission');
  });
  it('止损距离更大时采用止损距离，缺价不下单', () => {
    expect(sizeSignalForAccount({ ...signal, last: 50, stop_price: 40 }, profile))
      .toMatchObject({ stopDistPct: 20, estLossPct: 20, shares: 100, estWorstLossYuan: 1000 });
    expect(sizeSignalForAccount({ ...signal, last: null }, profile).shares).toBe(0);
    expect(sizeSignalForAccount({ ...signal, stop_price: null, atr14_pct: 0 }, profile).maxAmount).toBe(0);
  });
  it('识别板块和赛道参考', () => {
    expect(['689009', '301001', '830001', '430001', '920001', '000001'].map(boardOfCode))
      .toEqual(['star', 'chinext', 'bse', 'bse', 'bse', 'main']);
    expect(['国产AI芯片', '先进封装', '光刻胶', '电子特气', 'HBM'].map(fallbackEtfForSector))
      .toEqual(Array(5).fill('512480 半导体ETF / 588200 科创芯片ETF'));
    expect(['上游小金属材料', '电子布', '其他'].map(fallbackEtfForSector))
      .toEqual(['512400 有色金属ETF', '515880 / 512480', '588000 科创50ETF']);
  });
});

describe('个人日志与浏览器存储', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('CSV 含 BOM、中文表头，转义逗号、引号和换行，保留空成交信息', () => {
    expect(buildTradeLogCsv([trade])).toBe('\uFEFF信号日,代码,名称,系统建议,我的操作,成交价,股数,没照做的原因,计划参考价,执行偏差%\r\n' +
      '2026-12-22,000001,平安银行,"买入,跟踪",跳过,,,"跳空,""超预算""\n观望",,');
  });
  it('无 window 或存储被禁用时安全降级', () => {
    expect(saveTradeLogs([trade])).toBe(false);
    vi.stubGlobal('window', { get localStorage() { throw new Error('disabled'); } });
    expect(loadAccountProfile()).toEqual(profile);
    expect(loadTradeLogs()).toEqual([]);
    expect(saveAccountProfile(profile)).toBe(false);
  });
  it('分开读写配置与日志，容忍损坏数据', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', { localStorage: { getItem: store.get.bind(store), setItem: store.set.bind(store) } });
    const changed = { ...profile, capitalYuan: 50000 };
    saveAccountProfile(changed);
    saveTradeLogs([trade]);
    expect(loadAccountProfile()).toEqual(changed);
    expect(loadTradeLogs()).toEqual([{ ...trade, plannedPrice: null }]);
    store.forEach((_, key) => store.set(key, '{'));
    expect(loadAccountProfile()).toEqual(profile);
    expect(loadTradeLogs()).toEqual([]);
  });
});

describe('执行偏差', () => {
  const above = { ...trade, plannedPrice: 20, fillPrice: 21, shares: 100 };
  it('按计划价计算有符号偏差，拒绝无效价格', () => {
    expect(computeExecutionDeviation(20, 21)).toBe(5);
    expect(computeExecutionDeviation(20, 19)).toBe(-5);
    for (const invalid of [null, undefined, 0, -1, NaN, Infinity]) {
      expect(computeExecutionDeviation(invalid, 10)).toBeNull();
      expect(computeExecutionDeviation(10, invalid)).toBeNull();
    }
  });
  it('平均逐笔偏差，按实际股数累计金额', () => {
    expect(summarizeTradeDeviations([trade, above, { ...above, fillPrice: 18, shares: 200 },
      { ...above, shares: null }])).toEqual({ count: 3, avgDevPct: 0, totalImpactYuan: -300 });
    expect(summarizeTradeDeviations([trade])).toEqual({ count: 0, avgDevPct: null, totalImpactYuan: null });
    expect(summarizeTradeDeviations([{ ...above, shares: null }]).totalImpactYuan).toBeNull();
  });
  it('兼容旧日志并保留新计划价', () => {
    vi.stubGlobal('window', { localStorage: { getItem: () => JSON.stringify([trade, above]) } });
    try {
      expect(loadTradeLogs()).toEqual([{ ...trade, plannedPrice: null }, above]);
    } finally { vi.unstubAllGlobals(); }
  });
  it('CSV 输出计划参考价和百分数', () => {
    expect(buildTradeLogCsv([above])).toMatch(/,20,5\.00$/);
  });
  it('支持 JSON 备份导出、解析校验与按 id 去重合并', () => {
    const raw = exportTradeLogsJson([above]);
    const parsed = parseTradeLogsBackup(raw);
    expect(parsed).toEqual([above]);
    expect(parseTradeLogsBackup('{invalid')).toBeNull();
    const older = { ...trade, id: '2', createdAt: '2026-12-20T08:00:00Z' };
    const merged = mergeTradeLogs([above], [above, older]);
    expect(merged.map((x) => x.id)).toEqual(['1', '2']);
  });
  it('按历史最高资产自动计算回撤与 20% 熔断', () => {
    expect(computeAccountDrawdown(profile)).toBeNull();
    expect(computeAccountDrawdown({ ...profile, capitalYuan: 90000, peakCapitalYuan: 100000 })).toEqual({
      drawdownPct: -10, triggered: false, peakCapitalYuan: 100000,
    });
    expect(computeAccountDrawdown({ ...profile, capitalYuan: 80000, peakCapitalYuan: 100000 })?.triggered).toBe(true);
    expect(computeAccountDrawdown({ ...profile, capitalYuan: 120000, peakCapitalYuan: 100000 })?.drawdownPct).toBe(0);
  });
});
