import snapshot from '../../../public/data/snapshots/2026-12-24.json';
import alerts from '../../../public/data/signals/alerts_latest.json';
import intel from '../../../public/data/signals/intel_latest.json';
import { ActionDeskWorkspace } from '../../components/sections/ActionDeskWorkspace';
import type { AlertsLatestData, IntelLatestData, SnapshotData, AlertCandidateItem } from '../../types/c2c';
import { loadAccountProfile } from '../personalAccount';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MiniSparkline, PriceGaugeBar } from '../../components/common/MicroCharts';
import { stripUiEmoji } from '../format';

const emoji = /[\u{1F300}-\u{1FAFF}\u2600-\u27BF\uFE0F\p{Emoji_Presentation}]/u;

describe('展示文字', () => {
  it('清洗图标、组合字符和空白，保留中英文数字与金融符号', () => {
    expect(stripUiEmoji(' 🛡️ 防守轻仓 0.35× ')).toBe('防守轻仓 0.35×');
    expect(stripUiEmoji('🔥 高拥挤  ⏰ AI +1.3% / ¥9–¥10 ≤ 12')).toBe('高拥挤 AI +1.3% / ¥9–¥10 ≤ 12');
    expect(stripUiEmoji('👩‍💻⚙️🚦✅')).toBe('');
    expect(stripUiEmoji(null)).toBe('');
    expect(stripUiEmoji(undefined)).toBe('');
  });

  it('组件和工具源码不含界面 Emoji', () => {
    const files = import.meta.glob<string>(['/src/components/**/*.{ts,tsx,js,jsx,css}', '/src/utils/**/*.{ts,tsx,js,jsx,css}', '!/src/**/__tests__/**'],
      { query: '?raw', import: 'default', eager: true });
    for (const dir of ['components', 'utils']) expect(Object.keys(files).some(p => p.includes('/' + dir + '/'))).toBe(true);
    expect(Object.keys(files).filter(p => emoji.test(files[p]))).toEqual([]);
  });
});

describe('MiniSparkline', () => {
  const spark = (series: number[] | null) => renderToStaticMarkup(createElement(MiniSparkline, { series }));
  it('小数收益连乘上涨，显示面积、折线和终点', () => {
    const html = spark([0.02, -0.01]);
    for (const part of ['var(--up)', 'width="68"', 'height="22"', 'aria-hidden="true"', 'opacity="0.14"', '<polyline', '<circle']) expect(html).toContain(part);
  });
  it('等幅先涨后跌净值小于 1', () => expect(spark([0.1, -0.1])).toContain('var(--down)'));
  it('平盘居中且无非数值', () => expect(spark([0, 0])).toContain('cy="11"'));
  it('缺失或不足两个有效点时占位', () => {
    for (const s of [null, [], [0, NaN, Infinity]]) expect(spark(s)).toContain('—');
  });
});

describe('PriceGaugeBar', () => {
  it('开仓区间与止损、基准共享坐标', () => {
    const html = renderToStaticMarkup(createElement(PriceGaugeBar, { mode: 'entry', low: 95, high: 110, current: 100, stopPrice: 90 }));
    for (const part of ['止损 ¥90.00', '参考区间 ¥95.00–¥110.00', '距止损 +10.0%', 'x1="8%"', 'cx="50%"', 'width="63%"']) expect(html).toContain(part);
  });
  it.each([[91, 'emerald'], [92, 'amber'], [97, 'amber'], [98, 'red'], [100, 'red']] as const)('持仓止损 %d 的安全垫分级', (stopPrice, tone) => {
    const html = renderToStaticMarkup(createElement(PriceGaugeBar, { mode: 'holding', stopPrice, current: 100, entryPrice: 100, high: 100 }));
    expect(html).toMatch(new RegExp('text-' + tone + '[^>]*>安全垫'));
    expect(html).not.toMatch(/NaN|Infinity/);
  });
  it('空值及零现价安全降级', () => {
    const base = { stopPrice: null, current: null, high: null };
    for (const props of [{ ...base, mode: 'entry', low: null }, { ...base, mode: 'holding', entryPrice: NaN, current: 0 }] as const) {
      const html = renderToStaticMarkup(createElement(PriceGaugeBar, props));
      expect(html).toContain('—');
      expect(html).not.toMatch(/NaN|Infinity|<circle/);
    }
  });
});

it('交易台渲染新信号、开仓计划与清洗后的公告和触发证据', () => {
  const signal: AlertCandidateItem = {
    code: '603893', name: '瑞芯微', sector: '国产AI芯片', track_tier: 'core',
    primary_pool: 'trend_pullback', matched_pools: ['trend_pullback'], score: 80, regime: 'S3',
    last: 10, chg_pct: 1, avg_amount_20d_yi: 10, stop_price: 9, invalidation: '跌破止损',
    trigger_reasons: ['🔥 回踩确认'],
  };
  const intelLatest: IntelLatestData = {
    ...intel as IntelLatestData,
    stock_announcements: [{
      code: signal.code, name: signal.name, risk_level: 'risk', badge: '⚠️ 风险公告',
      notice_date: alerts.asof_date, title: '公告标题', url: '#notice', art_code: '1', state: 'L',
    }],
  };
  const html = renderToStaticMarkup(createElement(ActionDeskWorkspace, {
    alerts: { ...alerts as AlertsLatestData, new_alerts: [signal], is_intraday: false },
    rules: null, intelLatest, catalystProposals: null, onOpen: () => {},
    snapshot: snapshot as unknown as SnapshotData, accountProfile: loadAccountProfile(),
  }));
  expect(html).not.toMatch(emoji);
  for (const label of ['回踩确认', '风险公告', '下一交易日开盘', '09:25–09:30', '最坏估算亏', '距止损 +10.0%']) {
    expect(html).toContain(label);
  }
});
