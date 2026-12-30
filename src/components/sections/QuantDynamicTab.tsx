import { EvidenceChartsPanel } from '../charts/EvidenceChartsPanel';
import type { ThemeName } from '../../hooks/useTheme';
import { Dices, History, Microscope, Snowflake, TrendingUp } from 'lucide-react';
import { SemiEquipPanel } from './SemiEquipPanel';
import { PhysicalAiPanel } from './PhysicalAiPanel';
import { useMemo, useState } from 'react';
import type { AuditPeriod, DynamicUniverseData, PhysicalAiAuditData, SemiEquipAuditData, QuantLabReport, SimpleBenchmarkAuditData, SignalEfficacyAudit, Regime } from '../../types/c2c';
import { engineLabel } from '../../utils/alerts';
import { fmtNum, fmtPct, numClass, signalText, NA } from '../../utils/format';

interface Props {
  theme?: ThemeName;
  quantLab: QuantLabReport | null;
  signalAudit: SignalEfficacyAudit | null;
  simpleAudit?: SimpleBenchmarkAuditData | null;
  liveSignalCount?: number;
  dynamicUniverse: DynamicUniverseData | null;
  physicalAiAudit: PhysicalAiAuditData | null;
  semiEquipAudit?: SemiEquipAuditData | null;
}
type Engine = 'all' | 'overseas' | 'domestic' | 'resource' | 'app';
const engines: Array<[Engine, string]> = [['all', '全部'], ['overseas', '出海链'], ['domestic', '国产链'], ['resource', '资源盾'], ['app', 'AI应用']];
const strategyOrder = ['V3.4_TrendPullback_20d', 'V3.5_DualEngine', 'V3.3_Current', 'V3.4_IC_Evidence', 'Bench_EW_116', 'Bench_KC50', 'Bench_CSI300'];
const strategyLabels: Record<string, string> = {
  'V3.4_TrendPullback_20d': 'V3.4 主升回踩 20日',
  'V3.5_DualEngine': 'V3.5 双引擎轮动',
  'V3.3_Current': 'V3.3 现行原策略',
  'V3.4_IC_Evidence': 'V3.4 纯IC反转对照',
  'Bench_EW_116': '基准 · 116股等权',
  'Bench_KC50': '基准 · 科创50',
  'Bench_CSI300': '基准 · 沪深300',
};

function value(v: number | null | undefined, digits = 1) { return v == null ? NA : fmtNum(v, digits); }
function Metric({ label, value: v }: { label: string; value: string }) { return <span>{label} <b className="num text-ink">{v}</b></span>; }

export function QuantDynamicTab({ theme = 'light', quantLab, signalAudit, simpleAudit, liveSignalCount, dynamicUniverse, physicalAiAudit, semiEquipAudit }: Props) {
  const [engine, setEngine] = useState<Engine>('all');
  const challengers = useMemo(() => dynamicUniverse?.challengers.filter((x) => engine === 'all' || x.engine === engine) ?? [], [dynamicUniverse, engine]);
  return <div className="space-y-4">
    {simpleAudit && <EvidenceChartsPanel audit={simpleAudit} signalAudit={signalAudit} theme={theme} liveSignalCount={liveSignalCount} />}
    {signalAudit && <SignalAuditCard audit={signalAudit} />}
    <section className="space-y-3">
      <div className="flex items-end justify-between"><div><h3 className="text-[13px] font-semibold">动态个股池 · 强弱轮换</h3><p className="text-[10px] text-ink-3">基座池健康度、挑战者与按当时数据记录的升降级历史。</p></div><span className="chip">动态跟踪</span></div>
      {!dynamicUniverse ? <div className="card p-5 text-center text-[11px] text-ink-3">动态个股池数据暂不可用，已保留主工作台。</div> : <>
        <div className="grid gap-2 sm:grid-cols-4">{[['核心基座池', dynamicUniverse._meta.base_pool_count], ['新晋黑马', dynamicUniverse._meta.challenger_count], ['降级观察', dynamicUniverse._meta.demotion_count], ['更新日期', dynamicUniverse._meta.asof_date]].map(([k, v]) => <div className="card p-3" key={String(k)}><div className="text-[10px] text-ink-3">{k}</div><div className="mt-1 text-[17px] font-semibold num">{v}</div></div>)}</div>
        <div className="card p-3"><div className="mb-2 text-[11px] font-semibold">7 大行业扫描覆盖</div><div className="flex flex-wrap gap-1.5">{dynamicUniverse.board_stats.map((x) => <span className="chip" key={x.bk}>{x.board_name} · 抓{x.fetched}/达标{x.eligible}</span>)}</div></div>
        <div className="flex flex-wrap gap-1">{engines.map(([key, label]) => <button key={key} type="button" className={`chip ${engine === key ? 'chip-active' : ''}`} onClick={() => setEngine(key)}>{label}</button>)}</div>
        <div><div className="mb-2 text-[12px] font-semibold"><TrendingUp size={15} strokeWidth={1.75} aria-hidden className="mr-1 inline-block align-text-bottom" />新晋黑马挑战者池（{challengers.length}）</div><div className="overflow-x-auto rounded border border-line"><table className="w-full min-w-[1120px] text-left text-[10px]"><thead className="bg-surface-2 text-ink-3"><tr>{['标的 / 代码', '行业 / C2C映射', '双引擎', '现价 / 今日', '市值 / 20日均额', '状态 / MA20乖离Z', '回踩分', '入选理由'].map((x) => <th className="px-2 py-2" key={x}>{x}</th>)}</tr></thead><tbody>{challengers.map((x) => <tr className="border-t border-line" key={x.code}><td className="px-2 py-2"><b>{x.name}</b><div className="code-font text-ink-3">{x.code}</div></td><td className="px-2 py-2">{x.board_name}<div className="text-ink-3">{x.c2c_sector_hint}</div></td><td className="px-2 py-2 text-accent">{engineLabel(x.engine)}</td><td className={`px-2 py-2 num ${numClass(x.chg_pct)}`}>{value(x.last, 2)}<br />{fmtPct(x.chg_pct, 2)}</td><td className="px-2 py-2 num">{value(x.cap_yi, 1)}亿<br />{value(x.avg_amount_20d_yi, 2)}亿</td><td className="px-2 py-2">{x.regime ?? NA}<br /><span className="num">Z {value(x.bias_ma20_z, 2)}</span></td><td className="px-2 py-2 num text-accent">{value(x.tp_score, 1)}</td><td className="max-w-[300px] px-2 py-2 text-ink-2">{signalText(x.reason)}</td></tr>)}</tbody></table>{!challengers.length && <div className="p-4 text-center text-ink-3">当前引擎暂无挑战者。</div>}</div></div>
        <div><div className="mb-2 text-[12px] font-semibold"><Snowflake size={15} strokeWidth={1.75} aria-hidden className="mr-1 inline-block align-text-bottom" />降级休眠观察池</div>{dynamicUniverse.demotions.length ? <div className="grid gap-2 sm:grid-cols-2">{dynamicUniverse.demotions.map((x) => <div className="card p-2.5 text-[10px]" key={x.code}><div className="flex justify-between"><b>{x.name} <span className="code-font text-ink-3">{x.code}</span></b><span>{x.regime ?? NA}</span></div><div className="mt-1 text-ink-2">{x.board} · 20日均额 {value(x.avg_amount_20d_yi, 2)}亿 · 回撤 {fmtPct(x.dd_hi52_pct, 1)}</div><div className="mt-1 text-down">{signalText(x.reason)}</div></div>)}</div> : <div className="card p-4 text-center text-[11px] text-ink-3">当前基座池全部健康，暂无触发降级</div>}</div>
        <details className="card p-3"><summary className="cursor-pointer text-[11px] font-semibold"><History size={15} strokeWidth={1.75} aria-hidden className="mr-1 inline-block align-text-bottom" />升降级历史账本（最近 20 条）</summary><div className="mt-2 overflow-x-auto"><table className="w-full min-w-[760px] text-left text-[10px]"><thead className="text-ink-3"><tr><th>日期</th><th>事件</th><th>标的</th><th>板块</th><th>原因</th></tr></thead><tbody>{dynamicUniverse.recent_changelog.slice(0, 20).map((x, i) => <tr className="border-t border-line" key={`${x.date}-${x.code}-${i}`}><td className="py-1.5 num">{x.date}</td><td>{x.event === 'promoted_challenger' ? '晋级挑战' : '降级观察'}</td><td>{x.name} {x.code}</td><td>{x.board}</td><td className="text-ink-2">{signalText(x.reason)}</td></tr>)}</tbody></table></div></details>
      </>}
    </section>
    <section className="space-y-3">
      <h3 className="text-[13px] font-semibold">3 年 85,011 标的日量化回测实验室</h3>
      {!quantLab ? <div className="card p-5 text-center text-[11px] text-ink-3">量化实验室报告暂不可用，已保留主工作台。</div> : <QuantLabView report={quantLab} />}
    </section>
    {physicalAiAudit && <PhysicalAiPanel audit={physicalAiAudit} />}
    {semiEquipAudit && <SemiEquipPanel audit={semiEquipAudit} />}
  </div>;
}

function QuantLabView({ report }: { report: QuantLabReport }) {
  const [split, setSplit] = useState<'full' | 'oos' | 'post_freeze' | 'pre_freeze' | 'valid' | 'train'>('full');
  const stress = report.dual_engine_audit.overseas_drawdown_stress_test;
  const states = Object.entries(report.regime_audit.confirmed_2d.states) as Array<[Regime, QuantLabReport['regime_audit']['confirmed_2d']['states'][Regime]]>;
  const ctrl = report.survivorship_control;
  const ctrlPeriods: Array<['full' | 'oos' | 'pre_freeze' | 'post_freeze', string]> = [
    ['post_freeze', `冻结日后纯净期 (≥${ctrl?.freeze_date ?? '2026-09-04'})`],
    ['oos', '冻结样本外 OOS (184d)'],
    ['pre_freeze', `冻结日前含偏差 (<${ctrl?.freeze_date ?? '2026-09-04'})`],
    ['full', '全周期 (3年)'],
  ];
  return <div className="space-y-3"><div className="rounded border border-accent/40 bg-accent/5 px-3 py-2 text-[10px] text-ink-2">实证覆盖 <b className="num">{report._meta.stocks_covered}</b> 只标的 × <b className="num">{report._meta.trading_days}</b> 交易日（<b className="num">{report._meta.stock_days}</b> 标的日） · {signalText(report._meta.execution_assumptions)}<div className="mt-1 text-amber">偏差披露：{signalText(report._meta.bias_disclosure)}</div></div>
    <div className="card p-3"><div className="mb-2 flex flex-wrap items-center justify-between gap-2"><b className="text-[11px]">策略净值排行</b><div className="flex flex-wrap gap-1">{([['full', '全周期 (2023-12~2026-12)'], ['post_freeze', '冻结日后纯净 (≥09-04)'], ['pre_freeze', '冻结日前参考 (<09-04)'], ['oos', '冻结样本外 OOS'], ['valid', '验证集 Valid'], ['train', '训练集 Train']] as const).map(([k, label]) => <button type="button" className={`chip ${split === k ? 'chip-active' : ''}`} key={k} onClick={() => setSplit(k)}>{label}</button>)}</div></div><div className="overflow-x-auto"><table className="w-full min-w-[980px] text-left text-[10px]"><thead className="bg-surface-2 text-ink-3"><tr>{['策略 / 基准', '累计净收益', '年化 CAGR', '夏普比率', '最大回撤', '卡玛比率', '超116池 IR', '年化换手'].map((x) => <th className="px-2 py-2" key={x}>{x}</th>)}</tr></thead><tbody>{strategyOrder.map((name) => { const s = report.backtest_strategies[name]; const m = s?.[split]; if (!m) return null; return <tr className="border-t border-line" key={name}><td className="px-2 py-2 font-semibold">{strategyLabels[name] ?? name}{name === 'V3.4_TrendPullback_20d' && <span className="ml-1 chip border-accent text-accent">推荐</span>}</td><td className={`px-2 py-2 num ${numClass(m.total_ret_pct)}`}>{fmtPct(m.total_ret_pct, 1)}</td><td className="px-2 py-2 num">{fmtPct(m.cagr_pct, 1)}</td><td className="px-2 py-2 num">{value(m.sharpe, 2)}</td><td className="px-2 py-2 num text-down">{fmtPct(m.max_dd_pct, 1)}</td><td className="px-2 py-2 num">{value(m.calmar, 2)}</td><td className="px-2 py-2 num">{value(m.ir_vs_pool, 2)}</td><td className="px-2 py-2 num">{s.execution ? `${value(s.execution.turnover_ann, 1)}×` : NA}</td></tr>; })}</tbody></table></div></div>
    {ctrl && <div className="card p-3 space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><b className="text-[11px]"><Microscope size={15} strokeWidth={1.75} aria-hidden className="mr-1 inline-block align-text-bottom" />Q-06 零幸存者偏差 · 同行业未入选股对照实验（{ctrl.control_stocks_covered} 只 · {ctrl.control_stock_days} 标的日）</b><span className="chip">冻结日 {ctrl.freeze_date}</span></div><div className="rounded border border-amber/40 bg-amber/5 px-2.5 py-2 text-[10px] text-ink-2">{ctrl.verdict}</div><div className="overflow-x-auto"><table className="w-full min-w-[780px] text-left text-[10px]"><thead className="bg-surface-2 text-ink-3"><tr><th className="px-2 py-1.5">检验窗口</th><th className="px-2 py-1.5">未入选同行等权</th><th className="px-2 py-1.5">同行最大回撤</th><th className="px-2 py-1.5">V3.4 主升回踩 (零调参)</th><th className="px-2 py-1.5">V3.4 最大回撤</th><th className="px-2 py-1.5">相对同行等权超额</th></tr></thead><tbody>{ctrlPeriods.map(([pk, plab]) => { const ew = ctrl.Control_EW[pk]; const tp = ctrl['V3.4_TrendPullback_On_Control'][pk]; if (!ew || !tp) return null; const diff = tp.total_ret_pct - ew.total_ret_pct; return <tr className="border-t border-line" key={pk}><td className="px-2 py-1.5 font-medium">{plab}</td><td className={`px-2 py-1.5 num ${numClass(ew.total_ret_pct)}`}>{fmtPct(ew.total_ret_pct, 1)}</td><td className="px-2 py-1.5 num text-down">{fmtPct(ew.max_dd_pct, 1)}</td><td className={`px-2 py-1.5 num font-semibold ${numClass(tp.total_ret_pct)}`}>{fmtPct(tp.total_ret_pct, 1)}</td><td className="px-2 py-1.5 num text-down">{fmtPct(tp.max_dd_pct, 1)}</td><td className={`px-2 py-1.5 num font-semibold ${numClass(diff)}`}>{fmtPct(diff, 1)}</td></tr>; })}</tbody></table></div></div>}
    <div className="grid gap-3 md:grid-cols-2"><div className="card p-3"><b className="text-[11px]">S0–S4 状态机 20 日归因（2日防抖确认）</b><div className="mt-2 text-[10px] text-ink-2">切换频率 <b className="num">{report.regime_audit.raw_0d.transitions_per_stock_year}</b> → <b className="num">{report.regime_audit.confirmed_2d.transitions_per_stock_year}</b> 次/股·年</div><div className="mt-2 space-y-1">{states.map(([state, x]) => <div className="grid grid-cols-5 gap-1 text-[10px]" key={state}><b>{state}</b><span className="num">{x.share_pct}%</span><span className={numClass(x.avg_fwd_20d_pct)}>均收 {fmtPct(x.avg_fwd_20d_pct, 1)}</span><span className={numClass(x.excess_vs_pool_20d_pct)}>超额 {fmtPct(x.excess_vs_pool_20d_pct, 1)}</span><span className="num">胜率 {x.win_rate_20d_pct}%</span></div>)}</div></div><div className="card p-3"><b className="text-[11px]">中美双引擎压力测试</b><div className="mt-2 grid grid-cols-3 gap-2 text-[10px]"><Metric label="出海链均值" value={fmtPct(stress.avg_overseas_20d_pct, 1)} /><Metric label="国产链抗跌胜率" value={`${stress.domestic_outperform_rate_pct}%`} /><Metric label="资源盾抗跌胜率" value={`${stress.resource_outperform_rate_pct}%`} /></div><div className="mt-2 overflow-x-auto"><table className="w-full text-left text-[10px]"><thead className="text-ink-3"><tr><th>窗口</th><th>出海链</th><th>国产链</th><th>资源盾</th></tr></thead><tbody>{stress.episodes_sample.map((x) => <tr className="border-t border-line" key={x.end_date}><td className="py-1 num">{x.end_date}</td><td className="num text-down">{fmtPct(x.overseas_20d, 1)}</td><td className="num">{fmtPct(x.domestic_20d, 1)}</td><td className="num">{fmtPct(x.resource_20d, 1)}</td></tr>)}</tbody></table></div><div className="mt-1 text-[10px] text-ink-3">共 {stress.n_episodes} 次出海链 20 日大跌（≤ -10%）样本。</div></div></div>
  </div>;
}

const periods: Record<AuditPeriod, string> = {
  out_of_train: '训练外', oos: 'OOS', post_freeze: '冻结后', full: '全周期',
};
const auditPools = [['c2c', 'C2C'], ['peer', '同行对照']] as const;
const rankPct = (v: number | null) => fmtPct(v == null ? null : v * 100, 1, false);

function SignalAuditCard({ audit }: { audit: SignalEfficacyAudit }) {
  const [period, setPeriod] = useState<AuditPeriod>('out_of_train');
  const { passed, verdict_text } = audit.u5_verdict;
  const range = audit.splits[period];
  return <section className="card space-y-3 p-3 text-[11px]">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="text-[13px] font-semibold"><Dices size={15} strokeWidth={1.75} aria-hidden className="mr-1 inline-block align-text-bottom" />U5 随机对照实验 &amp; U6 影子实验审计</h3>
      <span className={`rounded px-2 py-1 font-semibold ${passed ? 'bg-emerald-500/15 text-emerald-600' : 'bg-amber-500/15 text-amber-600'}`}>
        U5 {passed ? '通过' : '未通过'}
      </span>
      <span className="text-ink-2">{signalText(verdict_text)}</span>
    </div>
    <div className="grid gap-3 lg:grid-cols-2">
      {auditPools.map(([key, label]) => <div key={key} className="overflow-x-auto rounded border border-line">
        <div className="bg-surface-2 px-2 py-1.5 font-semibold">{label} {audit[key].stocks} 池 · 各 {audit.sims.toLocaleString('zh-CN')} 次随机对照</div>
        <table className="num w-full min-w-[310px] text-right">
          <thead className="text-ink-3"><tr>{['区间', '笔数', '等仓位超额', '选股分位', '择时分位'].map(h => <th key={h} className="p-1.5">{h}</th>)}</tr></thead>
          <tbody>{(Object.keys(periods) as AuditPeriod[]).map(k => {
            const segment = audit[key][k];
            return <tr key={k} className={`border-t border-line ${k === 'out_of_train' ? 'font-semibold' : ''}`}>
              <td className="p-1.5">{periods[k]}</td><td>{segment.n_trades}</td>
              <td className={numClass(segment.alpha_vs_same_exposure_pct)}>{fmtPct(segment.alpha_vs_same_exposure_pct)}</td>
              <td>{rankPct(segment.random_stock_mc.percentile)}</td>
              <td className="pr-1.5">{rankPct(segment.random_timing_mc.timing_percentile)}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>)}
    </div>
    <p className="text-ink-3">训练外含验证期和 OOS。分位表示真实逐笔均值胜过随机模拟的比例。冻结后自 {audit.splits.post_freeze?.[0] ?? NA} 起，仅计段内完整交易。静态池回放缺少历史市值和盈亏过滤，沪深 300 代替上证综指。</p>
    <div className="flex flex-wrap items-center gap-2">
      <b>U6 · 仅影子观察</b>
      {(Object.keys(periods) as AuditPeriod[]).map(k => <button type="button" key={k} aria-pressed={k === period}
        className={`chip ${k === period ? 'chip-active' : ''}`} onClick={() => setPeriod(k)}>{periods[k]}</button>)}
      {range && <span className="text-ink-3">{range[0]} 至 {range[1]} · {range[2]} 日</span>}
    </div>
    <div className="overflow-x-auto">
      <table className="num w-full min-w-[470px] text-right">
        <thead className="text-ink-3"><tr>{['池 / 版本', '净收益', '最大回撤', 'Sharpe', '逐笔胜率', '笔数'].map(h => <th key={h} className="py-1 first:text-left">{h}</th>)}</tr></thead>
        <tbody>{auditPools.flatMap(([key, label]) => (['frozen', 's1'] as const).map(version => {
          const m = audit.shadow_experiments[key][period][version];
          return <tr key={key + version} className="border-t border-line">
            <td className="py-1 text-left">{label} · {version === 'frozen' ? '冻结版' : 'S1 1.5×ATR'}</td>
            <td className={numClass(m.total_ret_pct)}>{fmtPct(m.total_ret_pct)}</td>
            <td>{fmtPct(m.max_dd_pct)}</td><td>{value(m.sharpe, 2)}</td>
            <td>{fmtPct(m.win_rate_pct, 1, false)}</td><td>{m.trades}</td>
          </tr>;
        }))}</tbody>
      </table>
    </div>
    <p className="text-ink-2">S1 按 1% 单笔风险预算降仓。<b>新想法仅进影子版，满 30 笔独立实盘样本前不调参。</b>同日同赛道只计 1 笔，回测不计入。</p>
  </section>;
}
