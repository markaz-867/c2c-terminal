import { Bot } from 'lucide-react';
import { useState } from 'react';
import type { PhysicalAiAuditData, PhysicalAiStock, SemiEquipAuditData } from '../../types/c2c';
import { fmtNum, fmtPct, numClass } from '../../utils/format';
import { filterPhysicalAiStocks, isPhysicalAiCrowded } from '../../utils/physicalAi';

const benchmarks = [
  ['overseas', '出海链'], ['domestic', '国产链'], ['resource', '小金属'], ['c2c_all', 'C2C 全池'],
] as const;
const periods = [['full', '全周期'], ['out_of_train', '训练外'], ['oos', 'OOS']] as const;
const tableStyle = 'w-full whitespace-nowrap text-right num [&_th]:px-2 [&_td]:px-2 [&_tr]:h-7 [&_tbody_tr]:border-t [&_tbody_tr]:border-line';

type ObservationAudit = PhysicalAiAuditData | SemiEquipAuditData;

export function HedgeCard({ hedge, showBeta }: { showBeta?: boolean; hedge: ObservationAudit['correlation_and_hedge'] }) {
  return <article className="card min-w-0 space-y-2 p-3">
    <h4 className="font-semibold">相关性与压力对冲（出海链 &amp; C2C 全池）</h4>
    <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
      {benchmarks.map(([key, name]) => <div key={key} className="rounded bg-surface-2 p-2">
        <div className="text-ink-3">{name} · 训练外相关</div>
        <b className="num text-sm">{fmtNum(hedge.out_of_train[key], 3)}</b>
      </div>)}
    </div>
    <div className="overflow-x-auto">
      <table className={tableStyle}>
        <thead className="text-ink-3"><tr><th className="text-left">20 日跌幅 ≥ 10%</th><th>窗口数</th><th>相对缓冲</th><th>缓冲胜率</th></tr></thead>
        <tbody>{(['overseas', 'c2c_all'] as const).map(key => {
          const stress = hedge.stress_20d[key];
          return <tr key={key}>
            <th className="text-left">{key === 'overseas' ? '出海链' : 'C2C 全池'}</th>
            <td>{stress.windows}</td>
            <td className={numClass(stress.hedge_spread_pct)}>{fmtPct(stress.hedge_spread_pct)}</td>
            <td>{fmtPct(stress.positive_buffer_win_rate_pct, 1, false)}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    <p className="text-ink-3">{showBeta && <>对 C2C 全池 Beta {fmtNum(hedge.beta_vs_c2c_all, 3)} · </>}压力窗口可重叠。相对缓冲为观察池与基准的平均收益差，观察池仍可能下跌。</p>
  </article>;
}

export function StrategyCard({ audit }: { audit: ObservationAudit }) {
  const { strategy_audit: strategy, verdict } = audit;
  return <article className="card min-w-0 space-y-2 p-3">
    <h4 className="font-semibold">V3.8-Frozen 策略跨池迁移{verdict.u5_passed ? '复核' : '证伪'}（U5 {strategy.sims.toLocaleString('en-US')} 次对照）</h4>
    <div className="overflow-x-auto">
      <table className={tableStyle}>
        <thead className="bg-surface-2 text-ink-3"><tr>
          <th className="text-left">区间</th><th>冻结净收益</th><th>等仓位超额</th><th>随机选股分位</th><th>S1 影子净收益</th>
        </tr></thead>
        <tbody>{periods.map(([key, name]) => {
          const row = strategy[key];
          const rank = row.random_stock_percentile;
          return <tr key={key} className={key === 'out_of_train' ? 'bg-amber/10 font-semibold' : ''}>
            <th className="text-left">{name}</th>
            <td className={numClass(row.frozen.total_ret_pct)}>{fmtPct(row.frozen.total_ret_pct)}</td>
            <td>{fmtPct(row.alpha_vs_same_exposure_pct)}</td>
            <td>{fmtPct(rank == null ? null : rank * 100, 1, false)}</td>
            <td>{fmtPct(row.s1.total_ret_pct)}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    <p className="text-ink-3">训练外含验证期与 OOS。随机对照仅计区间内完整交易，分位不代表显著性。</p>
    {!verdict.u5_passed && <p className="text-amber">{audit._meta.experiment === 'EXP-09'
      ? 'U5 未通过。高 Beta 板块驱动而非选股 Alpha，严禁自动发信号，右侧趋势确认时设备 ETF 性价比更高。'
      : '本次回测显示，算力回踩模型不适用于高波动机器人主题，故严格隔离，不自动发信号。'}</p>}
  </article>;
}

export function StockTable({ stocks }: { stocks: readonly PhysicalAiStock[] }) {
  return <div className="max-h-72 overflow-auto rounded border border-line">
    <table className={tableStyle}>
      <thead className="sticky top-0 bg-surface-2 text-ink-3"><tr>
        <th className="text-left">代码 / 名称</th><th className="text-left">子链</th><th>状态</th>
        <th>现价</th><th>今日涨跌</th><th>YTD</th><th>距 52 周高</th><th>MA20 乖离 Z</th>
        <th>缩量比 5/20</th><th>20 日均额（亿）</th>
      </tr></thead>
      <tbody>{stocks.map(stock => <tr key={stock.code} className="hover:bg-surface-2">
        <th className="text-left"><span className="code-font text-ink-3">{stock.code}</span> {stock.name}</th>
        <td className="text-left">{stock.subchain}</td><td>{stock.regime}</td><td>{fmtNum(stock.last)}</td>
        <td className={numClass(stock.chg_pct)}>{fmtPct(stock.chg_pct)}</td>
        <td className={numClass(stock.ytd_pct)}>{fmtPct(stock.ytd_pct, 1)}</td>
        <td>{fmtPct(stock.dd_hi52_pct, 1)}</td><td>{fmtNum(stock.bias_ma20_z)}</td>
        <td>{fmtNum(stock.shrink_5_20)}</td><td>{fmtNum(stock.avg_amount_20d_yi)}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

export function PhysicalAiPanel({ audit }: { audit: PhysicalAiAuditData }) {
  const [selected, setSelected] = useState<string | null>(null);
  const { stocks, subchains, asof_date } = audit.latest_snapshot;
  const visible = filterPhysicalAiStocks(stocks, selected);
  return <section className="min-w-0 space-y-3 border-t border-line pt-4 text-[11px]">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="text-[13px] font-semibold"><Bot size={15} strokeWidth={1.75} aria-hidden className="mr-1 inline-block align-text-bottom" />EXP-08 · 物理 AI / 具身智能独立观察池（{stocks.length} 只 · {subchains.length} 大子链）</h3>
      <span className="chip border-amber bg-amber/10 font-semibold text-amber">[O] 仅观察 · 不入生产信号</span>
      {!audit.verdict.u5_passed && <span className="text-amber">U5 未通过：仅作独立观察与轮动对照</span>}
    </div>
    <p className="text-ink-3">影子实证截至 {audit._meta.asof_date} · {audit.verdict.summary_zh}</p>
    <div className="grid gap-3 xl:grid-cols-2">
      <HedgeCard hedge={audit.correlation_and_hedge} />
      <StrategyCard audit={audit} />
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <h4 className="font-semibold">BOM 子链状态与拥挤度 · {asof_date}</h4>
      <span className="text-ink-3">点击子链筛选标的，再点取消</span>
    </div>
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {subchains.map(chain => {
        const active = selected === chain.subchain;
        const crowded = isPhysicalAiCrowded(chain.crowd_pct);
        return <button key={chain.subchain} type="button" aria-pressed={active}
          onClick={() => setSelected(active ? null : chain.subchain)}
          className={`rounded-md border p-3 text-left hover:border-accent ${active ? 'border-accent bg-accent/10' : 'border-line bg-surface-2'}`}>
          <span className="flex items-center justify-between gap-1">
            <b>{chain.subchain} · {chain.count} 只</b>
            <span className={numClass(chain.avg_chg_pct)}>日均涨跌 {fmtPct(chain.avg_chg_pct)}</span>
          </span>
          <span className="mt-2 flex flex-wrap items-center gap-2">
            <span className="chip">主导 {chain.regime}</span>
            <span>S2–S4 {fmtPct(chain.s2_s3_s4_pct, 1, false)}</span>
            <span className={crowded ? 'ml-auto font-semibold text-amber' : 'ml-auto text-ink-3'}>
              {crowded ? '高拥挤' : '拥挤度'} {fmtPct(chain.crowd_pct, 1, false)}
            </span>
          </span>
        </button>;
      })}
    </div>
    <h4 aria-live="polite" className="font-semibold">核心标的截面 · {selected ?? '全部子链'}（{visible.length} 只）</h4>
    <StockTable stocks={visible} />
  </section>;
}
