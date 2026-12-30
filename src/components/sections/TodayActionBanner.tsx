import { Settings2, Zap } from 'lucide-react';
import { useState } from 'react';
import type { AlertsLatestData, CatalystProposalsData, CatalystStatusMap, IntelLatestData } from '../../types/c2c';
import { formatEntryRange, resolveEntryPlan } from '../../utils/alerts';
import { overdueCount } from '../../utils/catalyst';
import { fmtPct, fmtPrice, NA, stripUiEmoji } from '../../utils/format';
import { pendingCatalystProposals } from '../../utils/intel';
import { boardLabels, boards, sizeSignalForAccount, type AccountProfile } from '../../utils/personalAccount';

interface Props {
  alerts: AlertsLatestData | null;
  intelLatest: IntelLatestData | null;
  catalystProposals: CatalystProposalsData | null;
  catalystStatus: CatalystStatusMap | null;
  accountProfile: AccountProfile;
  onChange: (profile: AccountProfile) => boolean;
  onReview: () => void;
}

const percent = (ratio?: number) => ratio == null ? NA : fmtPct(ratio * 100, 1, false);
const field = 'ml-1 w-20 rounded border border-line bg-surface px-2 py-1 text-ink';

export function TodayActionBanner({ alerts, intelLatest, catalystProposals, catalystStatus, accountProfile: profile, onChange, onReview }: Props) {
  const enabled = boards.filter(b => profile.enabledBoards[b]).map(b => boardLabels[b]);
  const gate = alerts?.market_gate;
  const tracking = alerts?.tracking_watchlist ?? [];
  const exits = alerts?.pending_exits?.length ?? 0;
  const signals = (alerts?.new_alerts ?? []).map(item => ({ item, ...sizeSignalForAccount(item, profile) }));
  const buys = signals.filter(s => s.status === 'buyable');
  const denied = signals.filter(s => s.status === 'no_permission').length;
  const card = 'min-w-0 rounded bg-surface-2 px-3 py-2 leading-5 text-ink-2';
  return <section id="today-action" className="card card-elevated mb-4 p-3 text-[11px]">
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <h2 className="text-[13px] font-semibold"><Zap size={15} strokeWidth={1.75} aria-hidden className="mr-1 inline-block align-text-bottom" />今日行动摘要（个人决策速览）</h2>
      <span className="rounded-full bg-surface-2 px-2 py-1">{profile.capitalYuan / 10000}万 · 单笔≤{profile.riskPerTradePct}% · {enabled.join('/') || '未开通板块'}</span>
      <span className="text-ink-3">{alerts?.asof_date}</span>
      <AccountSettings profile={profile} onChange={onChange} />
    </div>
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
      <div className={card}>
        <h3 className="font-semibold text-ink">市场闸门与仓位上限</h3>
        <p className="font-semibold text-accent">{stripUiEmoji(gate?.label) || NA} · 上限 <span className="num kpi-hero">{percent(gate?.gross_cap)}</span></p>
        <p>赛道 S0 {percent(gate?.s0_ratio)} · 个股 S0 {percent(gate?.stock_s0_ratio)}</p>
      </div>
      <div className={card}>
        <h3 className="font-semibold text-ink">持仓与明日触发价 · 跟踪池 {alerts ? tracking.length : NA} 只</h3>
        {exits > 0 && <strong className="rounded bg-orange-500/15 px-1 text-orange-600 dark:text-orange-400">明日开盘拟退出 {exits} 只</strong>}
        <p>主止损位 · {tracking.slice(0, 3).map(t => t.name + ' ' + fmtPrice(t.invalidation_spec?.primary_stop_price)).join('、') || NA}</p>
      </div>
      <div className={card}>
        <h3 className="font-semibold text-ink">可买新信号与股数</h3>
        <p className="font-semibold text-accent">{!alerts ? '信号暂不可用' : buys.length ? '可买 ' + buys.length + ' 只' : '今日无可执行动作（观望即策略）'}</p>
        {buys.length > 0 && <>
          <p className="font-semibold">{alerts?.is_intraday ? '盘中预览 · 待收盘确认后次日开盘' : '下一交易日开盘（09:25–09:30）'}</p>
          {buys.map(({ item, shares, estWorstLossYuan }) => {
            const plan = resolveEntryPlan(item, alerts?.is_intraday);
            return <p key={item.code}>{item.name} {shares} 股{plan && ` · 区间 ${formatEntryRange(plan)}`} · 最坏估算亏 ¥{fmtPrice(estWorstLossYuan)}</p>;
          })}
        </>}
        {alerts && <p className="text-[10px] text-ink-3">权限拦截 {denied} 只 · 预算不足 {signals.length - buys.length - denied} 只</p>}
      </div>
      <div className={card}>
        <h3 className="font-semibold text-ink">待核对事件与排雷</h3>
        <p>风险公告 {intelLatest?.stock_announcements.filter(a => a.risk_level === 'risk').length ?? NA} · 待审核 {catalystProposals ? pendingCatalystProposals(catalystProposals.proposals).length : NA} · 逾期未核 {catalystStatus ? overdueCount(catalystStatus) : NA}</p>
        <button type="button" className="font-semibold text-accent" onClick={onReview}>去处理 ↓</button>
      </div>
    </div>
  </section>;
}

export function AccountSettings({ profile, onChange }: { profile: AccountProfile; onChange: Props['onChange'] }) {
  const [open, setOpen] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const update = (patch: Partial<AccountProfile>) => setUnsaved(!onChange({ ...profile, ...patch }));
  return <>
      <button type="button" aria-expanded={open} title="个人账户设置（仅存本机）" className="ml-auto text-accent" onClick={() => setOpen(!open)}><Settings2 size={15} strokeWidth={1.75} aria-hidden className="mr-1 inline-block align-text-bottom" />设置<span className="sr-only">个人账户（仅存本机）</span>{open ? ' ▴' : ' ▾'}</button>
    {unsaved && <p className="text-amber">浏览器存储不可用，账户修改仅在本次页面有效。</p>}
    {open && <div className="my-2 flex w-full flex-wrap items-center gap-3 border-t border-line pt-2">
      <label>总资金（万元）<input type="number" min="0" step="any" required className={field} defaultValue={profile.capitalYuan / 10000}
        onChange={({ target }) => { if (target.validity.valid && Number.isFinite(target.valueAsNumber * 1e6)) update({ capitalYuan: Math.round(target.valueAsNumber * 1e6) / 100 }); }}
        onBlur={({ target }) => { target.value = String(profile.capitalYuan / 10000); }} /></label>
      <label>单笔最大亏损（%）<input type="number" min="0" max="100" step="any" required className={field} defaultValue={profile.riskPerTradePct}
        onChange={({ target }) => { if (target.validity.valid) update({ riskPerTradePct: target.valueAsNumber }); }}
        onBlur={({ target }) => { target.value = String(profile.riskPerTradePct); }} /></label>
      <label>历史最高资产（万元，选填）<input type="number" min="0" step="any" placeholder="用于 20% 熔断" className={field} defaultValue={profile.peakCapitalYuan ? profile.peakCapitalYuan / 10000 : ''}
        onChange={({ target }) => {
          if (!target.value.trim()) { update({ peakCapitalYuan: null }); return; }
          if (target.validity.valid && Number.isFinite(target.valueAsNumber * 1e6) && target.valueAsNumber > 0) {
            update({ peakCapitalYuan: Math.round(target.valueAsNumber * 1e6) / 100 });
          }
        }} /></label>
      {boards.map(b => <label key={b} className="flex items-center gap-1"><input type="checkbox" checked={profile.enabledBoards[b]}
        onChange={e => update({ enabledBoards: { ...profile.enabledBoards, [b]: e.target.checked } })} />{boardLabels[b]}</label>)}
      <span className="text-ink-3">设置仅保存在本机浏览器，不写入共享文件。请按实际权限勾选（创业板 10 万 / 24 月，科创板 50 万 / 24 月）。</span>
    </div>}
  </>;
}
