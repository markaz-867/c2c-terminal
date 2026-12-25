import { Microscope } from 'lucide-react';
import { useState } from 'react';
import type { SemiEquipAuditData } from '../../types/c2c';
import { fmtNum, fmtPct, numClass } from '../../utils/format';
import { filterSemiEquipStocks, isSemiEquipCrowded } from '../../utils/semiEquip';
import { HedgeCard, StockTable, StrategyCard } from './PhysicalAiPanel';

function EventCard({ audit }: { audit: SemiEquipAuditData }) {
  const { window_0_20: results, sample_warning } = audit.policy_event_study;
  const passed = Object.values(results).filter(row => row.significant_fdr_05).length;
  return <article className="card min-w-0 space-y-2 p-3">
    <h4 className="font-semibold">L1-B 出口管制升级事件 CAR 实证 · [0,+20]</h4>
    <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-right num [&_th]:px-2 [&_td]:px-2 [&_tr]:h-7 [&_tbody_tr]:border-t [&_tbody_tr]:border-line">
        <thead className="bg-surface-2 text-ink-3"><tr>
          <th className="text-left">阵营</th><th>平均 CAR</th><th>安慰剂漂移</th><th>净冲击</th><th>q(BH-FDR)</th>
        </tr></thead>
        <tbody>{audit.engine_scissors.engines.map(({ key, label }) => {
          const row = results[key];
          return <tr key={key}>
            <th className="text-left">{label}</th><td>{fmtPct(row.mean_car_pct)}</td>
            <td>{fmtPct(row.placebo_baseline_pct)}</td>
            <td className={numClass(row.net_shock_pct)}>{fmtPct(row.net_shock_pct)}</td>
            <td>{fmtNum(row.q, 3)}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    <p className="text-ink-3">{passed}/{Object.keys(results).length} 通过多重检验 · {sample_warning}</p>
  </article>;
}

export function SemiEquipPanel({ audit }: { audit: SemiEquipAuditData }) {
  const [selected, setSelected] = useState<string | null>(null);
  const { stocks, subchains, etfs, asof_date } = audit.latest_snapshot;
  const visible = filterSemiEquipStocks(stocks, selected);
  return <section className="min-w-0 space-y-3 border-t border-line pt-4 text-[11px]">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="text-[13px] font-semibold"><Microscope size={15} strokeWidth={1.75} aria-hidden className="mr-1 inline-block align-text-bottom" />EXP-09 · 国产半导体设备 / 零部件 / EDA 独立观察池（{stocks.length} 只 + {etfs.length} ETF · {subchains.length} 大子链）</h3>
      <span className="chip border-amber bg-amber/10 font-semibold text-amber">[O] 仅观察 · 不入生产信号</span>
    </div>
    <p className="text-ink-3">策略审计截至 {audit._meta.asof_date} · {audit.verdict.summary_zh}</p>
    <div className="grid gap-3 xl:grid-cols-3">
      <HedgeCard hedge={audit.correlation_and_hedge} showBeta />
      <StrategyCard audit={audit} />
      <EventCard audit={audit} />
    </div>
    <h4 className="font-semibold">设备 ETF 基准 · {asof_date}</h4>
    <div className="grid gap-2 sm:grid-cols-2">
      {etfs.map(etf => <article key={etf.code} className="card flex flex-wrap items-center gap-2 p-3 num">
        <b>{etf.code} {etf.name}</b><span className="chip">{etf.regime}</span>
        <span>现价 {fmtNum(etf.last, 3)}</span><span className={numClass(etf.chg_pct)}>今日 {fmtPct(etf.chg_pct)}</span>
        <span>MA20 乖离 Z {fmtNum(etf.bias_ma20_z)}</span><span>20 日均额 {fmtNum(etf.avg_amount_20d_yi)} 亿</span>
      </article>)}
    </div>
    <h4 className="font-semibold">子链状态与拥挤度 · 点击筛选，再点取消</h4>
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {subchains.map(chain => {
        const active = selected === chain.subchain;
        const hot = isSemiEquipCrowded(chain.crowd_pct);
        return <button key={chain.subchain} type="button" aria-pressed={active}
          onClick={() => setSelected(active ? null : chain.subchain)}
          className={`rounded-md border p-3 text-left hover:border-accent ${active ? 'border-accent bg-accent/10' : 'border-line bg-surface-2'}`}>
          <b>{chain.subchain} · {chain.count} 只</b>
          <span className="mt-2 flex flex-wrap items-center gap-2">
            <span className="chip">{chain.regime}</span>
            <span className={numClass(chain.avg_chg_pct)}>{fmtPct(chain.avg_chg_pct)}</span>
            <span className={hot ? 'ml-auto font-semibold text-amber' : 'ml-auto text-ink-3'}>
              拥挤度 {fmtPct(chain.crowd_pct, 1, false)}
            </span>
          </span>
        </button>;
      })}
    </div>
    <h4 aria-live="polite" className="font-semibold">核心标的截面 · {selected ?? '全部子链'}（{visible.length} 只）</h4>
    <StockTable stocks={visible} />
  </section>;
}
