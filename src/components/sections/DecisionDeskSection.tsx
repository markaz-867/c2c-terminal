import { lazy, Suspense, useMemo, useState } from 'react';
import type { AlertCandidateItem, AlertHistoryItem, AlertRulesConfig, AlertsLatestData, BacktestSummary, CatalystProposalsData, DrawerPayload, DynamicUniverseData, PhysicalAiAuditData, SemiEquipAuditData, IndustryIntelItem, IntelLatestData, LiveEquityRow, QuantLabReport, SignalEfficacyAudit, Regime, SectorRegime, SnapshotData, StockTags, StockAnnouncementItem } from '../../types/c2c';
import type { ThemeName } from '../../hooks/useTheme';
import { CorrelationHeatmap } from '../charts/CorrelationHeatmap';
import { classifyRegime, REGIME_META, runScreener } from '../../utils/screener';
import { fmtNum, fmtPct, NA, numClass } from '../../utils/format';
import { alertGateTone, alertPoolLabel, engineLabel, resolveEntryPlan } from '../../utils/alerts';
import { formatSpreadPct, isSemiEquipCrowded } from '../../utils/semiEquip';
import { groupAnnouncementsByCode, pendingCatalystProposals } from '../../utils/intel';
import { boardLabels, sizeSignalForAccount, type AccountProfile } from '../../utils/personalAccount';
import { PersonalTradeLog } from './PersonalTradeLog';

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

const decisionLabels: Record<DecisionTab, string> = {
  1: '赛道择时状态机与地缘剪刀差',
  2: '多因子候选池',
  3: '风险与相关性矩阵',
  4: '信号复盘留痕',
  5: '潜力推送与跟踪',
  6: '量化实验室 & 动态池',
};

export function DecisionDeskSection({ tab: selected, allowedTabs = [1, 2, 3, 4, 5, 6], setTab, accountProfile, snapshot, stockTags, backtestSummary, alertsLatest, alertRules, quantLab, signalAudit, dynamicUniverse, physicalAiAudit, semiEquipAudit, intelLatest, catalystProposals, theme, onOpen, onNavigate }: Props) {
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
      <h2 className="text-[17px] font-bold">{decisionLabels[tab]}</h2>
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
            {decisionLabels[key]}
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
      <AlertsTab accountProfile={accountProfile} alerts={alertsLatest} rules={alertRules} snapshot={snapshot} onOpen={onOpen} intelLatest={intelLatest} catalystProposals={catalystProposals} />
      <PersonalTradeLog signalDate={alertsLatest?.asof_date} />
    </>}
    {tab === 6 && <Suspense fallback={<p>正在加载量化实验室…</p>}><QuantDynamicTab quantLab={quantLab} signalAudit={signalAudit} dynamicUniverse={dynamicUniverse} physicalAiAudit={physicalAiAudit} semiEquipAudit={semiEquipAudit} /></Suspense>}
    <p className="mt-3 border-t border-line pt-3 text-center text-[10px] leading-relaxed text-ink-3">系统输出为量化研究筛选与状态观察，不构成投资建议，仓位与止损由用户自行决策。</p>
  </section>;
}

function AlertPrice({ value }: { value: number | null | undefined }) { return <span className="num">{value == null ? NA : fmtNum(value, 2)}</span>; }

function announcementBadge(item: StockAnnouncementItem) {
  const tone = item.risk_level === 'risk' ? 'border-down text-down' : item.risk_level === 'positive' ? 'border-up text-up' : 'border-accent text-accent';
  return <a href={item.url} target="_blank" rel="noreferrer" className={`chip ${tone} whitespace-nowrap`} onClick={(e) => e.stopPropagation()} title={item.title}>{item.badge}</a>;
}

function AlertCandidateCard({ accountProfile, isIntraday, item, onOpen, snapshot, announcements }: { accountProfile: AccountProfile; isIntraday: boolean; item: AlertCandidateItem; onOpen: Props['onOpen']; snapshot: SnapshotData; announcements: Map<string, StockAnnouncementItem[]> }) {
  const row = [...snapshot.stocks, ...snapshot.l3.stocks, ...snapshot.metal.stocks].find((r) => r.code === item.code);
  const notice = announcements.get(item.code)?.[0];
  const plan = resolveEntryPlan(item, isIntraday);
  const size = sizeSignalForAccount(item, accountProfile);
  const allowed = size.status === 'buyable';
  return <div role="button" tabIndex={0} className={`card w-full cursor-pointer p-3 text-left transition hover:border-accent ${allowed ? '' : 'opacity-75 grayscale-[35%]'}`} onClick={() => row && onOpen({ kind: 'equity', row })} onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && row) { e.preventDefault(); onOpen({ kind: 'equity', row }); } }}>
    <div className="flex flex-wrap items-start justify-between gap-2"><div><b>{item.name}</b><span className="code-font ml-2 text-ink-3">{item.code}</span><div className="mt-1 flex flex-wrap gap-1 text-[10px] text-ink-3"><span>{item.sector} · {item.track_tier === 'core' ? '主线' : item.track_tier === 'adjacent' ? '关联延展' : '外围'}</span>{item.engine_bucket && <span className="chip border-accent text-accent">{engineLabel(item.engine_bucket)}</span>}{notice && announcementBadge(notice)}</div></div><span className={`chip ${item.primary_pool === 'bottoming' ? 'border-amber text-amber' : item.primary_pool === 'catalyst' ? 'border-purple text-purple' : 'border-up text-up'}`}>{alertPoolLabel(item.primary_pool)}</span></div>
    <div className="mt-2 text-[11px]">
      {allowed ? <div className="rounded bg-emerald-500/10 px-2 py-1 font-semibold text-emerald-700 dark:text-emerald-400">
        可买 {size.shares} 股（约 ¥{fmtNum(size.amount)} · {size.stopDistPct > size.atr2Pct ? '止损距' : '2×ATR'} 最坏估算亏 ¥{fmtNum(size.estWorstLossYuan)}）
      </div> : <>
        <span className="rounded bg-red-500/10 px-2 py-1 text-red-600 dark:text-red-400">
          {size.status === 'no_permission' ? '未开通' + boardLabels[size.board] : `单笔预算不足 1 手（最小买单 ¥${fmtNum(size.minOrderYuan)}）`}
        </span>
        <p className="mt-1 text-ink-2">同赛道参考：{size.fallbackEtf}（注：ETF 需独立过 U5 验证，不可直接沿用个股结论）</p>
      </>}
      <p className="mt-1 text-[10px] text-ink-3">按止损距与 2×ATR 较大值估算，跳空可能超损。单笔测算未扣持仓，请另核仓位上限及可用资金。</p>
    </div>
    <div className="mt-3 grid grid-cols-2 gap-2 text-[10px] text-ink-2 sm:grid-cols-4"><span>{item.primary_pool === 'trend_pullback' ? 'V3.4 回踩分' : '综合分'} <b className="num text-accent">{fmtNum(item.primary_pool === 'trend_pullback' ? (item.tp_score ?? item.score) : item.score, 1)}</b></span><span>状态 <b>{item.regime}</b></span><span>现价 <AlertPrice value={item.last} /></span><span className={numClass(item.chg_pct)}>今日 {fmtPct(item.chg_pct, 2)}</span></div>
    <div className="mt-2 text-[10px] text-ink-2">{item.suggested_weight_pct != null && <>ATR 逆波 建议仓位 <b className="num text-accent">{item.suggested_weight_pct.toFixed(1)}%</b> · </>}{item.shrink_5_20 != null && <>缩量比 <b className="num">{item.shrink_5_20.toFixed(2)}×</b> · </>}触发证据：{item.trigger_reasons.join('；') || NA}</div>
    {plan && <div className="mt-2 rounded bg-surface-2 px-3 py-2 text-[11px] leading-5 text-ink-2">
      <b className="text-ink">⏰ 开仓时间与参考区间</b>
      <p>{plan.action_window}</p>
      <p className="num">参考区间 <b>¥{fmtNum(plan.price_low)}–¥{fmtNum(plan.price_high)}</b>（基准 ¥{fmtNum(plan.reference_price)}）</p>
      <p className="text-amber">{plan.discipline_note}</p>
    </div>}
    <div className="mt-1 text-[10px] text-down">主止损位：<AlertPrice value={item.stop_price} /> · {item.invalidation}</div>
  </div>;
}

function IntelRadar({ intelLatest, catalystProposals }: { intelLatest: IntelLatestData | null; catalystProposals: CatalystProposalsData | null }) {
  if (!intelLatest) return <div className="card p-4 text-[10px] text-ink-3">📡 V3.7 情报雷达数据暂不可用，量化看板仍可正常使用。</div>;
  const pending = pendingCatalystProposals(catalystProposals?.proposals ?? []);
  const announcements = intelLatest.stock_announcements;
  const intel = intelLatest.industry_intel.slice(0, 3);
  return <section id="sec-review" className="section-anchor card space-y-3 p-3"><div><div className="text-[13px] font-semibold">📡 V3.7 算力硬核情报与公告雷达</div><div className="mt-1 text-[10px] text-ink-3">[L] 官方公告 / [O] 情报观察，二者均不混入量化打分 · {intelLatest._meta.llm_mode === 'deterministic' ? '规则降级' : 'LLM 编排'} · 更新 {intelLatest._meta.asof_date}</div></div><div className="rounded border border-line bg-surface-2 px-2 py-1.5 text-[10px] text-ink-2">{intelLatest._meta.state_note}</div>
    <div><div className="mb-1.5 text-[11px] font-semibold">📣 个股公告排雷清单（{announcements.length}）</div>{announcements.length ? <div className="space-y-1.5">{announcements.map((item) => <div key={item.art_code} className="flex flex-wrap items-center gap-1.5 border-t border-line pt-1.5 text-[10px]"><span className="code-font">{item.code}</span><b>{item.name}</b>{announcementBadge(item)}<span className="text-ink-3">[L] {item.notice_date}</span><a href={item.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-ink-2 hover:text-accent">{item.title}</a></div>)}</div> : <div className="text-[10px] text-ink-3">暂无公告排雷项。</div>}</div>
    <div><div className="mb-1.5 text-[11px] font-semibold">⚙️ 每日算力硬核情报（{intel.length}/3）</div>{intel.length ? <div className="grid gap-2 md:grid-cols-3">{intel.map((item) => <IntelCard key={item.id} item={item} />)}</div> : <div className="text-[10px] text-ink-3">今日暂无硬核产业情报。</div>}</div>
    <div><div className="mb-1.5 text-[11px] font-semibold">📝 待审核催化剂提议（{pending.length}）</div>{pending.length ? <div className="space-y-2">{pending.map((item) => <div key={item.id} className="rounded border border-line p-2 text-[10px]"><div className="flex flex-wrap justify-between gap-2"><b>{item.title}</b><span className="text-ink-3">{item.window} · {item.due_date}</span></div><div className="mt-1 text-ink-2">{item.rationale}</div><a href={item.url} target="_blank" rel="noreferrer" className="mt-1 inline-block text-accent hover:underline">原文：{item.source}</a></div>)}</div> : <div className="text-[10px] text-ink-3">暂无待审核提议。</div>}<div className="mt-1 text-[10px] text-amber">人工确认后执行 <code>--approve &lt;id&gt;</code> 写入正式催化剂日历。</div></div>
  </section>;
}

function IntelCard({ item }: { item: IndustryIntelItem }) {
  const hasSummary = Boolean(item.summary_zh && item.summary_zh.trim() && item.summary_zh !== item.title_zh);
  return <article className="flex flex-col justify-between rounded border border-line p-2.5 text-[10px]">
    <div>
      <div className="flex flex-wrap gap-1"><span className="chip border-purple text-purple">[O] 情报观察</span><span className="chip">{item.layer}</span><span className="chip">{item.engine_bucket === 'physical_ai' ? engineLabel(item.engine_bucket) : item.engine_bucket}</span></div>
      <div className="mt-1.5 font-semibold text-ink">{item.title_zh}</div>
      {item.title && item.title_zh !== item.title && <div className="mt-0.5 text-[9px] text-ink-3">{item.title}</div>}
      {hasSummary && <p className="mt-1.5 leading-relaxed text-ink-2">{item.summary_zh}</p>}
      {item.impact_zh && <div className="mt-1.5 rounded bg-surface-2 px-2 py-1 text-[9.5px] text-ink-2">{item.impact_zh}</div>}
    </div>
    <div className="mt-2 flex items-center justify-between border-t border-line pt-1.5 text-ink-3"><span>{item.source}</span><a href={item.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">原文直链 ↗</a></div>
  </article>;
}

function AlertsTab({ accountProfile, alerts, rules, snapshot, onOpen, intelLatest, catalystProposals }: { accountProfile: AccountProfile; alerts: AlertsLatestData | null; rules: AlertRulesConfig | null; snapshot: SnapshotData; onOpen: Props['onOpen']; intelLatest: IntelLatestData | null; catalystProposals: CatalystProposalsData | null }) {
  if (!alerts) return <div className="card p-5 text-center text-[11px] text-ink-3">潜力推送数据暂不可用，已保持主工作台可用。</div>;
  const gate = alerts.market_gate;
  const announcements = groupAnnouncementsByCode(intelLatest?.stock_announcements ?? []);
  const newAlerts = alerts.new_alerts ?? [];
  const statCard = (h: 'T+5' | 'T+20') => {
    const s = alerts.history_stats?.[h];
    if (!s) return <div className="card p-3"><div className="flex items-center justify-between"><b>{h} 推送</b><span className="num text-ink-3">n=0</span></div><div className="mt-2 rounded bg-amber/10 px-2 py-1 text-[10px] text-amber">暂缺历史统计</div></div>;
    return <div className="card p-3"><div className="flex items-center justify-between"><b>{h} 推送</b><span className="num text-ink-3">n={s.n}{s.closed_early_n != null && ` · 提前退出 ${s.closed_early_n}`}</span></div><div className="mt-2 grid grid-cols-2 gap-2 text-[10px]"><span>超额 <b className={`num ${numClass(s.avg_excess_kc50_pct)}`}>{fmtPct(s.avg_excess_kc50_pct, 2)}</b></span><span>胜率 <b className="num">{fmtPct(s.win_rate_pct, 1, false)}</b></span></div>{!s.sample_sufficient && <div className="mt-2 rounded bg-amber/10 px-2 py-1 text-[10px] text-amber">样本积累中（n&lt;10），暂不下统计结论</div>}</div>;
  };
  const poolKeys = ['trend_pullback', 'breakout', 'catalyst', 'bottoming'] as const;
  return <div className="space-y-3">
    <div className="text-[11px] font-semibold">四池预警信号（alert_ledger.jsonl，含提前止损真实结算）</div>
    {!!alerts.pending_exits?.length && (
      <div className="rounded border border-orange-500 bg-orange-500/10 px-3 py-2 text-[11px] text-orange-500">
        <b>明日开盘拟退出</b> · T+1，跌停锁死顺延
        {alerts.pending_exits.map((x) => (
          <div key={x.code}>{x.name} {x.code} · {x.pending_exit_from} 收盘触发 · {x.pending_exit_reason}</div>
        ))}
      </div>
    )}
    <div className={`rounded border px-3 py-2 text-[11px] ${alertGateTone(gate.mode)}`}><b>{gate.label}</b><span className="ml-1">{gate.message.startsWith(gate.label) ? gate.message.slice(gate.label.length) : ` ${gate.message}`}</span><span className="float-right num">{gate.gross_cap != null && `仓位上限 ${Math.round(gate.gross_cap * 100)}% · `}{gate.ma60_up_cnt != null && `MA60向上 ${gate.ma60_up_cnt}/3 · `}赛道S0 {gate.s0_count}/{gate.total_sectors}{gate.stock_s0_count != null && gate.stock_total != null ? ` · 个股S0 ${gate.stock_s0_count}/${gate.stock_total}(${fmtPct((gate.stock_s0_ratio ?? 0) * 100, 1, false)})` : ` · ${fmtPct(gate.s0_ratio * 100, 1, false)}`}</span></div><div className="grid gap-2 sm:grid-cols-2">{statCard('T+5')}{statCard('T+20')}</div><details className="card p-3"><summary className="cursor-pointer text-[11px] font-semibold">规则透明：四池阈值、限额与双时点</summary><div className="mt-2 grid gap-2 text-[10px] text-ink-2 sm:grid-cols-3">{rules ? poolKeys.map((pool) => { const r = rules.pools[pool]; return r ? <div key={pool} className="rounded border border-line p-2"><b>{r.label}</b><div className="mt-1">{r.enabled ? '启用' : '已停用'} · 20日均额 ≥ {r.min_amount_20d_yi}亿 · 市值 ≥ {r.min_cap_yi}亿</div><div>最低分 {r.min_tp_score ?? r.min_score ?? NA} · 适用 {r.tiers.join('、')}</div></div> : <div key={pool} className="rounded border border-line p-2">{alertPoolLabel(pool)} · 未配置</div>; }) : <span>规则文件暂不可用</span>}<div className="rounded border border-line p-2">单赛道上限 {rules?.market_gate.max_per_sector ?? NA} 只 · 总推送上限 {rules?.market_gate.max_total_new_alerts ?? NA} 只 · 冷却 {rules?.market_gate.cooldown_days ?? NA} 天</div></div><div className="mt-2 text-[10px] text-ink-3">V3.6 双金工防线：S4 赛道拥挤≥90% 逃顶拦截 · 缩量回踩比≤1.25 过滤放量砸盘 · 相关性去重 &gt; {rules?.market_gate.max_corr_with_picked ?? 0.78} · 建议持有至少 {rules?.market_gate.min_hold_days ?? 15} 天 · 次日开盘买入，收盘失效后下一交易日开盘退出，跌停锁死顺延。</div></details><IntelRadar intelLatest={intelLatest} catalystProposals={catalystProposals} /><section><div className="mb-2 text-[12px] font-semibold">✨ 今日四池新入池候选（{newAlerts.length}）</div>{newAlerts.length ? <div className="grid gap-2 md:grid-cols-2">{newAlerts.map((item) => <AlertCandidateCard isIntraday={Boolean(alerts.is_intraday)} accountProfile={accountProfile} key={item.code} item={item} onOpen={onOpen} snapshot={snapshot} announcements={announcements} />)}</div> : <div className="card p-4 text-center text-[11px] text-ink-3">今日无新增达标标的（严格守门，观望即策略）。</div>}</section>{alerts.crowd_blocked?.length ? <div className="rounded border border-amber/60 bg-amber/10 px-3 py-2 text-[10px] text-amber">🔥 V3.6 赛道拥挤度≥90% 已拦截 {alerts.crowd_blocked.length} 只 S4 过热候选：{alerts.crowd_blocked.map((x) => `${x.name ?? x.code}(${x.sector ?? ''} ${x.crowd_pct ?? ''}%)`).join('、')}</div> : null}{alerts.corr_deduped?.length ? <div className="rounded border border-line bg-surface-2 px-3 py-2 text-[10px] text-ink-2">相关性去重已过滤 {alerts.corr_deduped.length} 只高度同质候选（相关系数 &gt; 0.78）：{alerts.corr_deduped.map((x) => x.name ?? x.code).join('、')}</div> : null}<InvalidatedSection alerts={alerts} snapshot={snapshot} onOpen={onOpen} announcements={announcements} /><HistoryTable items={alerts.recent_history ?? []} /></div>;
}

function InvalidatedSection({ alerts, snapshot, onOpen, announcements }: { alerts: AlertsLatestData; snapshot: SnapshotData; onOpen: Props['onOpen']; announcements: Map<string, StockAnnouncementItem[]> }) {
  const invalidated = alerts.invalidated_today ?? [];
  const watching = alerts.tracking_watchlist ?? [];
  return <div className="grid gap-3 md:grid-cols-2"><div className="card p-3"><div className="mb-2 text-[12px] font-semibold">🔴 今日失效结算</div>{invalidated.length ? invalidated.map((x) => <div key={`${x.code}-${x.date}`} className="border-t border-line py-2 text-[10px]"><b>{x.name} {x.code}</b><div className={`mt-1 ${numClass(x.ret_pct)}`}>区间盈亏 {fmtPct(x.ret_pct, 2)} · 持有 {x.days_held == null ? NA : `${x.days_held}天`}</div><div className="text-ink-2">{x.exit_reason}</div></div>) : <div className="text-[10px] text-ink-3">今日暂无失效结算。</div>}</div><div className="card p-3"><div className="mb-2 text-[12px] font-semibold">👁️ 跟踪中观察池</div>{watching.length ? <div className="overflow-x-auto"><table className="w-full min-w-[540px] text-left text-[10px]"><thead className="bg-surface-2 text-ink-3"><tr><th className="px-2 py-1.5">标的 / 入池日</th><th>入池价</th><th>现价</th><th>浮盈亏</th><th>持有</th><th>状态 / 红线</th></tr></thead><tbody>{watching.map((x) => { const row = [...snapshot.stocks, ...snapshot.l3.stocks, ...snapshot.metal.stocks].find((r) => r.code === x.code); const notice = announcements.get(x.code)?.[0]; return <tr key={x.code} className={`border-t border-line ${row ? 'cursor-pointer hover:bg-surface-2' : ''}`} onClick={() => row && onOpen({ kind: 'equity', row })}><td className="px-2 py-1.5"><b>{x.name}</b><div className="flex flex-wrap items-center gap-1">{x.code} · {x.date} {notice && announcementBadge(notice)}</div></td><td className="num">{fmtNum(x.fill_price ?? x.entry_price, 2)}<div className="text-[9px] text-ink-3">{x.fill_status === 'filled_next_open' ? '次日开盘' : x.fill_status === 'filled_next_close' ? '次日收盘' : '待次日开盘'}</div></td><td className="num">{fmtNum(x.current_price, 2)}</td><td className={numClass(x.current_ret_pct)}>{fmtPct(x.current_ret_pct, 2)}</td><td>{x.days_held == null ? NA : `${x.days_held}天`} {x.suggested_min_hold_days != null && <span className="text-amber">/ 建议≥{x.suggested_min_hold_days}天</span>}</td><td>{x.current_regime} · {x.invalidation}</td></tr>; })}</tbody></table></div> : <div className="text-[10px] text-ink-3">暂无跟踪标的，等待严格门禁后的新入池。</div>}</div></div>;
}

function HistoryTable({ items }: { items: AlertHistoryItem[] }) { return <div><div className="mb-2 text-[12px] font-semibold">📜 近期推送与失效留痕</div><div className="overflow-x-auto rounded border border-line"><table className="w-full min-w-[680px] text-left text-[10px]"><thead className="bg-surface-2 text-ink-3"><tr><th className="px-2 py-2">日期</th><th>事件</th><th>标的</th><th>池类别</th><th>价格</th><th>说明</th></tr></thead><tbody>{[...items].sort((a, b) => b.date.localeCompare(a.date)).map((x, i) => <tr key={`${x.code}-${x.date}-${i}`} className="border-t border-line"><td className="px-2 py-2 num">{x.date}</td><td>{x.event === 'new_alert' ? '新入池' : '失效移出'}</td><td>{x.name} <span className="code-font text-ink-3">{x.code}</span></td><td>{alertPoolLabel(x.primary_pool)}</td><td className="num">{fmtNum(x.last ?? x.exit_price ?? x.entry_price, 2)}</td><td className="max-w-[360px] text-ink-2">{x.event === 'new_alert' ? (x.invalidation ?? NA) : (x.exit_reason ?? x.invalidation ?? NA)}</td></tr>)}</tbody></table></div></div>; }

function StateTab({ semiEquipAudit, rows, regimes, distribution, fallback, onNavigate }: { semiEquipAudit?: Props['semiEquipAudit']; rows: LiveEquityRow[]; regimes: SectorRegime[]; distribution: ReadonlyArray<readonly [Regime, number]>; fallback: boolean; onNavigate: Props['onNavigate'] }) {
  const groups = new Map<string, LiveEquityRow[]>(); rows.forEach((row) => { const key = row.sector ?? row.app ?? '未归属'; groups.set(key, [...(groups.get(key) ?? []), row]); });
  return <div className="space-y-3">
    {semiEquipAudit?.engine_scissors && <EngineStrip data={semiEquipAudit.engine_scissors} />}
    {fallback && <div className="rounded border border-dashed border-amber/60 bg-amber/5 px-3 py-2 text-[10px] text-ink-2">旧快照未含 `_derived.sector_regimes`，当前状态由快照字段实时回退计算；刷新后端快照即可获得预计算口径。</div>}<div className="card p-3"><div className="mb-2 flex flex-wrap gap-1.5">{distribution.map(([r, count]) => <span key={r} className="chip" style={{ borderColor: REGIME_META[r].color }}>{r} {count}只</span>)}</div><div className="flex h-2 overflow-hidden rounded bg-surface-2">{distribution.map(([r, count]) => <div key={r} style={{ width: `${rows.length ? count / rows.length * 100 : 0}%`, backgroundColor: REGIME_META[r].color }} title={`${r}: ${count}`} />)}</div></div><div className="grid gap-2 sm:grid-cols-2">{regimes.slice(0, 15).map((item) => <button key={`${item.layer}-${item.name}`} type="button" className="card p-3 text-left transition hover:border-accent" onClick={() => onNavigate(item.layer === 'L3' ? 'l3' : 'l2', item.name)}><div className="mb-2 flex items-center justify-between gap-2"><span className="truncate text-[12px] font-semibold">{item.layer} · {item.name}</span><span className="flex items-center gap-1">{item.crowd_pct != null && <span className={`rounded px-1.5 py-0.5 text-[9px] font-semibold num ${item.crowd_alert ? 'border border-up/60 bg-up/10 text-up' : 'bg-surface-2 text-ink-3'}`}>{item.crowd_alert ? `🔥 拥挤 ${item.crowd_pct}%` : `拥挤 ${item.crowd_pct}%`}</span>}<RegimeBadge regime={item.regime} />{item.raw_regime && item.raw_regime !== item.regime && <span className="rounded border border-amber/60 bg-amber/10 px-1 py-0.5 text-[9px] text-amber">待确认→{item.raw_regime}</span>}</span></div><MetricBar label="站上 MA20 广度" value={item.breadth_ma20_pct} /><div className="mt-2 grid grid-cols-2 gap-2 text-[10px] text-ink-3"><span>均涨跌 <b className="num text-ink-2">{fmtPct(item.avg_chg_pct, 1)}</b></span><span>均回撤 <b className="num text-ink-2">{fmtPct(item.avg_drawdown_pct, 1)}</b></span></div><div className="mt-2 text-[10px] text-ink-2">允许动作：{item.action}</div><div className="mt-1 text-[10px] text-down">失效红线：{item.invalidation ?? NA}</div></button>)}</div>{groups.size > regimes.length && <div className="text-[10px] text-ink-3">已按当前快照展示 {regimes.length} 个可识别分组。</div>}</div>;
}

function CandidateTab({ result, onOpen, showExcluded, setShowExcluded }: { result: ReturnType<typeof runScreener>; onOpen: Props['onOpen']; showExcluded: boolean; setShowExcluded: (v: boolean) => void }) {
  const labels = { momentum: '动', valuation: '估', price: '位', riskLiquidity: '风' } as const;
  const tierLabel = (tier: string) => tier === 'core' ? '主线' : tier === 'adjacent' ? '关联延展' : '外围';
  return <div className="space-y-3">{result.concentrationAlerts.map((alert) => <div key={alert} className="rounded border border-amber/60 bg-amber/5 px-3 py-2 text-[10px] text-ink-2">{alert}</div>)}<div className="overflow-x-auto rounded border border-line"><table className="w-full min-w-[980px] text-left text-[10px]"><thead className="bg-surface-2 text-ink-3"><tr>{['# 标的', '赛道 / 标签', '综合分 / 四维', '状态', '现价 / 今日', '距52周高', '20日均额 / 波动', '入场观察 / 失效红线'].map((h) => <th key={h} className="px-2 py-2 font-medium">{h}</th>)}</tr></thead><tbody>{result.candidates.map((candidate, index) => { const row = candidate.row; return <tr key={row.code} className="cursor-pointer border-t border-line hover:bg-surface-2" onClick={() => onOpen({ kind: 'equity', row: { ...row, track_tier: candidate.tag.track_tier, is_cyclical: candidate.tag.is_cyclical } })}><td className="px-2 py-2"><span className="num mr-1 text-accent">{index + 1}</span><b>{row.name}</b><div className="code-font text-ink-3">{row.code}</div></td><td className="px-2 py-2"><div>{candidate.sector}</div><div className="mt-1 flex gap-1"><span className="chip">{tierLabel(candidate.tag.track_tier)}</span>{candidate.tag.is_cyclical && <span className="chip">周期</span>}</div></td><td className="px-2 py-2"><b className="num text-accent">{candidate.score.toFixed(1)}</b><div className="mt-1 grid grid-cols-4 gap-1 text-[9px] text-ink-3">{Object.entries(candidate.subscores).map(([key, v]) => <span key={key} className="rounded bg-surface-2 px-1 py-0.5 num">{labels[key as keyof typeof labels]}{v == null ? NA : v.toFixed(0)}</span>)}</div></td><td className="px-2 py-2">{candidate.regime ? <><RegimeBadge regime={candidate.regime} />{row.raw_regime && row.raw_regime !== candidate.regime && <div className="mt-1 text-[9px] text-amber">当日原始 {row.raw_regime}（待2日确认）</div>}</> : NA}</td><td className={`px-2 py-2 ${numClass(row.chg_pct)}`}>{fmtNum(row.last)}<br /><span>{fmtPct(row.chg_pct, 1)}</span></td><td className={`px-2 py-2 ${numClass(row.dd_hi52_pct)}`}>{fmtPct(row.dd_hi52_pct, 1)}</td><td className="px-2 py-2 num">{row.avg_amount_20d_yi == null ? NA : `${fmtNum(row.avg_amount_20d_yi, 2)}亿`}<br />{row.vol20_ann_pct == null ? NA : `${fmtNum(row.vol20_ann_pct, 1)}%`}</td><td className="max-w-[260px] px-2 py-2 text-ink-2">{candidate.entryCondition}<div className="mt-1 text-down">{candidate.invalidation}</div></td></tr>; })}</tbody></table>{!result.candidates.length && <div className="p-5 text-center text-[11px] text-ink-3">当前过滤条件下暂无候选。</div>}</div><div className="rounded border border-line"><button type="button" className="w-full px-3 py-2 text-left text-[11px] font-semibold" onClick={() => setShowExcluded(!showExcluded)}>被硬过滤剔除明细（{result.excluded.length}） <span className="float-right text-ink-3">{showExcluded ? '收起' : '展开'}</span></button>{showExcluded && <div className="max-h-64 overflow-y-auto border-t border-line px-3 py-2 text-[10px]">{result.excluded.map(({ row, reasons }) => <div key={row.code} className="border-b border-line py-1.5 last:border-0"><b>{row.name} {row.code}</b>：{reasons.join('；')}</div>)}</div>}</div></div>;
}

function RiskTab({ result, theme }: { result: ReturnType<typeof runScreener>; theme: ThemeName }) {
  const rows = result.candidates.map((candidate) => candidate.row);
  const avg = (values: Array<number | null | undefined>) => { const valid = values.filter((v): v is number => v != null); return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null; };
  const volatility = avg(rows.map((r) => r.vol20_ann_pct));
  return <div className="space-y-3"><CorrelationHeatmap rows={rows} theme={theme} /><div className="grid gap-2 sm:grid-cols-3">{[['流动性', fmtNum(avg(rows.map((r) => r.avg_amount_20d_yi)), 2), '候选池20日均成交额（亿）'], ['波动率', volatility == null ? NA : `${fmtNum(volatility, 1)}%`, '候选池20日年化波动率'], ['集中度', result.concentrationAlerts.length ? '需关注' : '均衡', '单赛道占比超过40%触发提醒']].map(([title, value, note]) => <div key={title} className="card p-3"><div className="text-[10px] text-ink-3">{title}</div><div className="mt-1 text-[17px] font-semibold num">{value}</div><div className="mt-1 text-[10px] text-ink-3">{note}</div></div>)}</div></div>;
}

function BacktestTab({ summary }: { summary: BacktestSummary | null }) {
  const [mode, setMode] = useState<'all' | 'full_4d' | 'price_only_3d'>('all');
  if (!summary) return <div className="card p-6 text-center text-[11px] text-ink-3">暂无信号复盘数据，待生成 backtest_summary.json 后自动接入。</div>;
  const horizons = mode === 'all' ? summary.horizons : summary.horizons_by_mode?.[mode] ?? summary.horizons;
  return <div className="space-y-3"><div className="text-[11px] font-semibold">每日候选榜 Top10（history.jsonl）</div>{summary._meta.zero_lookahead ? <div className="rounded border border-accent/40 bg-accent/5 px-3 py-2 text-[10px] text-ink-2">零前视入账口径：历史 T+5/T+20 收益均按信号日次一交易日开盘价（<code>next_open</code>）起算，且已严格按日期去重。</div> : null}{summary.excluded_dates?.length ? <div className="rounded border border-line bg-surface-2 px-3 py-2 text-[10px] text-ink-2">已剔除不具备 3.0 量价口径的归档基线日：{summary.excluded_dates.map((x) => x.date).join('、')}</div> : null}{summary.comparability_note ? <div className="rounded border border-amber/50 bg-amber/10 px-3 py-2 text-[10px] text-amber">{summary.comparability_note}</div> : null}<div className="flex flex-wrap gap-1"><button type="button" className={`chip ${mode === 'all' ? 'border-accent text-accent' : ''}`} onClick={() => setMode('all')}>全部汇总</button><button type="button" className={`chip ${mode === 'full_4d' ? 'border-accent text-accent' : ''}`} onClick={() => setMode('full_4d')}>实盘 4 维 (full_4d)</button><button type="button" className={`chip ${mode === 'price_only_3d' ? 'border-accent text-accent' : ''}`} onClick={() => setMode('price_only_3d')}>回填 3 维 (price_only_3d)</button></div><div className="grid gap-2 md:grid-cols-3">{(['T+5', 'T+20', 'T+60'] as const).map((h) => { const s = horizons[h]; return <div key={h} className="card p-3"><div className="flex items-center justify-between"><b className="text-[13px]">{h}</b><span className="text-[10px] text-ink-3">n={s.n}</span></div><div className="mt-2 grid grid-cols-2 gap-1 text-[10px] text-ink-2"><span>组合均收益 <b className={`num ${numClass(s.avg_ret_pct)}`}>{fmtPct(s.avg_ret_pct, 2)}</b></span><span>胜率 <b className="num">{fmtPct(s.win_rate_kc50_pct, 1, false)}</b></span><span>超科创50 <b className={`num ${numClass(s.excess_kc50_pct)}`}>{fmtPct(s.excess_kc50_pct, 2)}</b></span><span>超全池 <b className={`num ${numClass(s.excess_pool_pct)}`}>{fmtPct(s.excess_pool_pct, 2)}</b></span></div>{!s.sample_sufficient && <div className="mt-2 rounded bg-amber/10 px-2 py-1 text-[10px] text-amber">样本积累中（n&lt;10），暂不下统计结论</div>}</div>; })}</div><div className="card p-3"><div className="mb-2 text-[11px] font-semibold">赛道状态跃迁</div>{summary.regime_transitions.length ? <div className="flex flex-wrap gap-2">{summary.regime_transitions.map((t) => <span key={`${t.layer}-${t.name}`} className="chip border-accent">{t.name}：{t.from} → {t.to}</span>)}</div> : <div className="text-[10px] text-ink-3">最新一期暂无赛道状态跃迁</div>}</div><div className="overflow-x-auto rounded border border-line"><table className="w-full text-left text-[10px]"><thead className="bg-surface-2 text-ink-3"><tr><th className="px-2 py-2">日期</th><th className="px-2 py-2">当日 S2/S3 赛道数</th><th className="px-2 py-2">Top 3 候选</th><th className="px-2 py-2">打分口径</th></tr></thead><tbody>{[...summary.recent_records].sort((a, b) => b.date.localeCompare(a.date)).map((r) => <tr key={r.date} className="border-t border-line"><td className="px-2 py-2 num">{r.date}</td><td className="px-2 py-2 num">{r.sector_regimes.filter((x) => x.regime === 'S2' || x.regime === 'S3').length}</td><td className="px-2 py-2">{r.top_candidates.slice(0, 3).map((c) => `${c.name}(${c.code}) ${fmtNum(c.score, 1)}`).join(' · ') || NA}</td><td className="px-2 py-2">{r.score_mode === 'price_only_3d' ? '3维无估值' : '4维实盘'}</td></tr>)}</tbody></table></div><div className="text-[10px] text-ink-3">只读存档口径：信号日志与真实快照收盘价回算，样本不足时不作统计结论。</div></div>;
}

function EngineStrip({ data }: { data: SemiEquipAuditData['engine_scissors'] }) {
  return <section className="card space-y-1.5 p-3 text-[11px]">
    <header className="flex flex-wrap items-center gap-2">
      <h3 className="font-semibold">🧭 [O] 地缘双引擎剪刀差与 S.6088/MATCH 窗口</h3>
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
          <span className={hot ? 'text-right font-semibold text-amber' : 'text-right text-ink-3'}>{hot && '🔥'}拥挤 {fmtPct(item.crowd_pct, 1, false)}</span>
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
