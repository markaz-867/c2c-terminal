import type {
  AlertCandidateItem, AlertHistoryItem, AlertRulesConfig, AlertsLatestData, CatalystProposalsData,
  CatalystStatusMap, DrawerPayload, IntelLatestData, SemiEquipAuditData, SnapshotData, StockAnnouncementItem,
} from '../../types/c2c';
import { fmtNum, fmtPct, fmtPrice, NA, numClass, signalText, stripUiEmoji } from '../../utils/format';
import { alertPoolLabel, buildTodayHeadline, engineLabel, resolveEntryPlan } from '../../utils/alerts';
import { overdueCount } from '../../utils/catalyst';
import { autoHandledCatalystProposals, groupAnnouncementsByCode, pendingCatalystProposals } from '../../utils/intel';
import { boardLabels, boards, computeAccountDrawdown, sizeSignalForAccount, type AccountProfile } from '../../utils/personalAccount';
import { isSemiEquipCrowded } from '../../utils/semiEquip';
import { PriceGaugeBar } from '../common/MicroCharts';
import { AccountSettings } from './TodayActionBanner';
import { PersonalTradeLog } from './PersonalTradeLog';

interface Props {
  alerts: AlertsLatestData | null;
  rules: AlertRulesConfig | null;
  snapshot: SnapshotData;
  accountProfile: AccountProfile;
  intelLatest: IntelLatestData | null;
  catalystProposals: CatalystProposalsData | null;
  catalystStatus?: CatalystStatusMap | null;
  semiEquipAudit?: SemiEquipAuditData | null;
  onOpen: (payload: DrawerPayload) => void;
  onChange?: (profile: AccountProfile) => boolean;
  onReview?: () => void;
  onRadar?: () => void;
  onCalendar?: () => void;
}

function Heading({ children }: { children: string }) {
  return <h3 className="font-semibold text-ink">{children}</h3>;
}

function AlertPrice({ value }: { value: number | null | undefined }) { return <span className="num">{value == null ? NA : fmtNum(value, 2)}</span>; }

function announcementBadge(item: StockAnnouncementItem) {
  const tone = item.risk_level === 'risk' ? 'border-red-500 text-red-500' : item.risk_level === 'positive' ? 'border-up text-up' : 'border-accent text-accent';
  return <a href={item.url} target="_blank" rel="noreferrer" className={`chip ${tone} whitespace-nowrap`} onClick={(e) => e.stopPropagation()} title={stripUiEmoji(item.title)}>{stripUiEmoji(item.badge) || '公告'}</a>;
}

function AlertCandidateCard({ accountProfile, isIntraday, item, onOpen, snapshot, announcements }: { accountProfile: AccountProfile; isIntraday: boolean; item: AlertCandidateItem; onOpen: Props['onOpen']; snapshot: SnapshotData; announcements: Map<string, StockAnnouncementItem[]> }) {
  const row = [...snapshot.stocks, ...snapshot.l3.stocks, ...snapshot.metal.stocks].find((r) => r.code === item.code);
  const notice = announcements.get(item.code)?.[0];
  const plan = resolveEntryPlan(item, isIntraday);
  const size = sizeSignalForAccount(item, accountProfile);
  const allowed = size.status === 'buyable';
  return <div role="button" tabIndex={0} className={`card w-full cursor-pointer p-4 text-left transition hover:border-accent ${allowed ? '' : 'opacity-75 grayscale-[35%]'}`} onClick={() => row && onOpen({ kind: 'equity', row })} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ') && row) { e.preventDefault(); onOpen({ kind: 'equity', row }); } }}>
    <div className="flex flex-wrap items-start justify-between gap-2"><div><b className="text-base">{item.name}</b><span className="code-font ml-2 text-ink-3">{item.code}</span><div className="mt-1 flex flex-wrap gap-1 text-[11px] text-ink-3"><span>{item.sector} · {item.track_tier === 'core' ? '主线' : item.track_tier === 'adjacent' ? '关联延展' : '外围'}</span>{item.engine_bucket && <span className="chip border-accent text-accent">{engineLabel(item.engine_bucket)}</span>}{notice && announcementBadge(notice)}</div></div><span className={`chip ${item.primary_pool === 'bottoming' ? 'border-amber text-amber' : item.primary_pool === 'catalyst' ? 'border-purple text-purple' : 'border-up text-up'}`}>{alertPoolLabel(item.primary_pool)}</span></div>
    <div className="mt-2 text-[11px]">
      {allowed ? <div className="rounded bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
        可买 {size.shares} 股（约 ¥{fmtNum(size.amount)} · {size.stopDistPct > size.atr2Pct ? '止损距' : '2×ATR'} 最坏估算亏 ¥{fmtNum(size.estWorstLossYuan)}）
      </div> : <>
        <span className="rounded bg-red-500/10 px-2 py-1 text-red-600 dark:text-red-400">
          {size.status === 'no_permission' ? '未开通' + boardLabels[size.board] : `单笔预算不足 1 手（最小买单 ¥${fmtNum(size.minOrderYuan)}）`}
        </span>
        <p className="mt-1 text-ink-2">同赛道参考：{size.fallbackEtf}（注：ETF 需独立过 U5 验证，不可直接沿用个股结论）</p>
      </>}
      <p className="mt-1 text-[11px] text-ink-3">按止损距与 2×ATR 较大值估算，跳空可能超损。单笔测算未扣持仓，请另核仓位上限及可用资金。</p>
    </div>
    <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-ink-2 sm:grid-cols-4"><span>{item.primary_pool === 'trend_pullback' ? '回踩分' : '综合分'} <b className="num text-accent">{fmtNum(item.primary_pool === 'trend_pullback' ? (item.tp_score ?? item.score) : item.score, 1)}</b></span><span>状态 <b>{item.regime}</b></span><span>现价 <AlertPrice value={item.last} /></span><span className={numClass(item.chg_pct)}>今日 {fmtPct(item.chg_pct, 2)}</span></div>
    <div className="mt-2 text-[11px] text-ink-2">{item.suggested_weight_pct != null && <>ATR 逆波 建议仓位 <b className="num text-accent">{item.suggested_weight_pct.toFixed(1)}%</b> · </>}{item.shrink_5_20 != null && <>缩量比 <b className="num">{item.shrink_5_20.toFixed(2)}×</b> · </>}触发证据：{item.trigger_reasons.map(signalText).filter(Boolean).join('；') || NA}</div>
    {plan && <div className="mt-3 border-t border-line pt-3 text-[11px] leading-5 text-ink-2">
      <b className="text-ink">开仓时间与参考区间</b>
      <p>{stripUiEmoji(plan.action_window_short || plan.action_window)}</p>
      <PriceGaugeBar mode="entry" stopPrice={item.stop_price} low={plan.price_low} high={plan.price_high} current={plan.reference_price} />
      <p className="text-amber">{stripUiEmoji(plan.discipline_note)}</p>
    </div>}
    <div className="mt-1 text-[11px] text-red-500">主止损位：<AlertPrice value={item.stop_price} /> · {signalText(item.invalidation)}</div>
  </div>;
}

function HistoryTable({ items }: { items: AlertHistoryItem[] }) { return <div><div className="overflow-x-auto rounded border border-line"><table className="w-full min-w-[680px] text-left text-[11px]"><thead className="bg-surface-2 text-ink-3"><tr><th className="px-2 py-2">日期</th><th>事件</th><th>标的</th><th>池类别</th><th>价格</th><th>说明</th></tr></thead><tbody>{[...items].sort((a, b) => b.date.localeCompare(a.date)).map((x, i) => <tr key={`${x.code}-${x.date}-${i}`} className="border-t border-line"><td className="px-2 py-2 num">{x.date}</td><td>{x.event === 'new_alert' ? '新入池' : '失效移出'}</td><td>{x.name} <span className="code-font text-ink-3">{x.code}</span></td><td>{alertPoolLabel(x.primary_pool)}</td><td className="num">{fmtNum(x.last ?? x.exit_price ?? x.entry_price, 2)}</td><td className="max-w-[360px] text-ink-2">{signalText(x.event === 'new_alert' ? x.invalidation : x.exit_reason ?? x.invalidation) || NA}</td></tr>)}</tbody></table></div></div>; }

function Stats({ alerts }: { alerts: AlertsLatestData }) {
  const statCard = (h: 'T+5' | 'T+20') => {
    const s = alerts.history_stats?.[h];
    if (!s) return <div className="card p-3"><div className="flex items-center justify-between"><b>{h} 推送</b><span className="num text-ink-3">n=0</span></div><div className="mt-2 rounded bg-amber/10 px-2 py-1 text-[11px] text-amber">暂缺历史统计</div></div>;
    return <div className="card p-3"><div className="flex items-center justify-between"><b>{h} 推送</b><span className="num text-ink-3">n={s.n}{s.closed_early_n != null && ` · 提前退出 ${s.closed_early_n}`}</span></div><div className="mt-2 grid grid-cols-2 gap-2 text-[11px]"><span>超额 <b className={`num ${numClass(s.avg_excess_kc50_pct)}`}>{fmtPct(s.avg_excess_kc50_pct, 2)}</b></span><span>胜率 <b className="num">{fmtPct(s.win_rate_pct, 1, false)}</b></span></div>{!s.sample_sufficient && <div className="mt-2 rounded bg-amber/10 px-2 py-1 text-[11px] text-amber">样本积累中（n&lt;10），暂不下统计结论</div>}</div>;
  };
  return <div className="my-3 grid gap-2 sm:grid-cols-2">{statCard('T+5')}{statCard('T+20')}</div>;
}

function Rules({ rules }: Pick<Props, 'rules'>) {
  const poolKeys = ['trend_pullback', 'breakout', 'catalyst', 'bottoming'] as const;
  return <details className="card p-3"><summary className="cursor-pointer text-[11px] font-semibold">规则透明：四池阈值、限额与双时点</summary><div className="mt-2 grid gap-2 text-[11px] text-ink-2 sm:grid-cols-3">{rules ? poolKeys.map((pool) => { const r = rules.pools[pool]; return r ? <div key={pool} className="rounded border border-line p-2"><b>{r.label}</b><div className="mt-1">{r.enabled ? '启用' : '已停用'} · 20日均额 ≥ {r.min_amount_20d_yi}亿 · 市值 ≥ {r.min_cap_yi}亿</div><div>最低分 {r.min_tp_score ?? r.min_score ?? NA} · 适用 {r.tiers.map(t => t === 'core' ? '主线' : t === 'adjacent' ? '关联延展' : '外围').join('、')}</div></div> : <div key={pool} className="rounded border border-line p-2">{alertPoolLabel(pool)} · 未配置</div>; }) : <span>规则文件暂不可用</span>}<div className="rounded border border-line p-2">单赛道上限 {rules?.market_gate.max_per_sector ?? NA} 只 · 总推送上限 {rules?.market_gate.max_total_new_alerts ?? NA} 只 · 冷却 {rules?.market_gate.cooldown_days ?? NA} 天</div></div><div className="mt-2 text-[11px] text-ink-3">风控拦截规则：S4 赛道拥挤≥90% 逃顶拦截 · 缩量回踩比≤1.25 过滤放量砸盘 · 相关性去重 &gt; {rules?.market_gate.max_corr_with_picked ?? 0.78} · 建议持有至少 {rules?.market_gate.min_hold_days ?? 15} 天 · 次日开盘买入，收盘失效后下一交易日开盘退出，跌停锁死顺延。</div></details>;
}

function Ribbon({ alerts, snapshot, accountProfile: profile, onChange, onReview, onCalendar, intelLatest, catalystStatus, catalystProposals }: Props) {
  const gate = alerts?.market_gate;
  const exposure = alerts && profile.capitalYuan * profile.riskPerTradePct / 100 * alerts.tracking_watchlist.length;
  const tightest = alerts?.tracking_watchlist.reduce<{ name: string; stop: number; cushion: number | null } | null>((best, item) => {
    const stop = item.invalidation_spec?.primary_stop_price ?? null;
    const cur = item.current_price;
    if (stop == null || stop <= 0) return best;
    const cushion = cur != null && cur > 0 ? (cur - stop) / cur * 100 : null;
    if (!best) return { name: item.name, stop, cushion };
    if (cushion != null && (best.cushion == null || cushion < best.cushion)) return { name: item.name, stop, cushion };
    return best;
  }, null);
  const exits = alerts?.pending_exits?.length ?? 0;
  const enabled = boards.filter(b => profile.enabledBoards[b]);
  const risk = intelLatest?.stock_announcements.filter(a => a.risk_level === 'risk').length;
  const pending = catalystProposals && pendingCatalystProposals(catalystProposals.proposals).length;
  const overdue = catalystStatus && overdueCount(catalystStatus);
  const dd = computeAccountDrawdown(profile);
  const cell = 'card flex h-full min-w-0 flex-col p-4 text-[11px] text-ink-2';
  const kpiRow = 'mt-2 flex min-h-8 flex-wrap items-baseline gap-2';
  const midRow = 'mt-2.5 mb-3 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1';
  const footRow = 'mt-auto border-t border-line/60 pt-2 text-[10px] leading-4 text-ink-3';
  const value = 'num text-2xl font-semibold leading-8 tracking-tight text-ink';
  const dot = !gate ? 'bg-ink-3' : gate.mode === 'defensive' ? 'bg-red-500' : gate.mode === 'cautious' ? 'bg-amber' : 'bg-emerald-500';
  return <div className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2 xl:grid-cols-4">
    <section className={cell} title={stripUiEmoji(gate?.message)}>
      <Heading>市场闸门与仓位上限</Heading>
      <div className={kpiRow}>
        <strong className={value}>{gate?.gross_cap == null ? NA : fmtPct(gate.gross_cap * 100, 0, false)}</strong>
        <span className="inline-flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${dot}`} />{stripUiEmoji(gate?.label) || NA}</span>
      </div>
      <div className={`${midRow} justify-between`} title={snapshot._meta.asof_date}>
        {snapshot.indices.map(i => <span key={i.code} className="whitespace-nowrap">{i.name.replace(/指数$|指$/, '')} <b className={`num ${numClass(i.chg_pct)}`}>{fmtPct(i.chg_pct)}</b></span>)}
      </div>
      <div className={`${footRow} num`}>
        {gate ? `赛道 S0 ${fmtPct(gate.s0_ratio * 100, 0, false)} · 个股 S0 ${fmtPct((gate.stock_s0_ratio ?? 0) * 100, 0, false)}` : '大盘闸门状态监测'}
      </div>
    </section>
    <section className={cell}>
      <Heading>个人风控与账户配置</Heading>
      <div className={kpiRow}>
        <div className={value}>{profile.capitalYuan / 10000}万 <span className="text-ink-3">/</span> ≤{profile.riskPerTradePct}%</div>
      </div>
      <div className={midRow}>
        {enabled.length ? enabled.map(b => <span className="chip" key={b}>{boardLabels[b]}</span>) : '未开通板块'}
        {onChange && <AccountSettings profile={profile} onChange={onChange} />}
      </div>
      <div className={footRow}>
        {dd?.triggered ? (
          <span className="font-semibold text-red-500 num">已触发 20% 回撤熔断（距高点 {fmtPct(dd.drawdownPct, 1)}）· 暂停开仓</span>
        ) : dd ? (
          <span className="num">距高点 {fmtPct(dd.drawdownPct, 1)}（熔断 -20%）· AI 总敞口 ≤ 60%</span>
        ) : (
          <span>AI 主题总敞口 ≤ 60% · 可填历史高点启用 20% 熔断</span>
        )}
      </div>
    </section>
    <section className={cell}>
      <Heading>在轨持仓与保护状态</Heading>
      <div className={kpiRow}>
        <strong className={value}>{alerts?.tracking_watchlist.length ?? NA} 只</strong>
        {exits > 0 && <b className="rounded-full bg-red-500/10 px-2 py-0.5 text-[10px] text-red-500">下一交易日拟退出 {exits} 只</b>}
      </div>
      <div className={midRow}>
        {tightest ? (
          <span className="truncate">{tightest.name} 止损 <b className="num text-ink">{fmtPrice(tightest.stop)}</b>{tightest.cushion != null && <span className={`ml-1 num font-semibold ${tightest.cushion < 2 ? 'text-red-500' : tightest.cushion < 3 ? 'text-amber' : 'text-ink-3'}`}>（安全垫 {fmtPct(tightest.cushion, 1)}）</span>}</span>
        ) : <span className="text-ink-3">当前无在轨持仓</span>}
      </div>
      <div className={`${footRow} num`}>
        估算止损总敞口 <b className="text-ink-2">{exposure == null ? NA : '≤ ¥' + fmtNum(exposure)}</b>（以实际股数为准）
      </div>
    </section>
    <section className={cell}>
      <Heading>排雷与待核事件</Heading>
      <div className={kpiRow}>
        <div className={value}><span className={risk ? 'text-red-500' : ''}>{risk ?? NA}</span> / {pending ?? NA} / {overdue ?? NA}</div>
      </div>
      <div className={midRow}>
        <span>风险公告 / 待审核 / 逾期</span>
        <span className="ml-auto flex items-center gap-2">
          {onReview && <button className="text-accent hover:underline" onClick={onReview}>查阅情报</button>}
          {onCalendar && <button className="text-accent hover:underline" onClick={onCalendar}>日历</button>}
        </span>
      </div>
      <div className={footRow}>
        公告实时排雷 · 精确日期催化自动提醒
      </div>
    </section>
  </div>;
}

function Barometer({ data, onRadar }: { data: SemiEquipAuditData['engine_scissors']; onRadar: Props['onRadar'] }) {
  return <section className="card space-y-3 p-4">
    <Heading>地缘双引擎晴雨表</Heading>
    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-x-3 gap-y-2 text-[11px]">
      <span className="text-ink-3">观察阵营</span><span>20 日涨跌</span><span className="text-right">拥挤度</span>
      {data.engines.map(e => <div className="contents" key={e.key}>
        <span title={e.asof_date}>{stripUiEmoji(e.label)}</span>
        <b className={`num text-right ${numClass(e.ret20_pct)}`}>{fmtPct(e.ret20_pct)}</b>
        <div className="flex items-center gap-2">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
            <div className={`h-full rounded-full ${isSemiEquipCrowded(e.crowd_pct) ? 'bg-amber' : 'bg-accent'}`}
              style={{ width: Math.max(0, Math.min(100, e.crowd_pct ?? 0)) + '%' }} />
          </div>
          <span className="num w-11 text-right">{fmtPct(e.crowd_pct, 1, false)}</span>
        </div>
      </div>)}
    </div>
    <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-[11px]">
      {data.upcoming_milestones.map(m => <span key={m.id} className="chip" title={stripUiEmoji(m.title)}>
        {m.title.match(/MATCH|RASA/)?.[0] ?? stripUiEmoji(m.title)} {m.days_remaining >= 0 ? m.days_remaining + '天' : '已过'}
      </span>)}
      {onRadar && <button className="ml-auto text-accent" onClick={onRadar}>行业与地缘 →</button>}
    </div>
  </section>;
}

function Intel({ intelLatest, catalystProposals }: Props) {
  const notices = intelLatest?.stock_announcements ?? [];
  const pending = catalystProposals && pendingCatalystProposals(catalystProposals.proposals);
  const autoHandled = catalystProposals ? autoHandledCatalystProposals(catalystProposals.proposals) : [];
  const news = intelLatest?.industry_intel.slice(0, 3);
  return <section id="sec-review" className="section-anchor card space-y-3 p-4 text-[11px] leading-relaxed">
    <Heading>公告排雷与产业情报</Heading>
    {!intelLatest ? <p>情报数据暂不可用</p> : <>
      <p className="text-ink-3">官方公告与产业观察 · {intelLatest._meta.asof_date}</p>
      {notices.length ? notices.map(n => <div key={n.art_code} className={n.risk_level === 'risk' ? 'rounded bg-red-500/10 p-2 text-red-500' : 'text-ink-2'}>
        {announcementBadge(n)} <b>{n.name}</b> · {n.notice_date}
        <a className="block hover:underline" href={n.url} target="_blank" rel="noreferrer">{stripUiEmoji(n.title)}</a>
      </div>) : <p>暂无公告排雷项</p>}
      {news?.length ? news.map(n => <article key={n.id} className="space-y-1 border-t border-line pt-3 text-xs leading-relaxed">
        <b className="text-ink"><span className="mr-1 rounded bg-accent/10 px-1 py-0.5 text-[10px] font-medium text-accent">观察</span>{stripUiEmoji(n.title_zh || n.title)}</b>
        {n.summary_zh !== n.title_zh && <p className="line-clamp-3 text-ink-2">{stripUiEmoji(n.summary_zh)}</p>}
        <a className="text-accent hover:underline" href={n.url} target="_blank" rel="noreferrer">{stripUiEmoji(n.source)} · 原文直链 ↗</a>
      </article>) : <p>今日暂无硬核产业情报</p>}
    </>}
    {pending && pending.length > 0 ? (
      <details open className="rounded-lg border border-amber/50 bg-amber/10 p-2.5">
        <summary className="cursor-pointer font-semibold text-amber">需你确认的催化剂（{pending.length} · 含精确事件日）</summary>
        {pending.map(p => <div key={p.id} className="mt-2 space-y-1 border-t border-amber/20 pt-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded bg-amber/20 px-1.5 py-0.5 font-mono font-semibold text-amber">{p.event_date || p.due_date}</span>
            <a className="font-medium text-accent hover:underline" href={p.url} target="_blank" rel="noreferrer">{stripUiEmoji(p.title)} ↗</a>
          </div>
          <p className="text-ink-2">{stripUiEmoji(p.review_prompt || p.rationale)}</p>
        </div>)}
      </details>
    ) : (
      <details className="border-t border-line pt-2">
        <summary className="cursor-pointer text-ink-3">待审核催化剂（{pending?.length ?? NA} · 当前无需人工处理）</summary>
        {autoHandled.length > 0 ? (
          <div className="mt-2 space-y-1.5 text-ink-3">
            <p>以下 {autoHandled.length} 条无精确单日的新闻已由系统自动过滤归档（不影响策略）：</p>
            {autoHandled.slice(-3).reverse().map(p => <div key={p.id} className="border-l-2 border-line pl-2">
              <a className="hover:underline" href={p.url} target="_blank" rel="noreferrer">{stripUiEmoji(p.title)}</a>
              <p className="text-[10px]">{stripUiEmoji(p.auto_reason || '无精确单日事件，已自动归档')}</p>
            </div>)}
          </div>
        ) : <p className="mt-1.5 text-ink-3">暂无待审核或自动过滤项。</p>}
      </details>
    )}
  </section>;
}

function Decisions({ alerts, intelLatest, snapshot, onOpen, rules, accountProfile }: Props) {
  if (!alerts) return <div className="card p-5 text-center text-ink-3">潜力推送数据暂不可用</div>;
  const announcements = groupAnnouncementsByCode(intelLatest?.stock_announcements ?? []);
  const rows = [...snapshot.stocks, ...snapshot.l3.stocks, ...snapshot.metal.stocks];
  const { new_alerts: signals, tracking_watchlist: holdings, invalidated_today: closed } = alerts;
  return <>
    <section className="card space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Heading>今日正式买点信号</Heading>
        <span className="chip">{alerts.is_intraday ? '盘中预览 · 待确认' : '收盘确认'} · {alerts.asof_date}</span>
      </div>
      {signals.length ? signals.map(item => <AlertCandidateCard key={item.code} item={item} accountProfile={accountProfile}
        isIntraday={alerts.is_intraday} snapshot={snapshot} onOpen={onOpen} announcements={announcements} />)
        : <div className="rounded-lg border border-dashed border-line bg-surface-2 px-3 py-7 text-center text-ink-2">
          今日无新增达标标的 · 严守门禁，观望即策略
        </div>}
      {!!alerts.crowd_blocked?.length && <p className="text-amber">高拥挤拦截 {alerts.crowd_blocked.length} 只 · {alerts.crowd_blocked.map(x => x.name ?? x.code).join('、')}</p>}
      {!!alerts.corr_deduped?.length && <p className="text-ink-2">相关性去重 {alerts.corr_deduped.length} 只 · {alerts.corr_deduped.map(x => x.name ?? x.code).join('、')}</p>}
      <Rules rules={rules} />
    </section>
    <section className="space-y-3">
      <Heading>在轨跟踪持仓监控</Heading>
      {alerts.pending_exits?.map(x => <p key={x.code} className="rounded-lg bg-red-500/10 p-3 text-red-500">
        下一交易日开盘拟退出 · {x.name} {x.pending_exit_from} {signalText(x.pending_exit_reason)} · 跌停锁死顺延
      </p>)}
      {holdings.length ? holdings.map(x => {
        const row = rows.find(r => r.code === x.code);
        const notice = announcements.get(x.code)?.[0];
        const entry = x.fill_price ?? x.entry_price;
        const basis = x.fill_status === 'filled_next_open' ? '次日开盘价成交' : x.fill_status === 'filled_next_close' ? '次日收盘' : '待次日开盘';
        const primaryStop = x.invalidation_spec?.primary_stop_price ?? null;
        const trailingStop = x.invalidation_spec?.trailing_stop ?? null;
        const stopCushion = primaryStop != null && x.current_price != null && x.current_price > 0 ? (x.current_price - primaryStop) / x.current_price * 100 : null;
        const trailCushion = trailingStop != null && x.current_price != null && x.current_price > 0 ? (x.current_price - trailingStop) / x.current_price * 100 : null;
        return <article key={x.code} className="card relative space-y-3 p-4 transition hover:border-accent">
          <header className="flex flex-wrap items-center gap-2">
            <button disabled={!row} className="text-base font-semibold after:absolute after:inset-0"
              onClick={() => row && onOpen({ kind: 'equity', row })}>{x.name} <span className="code-font text-xs text-ink-3">{x.code}</span></button>
            <span className="text-ink-3">{x.date} 入池</span>
            {stopCushion != null && stopCushion < 3 && (
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold num ${stopCushion < 2 ? 'bg-red-500/15 text-red-500' : 'bg-amber/15 text-amber'}`}>
                临近止损 · 安全垫 {fmtPct(stopCushion, 1)}
              </span>
            )}
            {notice && <span className="relative">{announcementBadge(notice)}</span>}
            <span className="ml-auto rounded-full bg-surface-2 px-2 py-1">持有 {x.days_held ?? NA}天 / 建议≥{x.suggested_min_hold_days ?? rules?.market_gate.min_hold_days ?? 15}天</span>
          </header>
          <div className="flex flex-wrap items-center gap-3 text-ink-2">
            <span>入池价（{basis}） <b className="num text-ink">{fmtPrice(entry)}</b></span>
            <span>→ 现价 <b className="num text-ink">{fmtPrice(x.current_price)}</b></span>
            <span className="ml-auto">浮盈亏 <b className={`num text-2xl ${numClass(x.current_ret_pct)}`}>{fmtPct(x.current_ret_pct)}</b></span>
          </div>
          <PriceGaugeBar mode="holding" entryPrice={entry} current={x.current_price}
            stopPrice={primaryStop} high={x.post_entry_high ?? x.invalidation_spec?.trailing_high ?? null} />
          {trailingStop != null && (
            <div className="flex flex-wrap gap-3 text-[11px] text-ink-3 num">
              <span>主止损 ¥{fmtPrice(primaryStop)}（距 {fmtPct(stopCushion, 1)}）</span>
              <span>移动止损 ¥{fmtPrice(trailingStop)}（距 {fmtPct(trailCushion, 1)}）</span>
            </div>
          )}
          <p className="leading-relaxed text-ink-2"><b className="chip">{x.current_regime}</b> <b className="text-red-500">失效红线</b> · {signalText(x.invalidation)}</p>
        </article>;
      }) : <p className="card p-4 text-ink-3">暂无跟踪标的</p>}
    </section>
    <section className="card space-y-3 p-4">
      <Heading>今日失效结算</Heading>
      {closed.length ? closed.map(x => <div key={x.code} className="border-t border-line pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <b>{x.name}</b><span className="code-font text-ink-3">{x.code}</span>持有 {x.days_held ?? NA}天
          <strong className={`num ml-auto text-lg ${numClass(x.ret_pct)}`}>{fmtPct(x.ret_pct)}</strong>
        </div>
        <p className="text-ink-2">{stripUiEmoji(x.exit_reason)}</p>
      </div>) : <p className="text-ink-3">今日暂无失效结算</p>}
      <details className="border-t border-line pt-3">
        <summary className="cursor-pointer font-semibold">预警跟踪账本 · 近期推送与失效留痕</summary>
        <Stats alerts={alerts} />
        <HistoryTable items={alerts.recent_history ?? []} />
      </details>
    </section>
  </>;
}

const headlineStyles = {
  danger: 'border-red-500 bg-red-500/10 text-red-700 dark:text-red-400',
  action: 'border-accent bg-accent/10 text-accent',
  warn: 'border-amber bg-amber/10 text-amber-800 dark:text-amber-300',
  idle: 'border-emerald-600 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
} as const;

export function ActionDeskWorkspace(props: Props) {
  const today = buildTodayHeadline(props.alerts, props.intelLatest, props.catalystProposals, props.accountProfile);
  const tone = headlineStyles[today.level];
  const data = props.semiEquipAudit?.engine_scissors;
  return <section id="today-action" className="mb-8 space-y-4 text-xs">
    <div role="status" className={`flex flex-wrap items-center gap-2 rounded-lg border px-4 py-3 ${tone}`}>
      <span className="h-2 w-2 rounded-full bg-current" />
      <strong className="text-sm">{today.headline}</strong>
      <span className="text-ink-2 sm:ml-auto">{today.detail}</span>
    </div>
    <Ribbon {...props} />
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="min-w-0 space-y-4 lg:col-span-8"><Decisions {...props} /></div>
      <aside className="min-w-0 space-y-4 lg:col-span-4">
        {data && <Barometer data={data} onRadar={props.onRadar} />}
        <Intel {...props} />
        <PersonalTradeLog signalDate={props.alerts?.asof_date} />
      </aside>
    </div>
    <p className="text-center text-[11px] text-ink-3">{signalText(props.alerts?.disclaimer)}</p>
  </section>;
}
