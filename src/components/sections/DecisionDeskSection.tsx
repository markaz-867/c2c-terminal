import { Activity, Crosshair, FlaskConical, History, ShieldCheck, Zap } from 'lucide-react';
import { lazy, Suspense, useMemo, useState } from 'react';
import type { AlertRulesConfig, AlertsLatestData, BacktestSummary, CatalystProposalsData, DrawerPayload, DynamicUniverseData, PhysicalAiAuditData, SemiEquipAuditData, IntelLatestData, LiveEquityRow, QuantLabReport, SimpleBenchmarkAuditData, SignalEfficacyAudit, Regime, SectorRegime, SnapshotData, StockTags } from '../../types/c2c';
import type { ThemeName } from '../../hooks/useTheme';
import { CorrelationHeatmap } from '../charts/CorrelationHeatmap';
import { classifyRegime, REGIME_META, runScreener } from '../../utils/screener';
import { fmtNum, fmtPct, NA, numClass, signalText } from '../../utils/format';
import { formatSpreadPct, isSemiEquipCrowded } from '../../utils/semiEquip';
import type { AccountProfile } from '../../utils/personalAccount';
import { ActionDeskWorkspace } from './ActionDeskWorkspace';
import { MiniSparkline } from '../common/MicroCharts';

const QuantDynamicTab = lazy(() => import('./QuantDynamicTab').then(m => ({ default: m.QuantDynamicTab })));

export type DecisionTab = 1 | 2 | 3 | 4 | 5 | 6;

interface Props {
  accountProfile: AccountProfile;
  tab: DecisionTab;
  allowedTabs?: readonly DecisionTab[];
  setTab: (tab: DecisionTab) => void;
  snapshot: SnapshotData;
  stockTags: StockTags;
  backtestSummary: BacktestSummary | null;
  alertsLatest: AlertsLatestData | null;
  alertRules: AlertRulesConfig | null;
  quantLab: QuantLabReport | null;
  signalAudit: SignalEfficacyAudit | null;
  simpleAudit?: SimpleBenchmarkAuditData | null;
  liveSignalCount?: number;
  dynamicUniverse: DynamicUniverseData | null;
  physicalAiAudit: PhysicalAiAuditData | null;
  semiEquipAudit?: SemiEquipAuditData | null;
  intelLatest: IntelLatestData | null;
  catalystProposals: CatalystProposalsData | null;
  theme: ThemeName;
  onOpen: (payload: DrawerPayload) => void;
  onNavigate: (where: 'l2' | 'l3', target: string) => void;
}

const allRegimes: Regime[] = ['S0', 'S1', 'S2', 'S3', 'S4'];

function uniqueRows(snapshot: SnapshotData): LiveEquityRow[] {
  return Array.from(new Map([
    ...snapshot.stocks, ...snapshot.l3.stocks, ...snapshot.metal.stocks,
  ].map((row) => [row.code, row])).values());
}

function withRegime(rows: LiveEquityRow[], snapshot: SnapshotData): LiveEquityRow[] {
  const known = snapshot._derived?.regime ?? {};
  return rows.map((row) => ({ ...row, regime: row.regime ?? known[row.code] ?? classifyRegime(row) }));
}

function displayRegime(row: LiveEquityRow): Regime {
  return row.regime ?? classifyRegime(row);
}

function RegimeBadge({ regime }: { regime: Regime }) {
  const meta = REGIME_META[regime];
  return <span className="rounded px-1.5 py-0.5 text-[10px] font-bold text-white" style={{ backgroundColor: meta.color }}>{regime} {meta.name}</span>;
}

function MetricBar({ label, value }: { label: string; value: number | null | undefined }) {
  return <div className="min-w-0"><div className="mb-0.5 flex justify-between text-[10px] text-ink-3"><span>{label}</span><span className="num">{value == null ? NA : `${value.toFixed(0)}`}</span></div><div className="h-1.5 rounded bg-surface-2"><div className="h-1.5 rounded bg-accent" style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%` }} /></div></div>;
}

function buildRegimes(rows: LiveEquityRow[], snapshot: SnapshotData): SectorRegime[] {
  if (snapshot._derived?.sector_regimes?.length) return snapshot._derived.sector_regimes;
  const groups = new Map<string, { layer: 'L2' | 'L3'; members: LiveEquityRow[] }>();
  rows.forEach((row) => {
    if (row.sector) groups.set(`L2:${row.sector}`, { layer: 'L2', members: [...(groups.get(`L2:${row.sector}`)?.members ?? []), row] });
    if (row.app) groups.set(`L3:${row.app}`, { layer: 'L3', members: [...(groups.get(`L3:${row.app}`)?.members ?? []), row] });
    if (!row.sector && !row.app) groups.set('L2:未归属', { layer: 'L2', members: [...(groups.get('L2:未归属')?.members ?? []), row] });
  });
  return Array.from(groups, ([key, group]) => {
    const name = key.slice(3);
    const members = group.members;
    const counts = allRegimes.map((r) => [r, members.filter((row) => displayRegime(row) === r).length] as const);
    const regime = counts.sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'S0';
    const raw_regime = members.map((row) => row.raw_regime).find((candidate) => candidate && candidate !== regime) ?? regime;
    const breadth = members.filter((row) => row.above_ma20 === true).length;
    const chgs = members.map((row) => row.chg_pct).filter((v): v is number => v != null);
    const drawdowns = members.map((row) => row.dd_hi52_pct).filter((v): v is number => v != null);
    return { name, layer: group.layer, regime, raw_regime, breadth_ma20_pct: members.length ? breadth / members.length * 100 : null, avg_chg_pct: chgs.length ? chgs.reduce((a, b) => a + b, 0) / chgs.length : null, avg_drawdown_pct: drawdowns.length ? drawdowns.reduce((a, b) => a + b, 0) / drawdowns.length : null, action: REGIME_META[regime].action, invalidation: REGIME_META[regime].invalidation, sample_size: members.length };
  });
}

const decisionIcons = { 1: Activity, 2: Crosshair, 3: ShieldCheck, 4: History, 5: Zap, 6: FlaskConical };

function TabIcon({ tab }: { tab: DecisionTab }) {
  const Icon = decisionIcons[tab];
  return <Icon size={15} strokeWidth={1.75} aria-hidden className="inline-block" />;
}

const decisionLabels: Record<DecisionTab, string> = {
  1: '赛道择时状态机与地缘剪刀差',
  2: '多因子候选池',
  3: '风险与相关性矩阵',
  4: '信号复盘留痕',
  5: '潜力推送与跟踪',
  6: '量化实验室 & 动态池',
};

export function DecisionDeskSection({ tab: selected, allowedTabs = [1, 2, 3, 4, 5, 6], setTab, accountProfile, snapshot, stockTags, backtestSummary, alertsLatest, alertRules, quantLab, signalAudit, simpleAudit, liveSignalCount, dynamicUniverse, physicalAiAudit, semiEquipAudit, intelLatest, catalystProposals, theme, onOpen, onNavigate }: Props) {
  const [track, setTrack] = useState<'core' | 'core_adjacent' | 'all'>('core');
  const [includeS0, setIncludeS0] = useState(false);
  const [excludeLosses, setExcludeLosses] = useState(true);
  const [topN, setTopN] = useState<5 | 10 | 15>(10);
  const [minAmount, setMinAmount] = useState(1);
  const [minCap, setMinCap] = useState(80);
  const [showExcluded, setShowExcluded] = useState(false);
  const rows = useMemo(() => withRegime(uniqueRows(snapshot), snapshot), [snapshot]);
  const result = useMemo(() => runScreener(rows, stockTags, { trackTier: track, includeS0, excludeLosses, topN, minAmountYi: minAmount, minCapYi: minCap }), [rows, stockTags, track, includeS0, excludeLosses, topN, minAmount, minCap]);
  const regimes = useMemo(() => buildRegimes(rows, snapshot), [rows, snapshot]);
  const distribution = useMemo(() => allRegimes.map((regime) => [regime, rows.filter((row) => displayRegime(row) === regime).length] as const), [rows]);
  const dataFallback = !snapshot._derived?.sector_regimes;

  if (!allowedTabs.length) return null;
  const tab = allowedTabs.includes(selected) ? selected : allowedTabs[0];
  return <section id="sec-decision" className="section-anchor mb-8">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-[17px] font-bold"><TabIcon tab={tab} /> {decisionLabels[tab]}</h2>
      <div className="num text-[11px] text-ink-2">{snapshot._meta.asof_date} · {rows.length} 只唯一标的</div>
    </div>
    {allowedTabs.length > 1 && (
      <div className="mb-3 flex flex-wrap gap-1 rounded-xl border border-line bg-surface-2 p-1">
        {allowedTabs.map(key => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            className={`flex flex-1 basis-32 items-center justify-center gap-1 rounded-lg px-2 py-2 text-[11px] transition ${tab === key ? 'bg-surface font-semibold text-accent shadow-card' : 'text-ink-2 hover:text-ink'}`}
            onClick={() => setTab(key)}
          >
            <TabIcon tab={key} />{decisionLabels[key]}
            {key === 5 && !!alertsLatest?.new_alerts.length && <span className="num text-up">{alertsLatest.new_alerts.length}</span>}
            {key === 6 && !!dynamicUniverse?.challengers.length && <span className="num text-accent">{dynamicUniverse.challengers.length}</span>}
          </button>
        ))}
      </div>
    )}
    {(tab === 2 || tab === 3) && (
      <div className="card mb-3 space-y-2 p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-ink-3">主线</span>
            {[['core', '纯算力主线'], ['core_adjacent', '主线+上游延展'], ['all', '全部标的']].map(([key, label]) => <button key={key} type="button" className={`chip ${track === key ? 'chip-active' : ''}`} onClick={() => setTrack(key as 'core' | 'core_adjacent' | 'all')}>{label}</button>)}
            <span className="ml-2 text-ink-3">破位</span>
            <button type="button" className={`chip ${includeS0 ? 'chip-active' : ''}`} onClick={() => setIncludeS0((v) => !v)}>{includeS0 ? '含 S0 左侧' : '排除 S0 破位'}</button>
            <span className="ml-2 text-ink-3">亏损</span>
            <button type="button" className={`chip ${!excludeLosses ? 'chip-active' : ''}`} onClick={() => setExcludeLosses((v) => !v)}>{excludeLosses ? '排除负 PE' : '含亏损'}</button>
          </div>
          <span className="num text-[10px] text-ink-3">命中 <b className="text-accent">{result.candidates.length}</b> 只 · 硬剔除 {result.excluded.length} 只</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className="text-ink-3">候选</span>
          {([5, 10, 15] as const).map((n) => <button key={n} type="button" className={`chip ${topN === n ? 'chip-active' : ''}`} onClick={() => setTopN(n)}>{n}</button>)}
          <label className="ml-2 flex items-center gap-1 text-ink-3">20日均额 <select className="rounded border border-line bg-surface px-1 py-1 text-ink" value={minAmount} onChange={(e) => setMinAmount(Number(e.target.value))}><option value={0}>不限</option><option value={1}>1.0亿</option><option value={3}>3.0亿</option></select></label>
          <label className="flex items-center gap-1 text-ink-3">市值 <select className="rounded border border-line bg-surface px-1 py-1 text-ink" value={minCap} onChange={(e) => setMinCap(Number(e.target.value))}><option value={0}>不限</option><option value={80}>80亿</option><option value={300}>300亿</option></select></label>
        </div>
      </div>
    )}
    {tab === 1 && <StateTab semiEquipAudit={semiEquipAudit} rows={rows} regimes={regimes} distribution={distribution} fallback={dataFallback} onNavigate={onNavigate} />}
    {tab === 2 && <CandidateTab result={result} onOpen={onOpen} showExcluded={showExcluded} setShowExcluded={setShowExcluded} />}
    {tab === 3 && <RiskTab result={result} theme={theme} />}
    {tab === 4 && <BacktestTab summary={backtestSummary} />}
    {tab === 5 && <>
      <ActionDeskWorkspace accountProfile={accountProfile} alerts={alertsLatest} rules={alertRules} snapshot={snapshot} onOpen={onOpen} intelLatest={intelLatest} catalystProposals={catalystProposals} />
    </>}
    {tab === 6 && <Suspense fallback={<p>正在加载量化实验室…</p>}><QuantDynamicTab theme={theme} simpleAudit={simpleAudit} liveSignalCount={liveSignalCount} quantLab={quantLab} signalAudit={signalAudit} dynamicUniverse={dynamicUniverse} physicalAiAudit={physicalAiAudit} semiEquipAudit={semiEquipAudit} /></Suspense>}
    <p className="mt-3 border-t border-line pt-3 text-center text-[10px] leading-relaxed text-ink-3">系统输出为量化研究筛选与状态观察，不构成投资建议，仓位与止损由用户自行决策。</p>
  </section>;
}

function StateTab({ semiEquipAudit, rows, regimes, distribution, fallback, onNavigate }: { semiEquipAudit?: Props['semiEquipAudit']; rows: LiveEquityRow[]; regimes: SectorRegime[]; distribution: ReadonlyArray<readonly [Regime, number]>; fallback: boolean; onNavigate: Props['onNavigate'] }) {
  const groups = new Map<string, LiveEquityRow[]>(); rows.forEach((row) => { const key = row.sector ?? row.app ?? '未归属'; groups.set(key, [...(groups.get(key) ?? []), row]); });
  return <div className="space-y-3">
    {semiEquipAudit?.engine_scissors && <EngineStrip data={semiEquipAudit.engine_scissors} />}
    {fallback && <div className="rounded border border-dashed border-amber/60 bg-amber/5 px-3 py-2 text-[10px] text-ink-2">旧快照未提供赛道状态，已按当期行情计算。</div>}<div className="card p-3"><div className="mb-2 flex flex-wrap gap-1.5">{distribution.map(([r, count]) => <span key={r} className="chip" style={{ borderColor: REGIME_META[r].color }}>{r} {count}只</span>)}</div><div className="flex h-2 overflow-hidden rounded bg-surface-2">{distribution.map(([r, count]) => <div key={r} style={{ width: `${rows.length ? count / rows.length * 100 : 0}%`, backgroundColor: REGIME_META[r].color }} title={`${r}: ${count}`} />)}</div></div><div className="grid gap-2 sm:grid-cols-2">{regimes.slice(0, 15).map((item) => <button key={`${item.layer}-${item.name}`} type="button" className="card p-3 text-left transition hover:border-accent" onClick={() => onNavigate(item.layer === 'L3' ? 'l3' : 'l2', item.name)}><div className="mb-2 flex items-center justify-between gap-2"><span className="truncate text-[12px] font-semibold">{item.layer} · {item.name}</span><span className="flex items-center gap-1">{item.crowd_pct != null && <span className={`rounded px-1.5 py-0.5 text-[9px] font-semibold num ${item.crowd_alert ? 'border border-up/60 bg-up/10 text-up' : 'bg-surface-2 text-ink-3'}`}>{item.crowd_alert ? `拥挤 ${item.crowd_pct}%` : `拥挤 ${item.crowd_pct}%`}</span>}<RegimeBadge regime={item.regime} />{item.raw_regime && item.raw_regime !== item.regime && <span className="rounded border border-amber/60 bg-amber/10 px-1 py-0.5 text-[9px] text-amber">待确认→{item.raw_regime}</span>}</span></div><MetricBar label="站上 MA20 广度" value={item.breadth_ma20_pct} /><div className="mt-2 grid grid-cols-2 gap-2 text-[10px] text-ink-3"><span>均涨跌 <b className="num text-ink-2">{fmtPct(item.avg_chg_pct, 1)}</b></span><span>均回撤 <b className="num text-ink-2">{fmtPct(item.avg_drawdown_pct, 1)}</b></span></div><div className="mt-2 text-[10px] text-ink-2">允许动作：{item.action}</div><div className="mt-1 text-[10px] text-down">失效红线：{item.invalidation ?? NA}</div></button>)}</div>{groups.size > regimes.length && <div className="text-[10px] text-ink-3">已按当前快照展示 {regimes.length} 个可识别分组。</div>}</div>;
}

function CandidateTab({ result, onOpen, showExcluded, setShowExcluded }: { result: ReturnType<typeof runScreener>; onOpen: Props['onOpen']; showExcluded: boolean; setShowExcluded: (v: boolean) => void }) {
  const labels = { momentum: '动', valuation: '估', price: '位', riskLiquidity: '风' } as const;
  const tierLabel = (tier: string) => tier === 'core' ? '主线' : tier === 'adjacent' ? '关联延展' : '外围';
  const primaryCandidates = result.candidates.filter(c => c.regime === 'S3' || c.regime === 'S4');
  const observeCandidates = result.candidates.filter(c => c.regime === 'S1' || c.regime === 'S2');
  const otherCandidates = result.candidates.filter(c => c.regime === 'S0' || c.regime == null);
  const renderTable = (candidates: typeof result.candidates) => (
    <div className="overflow-x-auto rounded border border-line"><table className="w-full min-w-[980px] text-left text-[10px]"><thead className="bg-surface-2 text-ink-3"><tr>{['# 标的', '赛道 / 标签', '综合分(参考) / 四维', '状态', '现价 / 今日', '20日走势', '距52周高', '20日均额 / 波动', '入场观察 / 失效红线'].map((h) => <th key={h} className={h === '20日走势' ? 'hidden px-2 sm:table-cell' : 'px-2 py-2 font-medium'}>{h}</th>)}</tr></thead>
      <tbody>{candidates.map((candidate, index) => { const row = candidate.row; return <tr key={row.code} className="cursor-pointer border-t border-line hover:bg-surface-2" onClick={() => onOpen({ kind: 'equity', row: { ...row, track_tier: candidate.tag.track_tier, is_cyclical: candidate.tag.is_cyclical } })}>
        <td className="px-2 py-2"><span className="num mr-1 text-accent">{index + 1}</span><b>{row.name}</b><div className="code-font text-ink-3">{row.code}</div></td>
        <td className="px-2 py-2"><div>{candidate.sector}</div><div className="mt-1 flex gap-1"><span className="chip">{tierLabel(candidate.tag.track_tier)}</span>{candidate.tag.is_cyclical && <span className="chip">周期</span>}</div></td>
        <td className="px-2 py-2"><span className="font-mono text-ink-3">{candidate.score.toFixed(1)}</span><div className="mt-1 grid grid-cols-4 gap-1 text-[9px] text-ink-3">{Object.entries(candidate.subscores).map(([key, v]) => <span key={key} className="rounded bg-surface-2 px-1 py-0.5 num">{labels[key as keyof typeof labels]}{v == null ? NA : v.toFixed(0)}</span>)}</div></td>
        <td className="px-2 py-2">{candidate.regime ? <><RegimeBadge regime={candidate.regime} />{row.raw_regime && row.raw_regime !== candidate.regime && <div className="mt-1 text-[9px] text-amber">当日原始 {row.raw_regime}（待2日确认）</div>}</> : NA}</td>
        <td className={`px-2 py-2 ${numClass(row.chg_pct)}`}>{fmtNum(row.last)}<br /><span>{fmtPct(row.chg_pct, 1)}</span></td>
        <td className="hidden px-2 sm:table-cell"><MiniSparkline series={row.ret20_series} /></td>
        <td className={`px-2 py-2 ${numClass(row.dd_hi52_pct)}`}>{fmtPct(row.dd_hi52_pct, 1)}</td>
        <td className="px-2 py-2 num">{row.avg_amount_20d_yi == null ? NA : `${fmtNum(row.avg_amount_20d_yi, 2)}亿`}<br />{row.vol20_ann_pct == null ? NA : `${fmtNum(row.vol20_ann_pct, 1)}%`}</td>
        <td className="max-w-[260px] px-2 py-2 text-ink-2">{candidate.entryCondition}<div className="mt-1 text-down">{candidate.invalidation}</div></td>
      </tr>; })}</tbody></table></div>
  );

  return <div className="space-y-3">{result.concentrationAlerts.map((alert) => <div key={alert} className="rounded border border-amber/60 bg-amber/5 px-3 py-2 text-[10px] text-ink-2">{alert}</div>)}
    {primaryCandidates.length ? renderTable(primaryCandidates) : (
      <div className="card p-5 text-center text-[11px] text-ink-3">当前筛选下暂无 S3/S4 主升段候选</div>
    )}
    <details className="card p-3">
      <summary className="cursor-pointer text-[11px] font-semibold">S1/S2 观察区（{observeCandidates.length} 只 · 非 V3.8-Frozen 主池买点，历史审计 S2 20 日超额为负）</summary>
      {observeCandidates.length ? renderTable(observeCandidates) : <p>暂无观察标的</p>}
    </details>
    {!!otherCandidates.length && <details className="card p-3">
      <summary className="cursor-pointer text-[11px]">S0 或状态缺失（{otherCandidates.length} 只 · 非主池）</summary>
      {renderTable(otherCandidates)}
    </details>}
    <div className="rounded border border-line"><button type="button" className="w-full px-3 py-2 text-left text-[11px] font-semibold" onClick={() => setShowExcluded(!showExcluded)}>被硬过滤剔除明细（{result.excluded.length}） <span className="float-right text-ink-3">{showExcluded ? '收起' : '展开'}</span></button>{showExcluded && <div className="max-h-64 overflow-y-auto border-t border-line px-3 py-2 text-[10px]">{result.excluded.map(({ row, reasons }) => <div key={row.code} className="border-b border-line py-1.5 last:border-0"><b>{row.name} {row.code}</b>：{reasons.join('；')}</div>)}</div>}</div></div>;
}

function RiskTab({ result, theme }: { result: ReturnType<typeof runScreener>; theme: ThemeName }) {
  const rows = result.candidates.map((candidate) => candidate.row);
  const avg = (values: Array<number | null | undefined>) => { const valid = values.filter((v): v is number => v != null); return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null; };
  const volatility = avg(rows.map((r) => r.vol20_ann_pct));
  return <div className="space-y-3"><CorrelationHeatmap rows={rows} theme={theme} /><div className="grid gap-2 sm:grid-cols-3">{[['流动性', fmtNum(avg(rows.map((r) => r.avg_amount_20d_yi)), 2), '候选池20日均成交额（亿）'], ['波动率', volatility == null ? NA : `${fmtNum(volatility, 1)}%`, '候选池20日年化波动率'], ['集中度', result.concentrationAlerts.length ? '需关注' : '均衡', '单赛道占比超过40%触发提醒']].map(([title, value, note]) => <div key={title} className="card p-3"><div className="text-[10px] text-ink-3">{title}</div><div className="mt-1 text-[17px] font-semibold num">{value}</div><div className="mt-1 text-[10px] text-ink-3">{note}</div></div>)}</div></div>;
}

function BacktestTab({ summary }: { summary: BacktestSummary | null }) {
  const [mode, setMode] = useState<'all' | 'full_4d' | 'price_only_3d'>('all');
  if (!summary) return <div className="card p-6 text-center text-[11px] text-ink-3">暂无信号复盘数据，待历史信号账本更新。</div>;
  const horizons = mode === 'all' ? summary.horizons : summary.horizons_by_mode?.[mode] ?? summary.horizons;
  return <div className="space-y-3"><div className="text-[11px] font-semibold">每日候选榜 Top10（历史信号账本）</div>{summary._meta.zero_lookahead ? <div className="rounded border border-accent/40 bg-accent/5 px-3 py-2 text-[10px] text-ink-2">零前视入账口径：历史 T+5/T+20 收益均按次日开盘价成交计算，且已严格按日期去重。</div> : null}{summary.excluded_dates?.length ? <div className="rounded border border-line bg-surface-2 px-3 py-2 text-[10px] text-ink-2">已剔除不具备 3.0 量价口径的归档基线日：{summary.excluded_dates.map((x) => x.date).join('、')}</div> : null}{summary.comparability_note ? <div className="rounded border border-amber/50 bg-amber/10 px-3 py-2 text-[10px] text-amber">{signalText(summary.comparability_note)}</div> : null}<div className="flex flex-wrap gap-1"><button type="button" className={`chip ${mode === 'all' ? 'border-accent text-accent' : ''}`} onClick={() => setMode('all')}>全部汇总</button><button type="button" className={`chip ${mode === 'full_4d' ? 'border-accent text-accent' : ''}`} onClick={() => setMode('full_4d')}>完整四维评分</button><button type="button" className={`chip ${mode === 'price_only_3d' ? 'border-accent text-accent' : ''}`} onClick={() => setMode('price_only_3d')}>仅量价三维（回填）</button></div><div className="grid gap-2 md:grid-cols-3">{(['T+5', 'T+20', 'T+60'] as const).map((h) => { const s = horizons[h]; return <div key={h} className="card p-3"><div className="flex items-center justify-between"><b className="text-[13px]">{h}</b><span className="text-[10px] text-ink-3">n={s.n}</span></div><div className="mt-2 grid grid-cols-2 gap-1 text-[10px] text-ink-2"><span>组合均收益 <b className={`num ${numClass(s.avg_ret_pct)}`}>{fmtPct(s.avg_ret_pct, 2)}</b></span><span>胜率 <b className="num">{fmtPct(s.win_rate_kc50_pct, 1, false)}</b></span><span>超科创50 <b className={`num ${numClass(s.excess_kc50_pct)}`}>{fmtPct(s.excess_kc50_pct, 2)}</b></span><span>超全池 <b className={`num ${numClass(s.excess_pool_pct)}`}>{fmtPct(s.excess_pool_pct, 2)}</b></span></div>{!s.sample_sufficient && <div className="mt-2 rounded bg-amber/10 px-2 py-1 text-[10px] text-amber">样本积累中（n&lt;10），暂不下统计结论</div>}</div>; })}</div><div className="card p-3"><div className="mb-2 text-[11px] font-semibold">赛道状态跃迁</div>{summary.regime_transitions.length ? <div className="flex flex-wrap gap-2">{summary.regime_transitions.map((t) => <span key={`${t.layer}-${t.name}`} className="chip border-accent">{t.name}：{t.from} → {t.to}</span>)}</div> : <div className="text-[10px] text-ink-3">最新一期暂无赛道状态跃迁</div>}</div><div className="overflow-x-auto rounded border border-line"><table className="w-full text-left text-[10px]"><thead className="bg-surface-2 text-ink-3"><tr><th className="px-2 py-2">日期</th><th className="px-2 py-2">当日 S2/S3 赛道数</th><th className="px-2 py-2">Top 3 候选</th><th className="px-2 py-2">打分口径</th></tr></thead><tbody>{[...summary.recent_records].sort((a, b) => b.date.localeCompare(a.date)).map((r) => <tr key={r.date} className="border-t border-line"><td className="px-2 py-2 num">{r.date}</td><td className="px-2 py-2 num">{r.sector_regimes.filter((x) => x.regime === 'S2' || x.regime === 'S3').length}</td><td className="px-2 py-2">{r.top_candidates.slice(0, 3).map((c) => `${c.name}(${c.code}) ${fmtNum(c.score, 1)}`).join(' · ') || NA}</td><td className="px-2 py-2">{r.score_mode === 'price_only_3d' ? '仅量价三维（回填）' : '完整四维评分'}</td></tr>)}</tbody></table></div><div className="text-[10px] text-ink-3">只读存档口径：信号日志与真实快照收盘价回算，样本不足时不作统计结论。</div></div>;
}

function EngineStrip({ data }: { data: SemiEquipAuditData['engine_scissors'] }) {
  return <section className="card space-y-1.5 p-3 text-[11px]">
    <header className="flex flex-wrap items-center gap-2">
      <h3 className="font-semibold">[O] 地缘双引擎剪刀差与 S.6088/MATCH 窗口</h3>
      <span className="chip text-amber">[O] 仅观察</span>
      <time className="text-ink-3">{data.asof_date}</time>
      <span className="text-ink-2">{data.summary_zh}</span>
    </header>
    <div className="grid grid-cols-2 gap-1.5 md:grid-cols-4">
      {data.engines.map(item => {
        const hot = isSemiEquipCrowded(item.crowd_pct);
        return <div key={item.key} title={item.asof_date} className="grid grid-cols-2 items-center gap-1 rounded bg-surface-2 p-2 num">
          <b>{item.label}{item.key === 'semi_equip' && '(EXP-09)'}</b>
          <span className="chip justify-self-end">{item.regime}</span>
          <span className={numClass(item.ret20_pct)}>20 日 {formatSpreadPct(item.ret20_pct)}</span>
          <span className={hot ? 'text-right font-semibold text-amber' : 'text-right text-ink-3'}>拥挤 {fmtPct(item.crowd_pct, 1, false)}</span>
        </div>;
      })}
    </div>
    <footer className="flex flex-wrap items-center gap-2 text-ink-3">
      {data.upcoming_milestones.map(m => <span key={m.id} className="chip" title={m.title}>
        {m.title.match(/RASA|MATCH/)?.[0] ?? m.title} {m.title.match(/约\d+天/)?.[0]}窗{m.days_remaining >= 0 ? '剩 ' + m.days_remaining + ' 天' : '已过'}
      </span>)}
      近似窗口，不自动触发催化池
    </footer>
  </section>;
}
