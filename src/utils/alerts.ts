import type { AlertPoolType, AlertMarketGate } from '../types/c2c';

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
