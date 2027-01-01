import { fmtPrice, isNum, NA, stripUiEmoji } from './format';
import { pendingCatalystProposals } from './intel';
import { computeAccountDrawdown, type AccountProfile } from './personalAccount';
import type { AlertsLatestData, IntelLatestData, CatalystProposalsData, AlertCandidateItem, AlertEntryPlan, AlertPoolType, AlertMarketGate } from '../types/c2c';

export function alertPoolLabel(pool: AlertPoolType | string): string {
  return ({ trend_pullback: '主升回踩买点', breakout: '右侧拐点启动', bottoming: '深跌筑底潜伏', catalyst: '催化共振窗口' } as Record<string, string>)[pool] ?? '—';
}

export function engineLabel(engine?: string): string {
  return ({ overseas: '出海链', domestic: '国产链', resource: '资源盾', app: 'AI应用', physical_ai: '物理AI' } as Record<string, string>)[engine ?? ''] ?? '—';
}

export function alertGateTone(mode: AlertMarketGate['mode']): string {
  if (mode === 'defensive') return 'border-down/50 bg-down/10 text-down';
  if (mode === 'cautious') return 'border-amber/60 bg-amber/10 text-amber';
  return 'border-accent/50 bg-accent/10 text-accent';
}

export function alertEventSummary(event: 'new_alert' | 'invalidated', name: string, pool: AlertPoolType): string {
  return `${event === 'new_alert' ? '新入池' : '失效移出'} · ${name} · ${alertPoolLabel(pool)}`;
}

// Python round 对恰好居中的值取偶。乘 2 的幂判断中点，避免十进制缩放引入假中点。
function roundEntry(value: number, digits = 2): number {
  if ((value * 2 ** digits) % 1 === 0.5) {
    const scale = 10 ** digits;
    const lower = Math.floor(value * scale);
    return (lower + lower % 2) / scale;
  }
  return Number(value.toFixed(digits));
}

// 旧快照缺少 entry_plan 时与 pipeline/screen_alerts.py 的 build_entry_plan 保持一致。
export function resolveEntryPlan(item: AlertCandidateItem, isIntraday = false): AlertEntryPlan | null {
  if (item.entry_plan) return item.entry_plan;
  const ref = Number(item.last);
  if (!Number.isFinite(ref) || ref <= 0) return null;
  const atr = Number(item.atr14_pct);
  const band = Number.isFinite(atr) && atr > 0 ? roundEntry(Math.min(0.5 * atr, 3)) : 2.5;
  const reference = roundEntry(ref);
  const rawLow = ref * (1 - band / 100);
  const stop = Number(item.stop_price);
  let low = rawLow;
  let abort = null;
  if (Number.isFinite(stop) && stop > 0) {
    const floor = stop * 1.005;
    low = floor <= ref ? Math.max(floor, rawLow) : Math.min(ref, Math.max(stop, rawLow));
    abort = roundEntry(stop);
  }
  const discipline = abort == null ? '' : `低开破止损(${fmtPrice(abort)})放弃 · `;
  return {
    execution_stage: isIntraday ? 'intraday_preview' : 'confirmed_close',
    action_window: isIntraday ? '盘中预览（未落账）· 待 16:50 收盘确认后，于下一交易日开盘执行' : '下一交易日开盘（09:25 竞价 / 09:30 开盘）',
    action_window_short: isIntraday ? '盘中预览·待收盘确认后次日开盘' : '下一交易日开盘(09:25–09:30)',
    reference_price: reference,
    price_low: Math.min(roundEntry(low), reference),
    price_high: Math.max(roundEntry(ref * (1 + band / 100)), reference),
    band_pct: band,
    abort_below: abort,
    no_chase_above_pct: band,
    discipline_note: `${discipline}高开超+${roundEntry(band, 1).toFixed(1)}%不追高`,
  };
}

export function formatEntryRange(plan: AlertEntryPlan | null): string {
  return plan ? `${fmtPrice(plan.price_low)}–${fmtPrice(plan.price_high)}` : NA;
}

interface TodayHeadline {
  level: 'danger' | 'action' | 'warn' | 'idle';
  headline: string;
  detail: string;
}

export function buildTodayHeadline(
  alerts: AlertsLatestData | null,
  intelLatest: IntelLatestData | null,
  catalystProposals: CatalystProposalsData | null,
  accountProfile?: AccountProfile | null,
): TodayHeadline {
  if (!alerts) return { level: 'idle', headline: '信号数据暂不可用', detail: '暂无法判断今日动作' };
  const { pending_exits: exits = [], new_alerts: signals, tracking_watchlist: holdings, invalidated_today: closed } = alerts;
  const risk = intelLatest?.stock_announcements.filter(a => a.risk_level === 'risk').length;
  const pending = catalystProposals && pendingCatalystProposals(catalystProposals.proposals).length;
  const events = `风险公告 ${risk ?? NA} · 待审催化 ${pending ?? NA}`;
  const detail = alerts.is_intraday ? '盘中预览 · 待收盘确认 · ' + events : events;
  if (exits.length) {
    const names = exits.map(x => stripUiEmoji(x.name) || x.code).join('、');
    return { level: 'danger', headline: `下一交易日开盘拟退出 ${exits.length} 只（${names}）`, detail };
  }
  const dd = computeAccountDrawdown(accountProfile);
  if (dd?.triggered) {
    return {
      level: 'danger',
      headline: `触发账户回撤熔断（距高点 ${dd.drawdownPct.toFixed(1)}% ≤ -20%）· 暂停新开仓并复盘`,
      detail,
    };
  }
  if (signals.length) {
    return { level: 'action', headline: `今日新增买点信号 ${signals.length} 只（下一交易日 09:25–09:30 开盘观察）`, detail };
  }

  let nearest: { name: string; stop: number; cushion: number } | undefined;
  for (const holding of holdings) {
    const current = holding.current_price;
    const stop = holding.invalidation_spec?.primary_stop_price;
    if (!isNum(current) || current <= 0 || !isNum(stop) || stop <= 0) continue;
    const cushion = (current - stop) / current * 100;
    if (!nearest || cushion < nearest.cushion) {
      nearest = { name: stripUiEmoji(holding.name) || holding.code, stop, cushion };
    }
  }
  if (nearest && nearest.cushion < 3) {
    return {
      level: 'warn',
      headline: `持仓临近止损位（${nearest.name} · 安全垫 ${nearest.cushion.toFixed(1)}%）· 收盘跌破 ¥${fmtPrice(nearest.stop)} 下一交易日开盘卖出`,
      detail,
    };
  }
  const settlement = closed.length ? ` · 今日已失效结算 ${closed.length} 只` : '';
  const stopLabel = nearest ? `（最近止损位 ¥${fmtPrice(nearest.stop)}）` : '';
  return {
    level: 'idle', headline: '今日无需新开仓' + settlement,
    detail: `在轨持有 ${holdings.length} 只${stopLabel} · ${detail}`,
  };
}
