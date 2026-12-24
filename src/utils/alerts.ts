import { fmtPrice, NA } from './format';
import type { AlertCandidateItem, AlertEntryPlan, AlertPoolType, AlertMarketGate } from '../types/c2c';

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
