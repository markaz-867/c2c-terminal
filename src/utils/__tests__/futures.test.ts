import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import archived from '../../../public/data/snapshots/2026-12-01.json';
import upstream from '../../../public/data/static/upstream_annual.json';
import { broadTable } from '../../components/sections/OverviewSection';
import { MarketDataTable } from '../../components/tables/MarketDataTable';
import { useGlobalSearch } from '../../hooks/useGlobalSearch';
import type { SnapshotData, UpstreamAnnual } from '../../types/c2c';
import { allRows, computeDiff } from '../diff';

const old = archived as unknown as SnapshotData;
const annual = upstream as unknown as UpstreamAnnual;
const futures = ['IC', 'IM'].map((symbol) => ({
  ...old.indices[0], code: symbol + '0', name: symbol + '主力连续',
  last: 6060, prev_close: 6000, chg_pct: 1, ret20_series: Array(20).fill(0.01),
  kline_src: '东财中金所日K',
}));
const live = { ...old, futures };

function renderBroad(snapshot: SnapshotData) {
  const { title, note, rows } = broadTable(snapshot, annual, '');
  const diff = computeDiff(allRows(snapshot), { kind: 'prev_close' });
  return renderToStaticMarkup(createElement(MarketDataTable, { title, note, rows, diff, onOpen: () => {} }));
}

it('宽基表同步显示两条期货及走势，对比前收使用日 K 昨收', () => {
  const html = renderBroad(live);
  expect(html).toContain('2 股指期货主连（12-01 [L]），全部已同步刷新');
  expect(html).not.toContain('未刷新');
  const diff = computeDiff(allRows(live), { kind: 'prev_close' });
  for (const row of futures) {
    expect(html.split('</tr>').find(tr => tr.includes(row.code))).toContain('<polyline');
    expect(diff.rows.get(row.code)).toMatchObject({ baseLast: 6000, deltaAbs: 60, deltaPct: 1 });
  }
});

it('旧快照只在宽基表回退到上游，跨日对比不使用占位价格', () => {
  expect(renderBroad(old)).toContain('上游 2026-11-30（未刷新）');
  expect(broadTable(old, annual, '').rows.slice(-2).map(r => r.chg_pct)).toEqual([null, null]);
  const diff = computeDiff(allRows(live), { kind: 'snapshot', baseDate: old._meta.asof_date }, allRows(old));
  expect(diff.rows.get('IM0')?.deltaPct).toBeNull();
});

it('全局搜索按代码打开当日期货档案', () => {
  function SearchProbe() {
    const { search } = useGlobalSearch({ snapshot: live, ledger: null, boards: null });
    for (const row of futures) {
      expect(search(row.code.toLowerCase(), null)[0].payload).toMatchObject({ kind: 'equity', row });
    }
    return null;
  }
  renderToStaticMarkup(createElement(SearchProbe));
});
