import type { AlertPoolType, AlertMarketGate } from '../types/c2c';

export function alertPoolLabel(pool: AlertPoolType): string {
  return { breakout: '右侧拐点启动', bottoming: '深跌筑底潜伏', catalyst: '催化共振窗口' }[pool];
}

export function alertGateTone(mode: AlertMarketGate['mode']): string {
  if (mode === 'defensive') return 'border-down/50 bg-down/10 text-down';
  if (mode === 'cautious') return 'border-amber/60 bg-amber/10 text-amber';
  return 'border-accent/50 bg-accent/10 text-accent';
}

export function alertEventSummary(event: 'new_alert' | 'invalidated', name: string, pool: AlertPoolType): string {
  return `${event === 'new_alert' ? '新入池' : '失效移出'} · ${name} · ${alertPoolLabel(pool)}`;
}
