import type { CatalystStatusItem, CatalystStatusMap, CatalystStatusValue } from '../types/c2c';

export const CATALYST_STATUS_LABEL: Record<CatalystStatusValue, string> = {
  upcoming: '待发生', overdue_review: '待核销', ongoing: '持续跟踪', realized: '已兑现', missed: '已落空', delayed: '已延期',
};
export const CATALYST_OVERRIDE_KEY = 'c2c_catalyst_overrides_v3';

export function mergeCatalystStatuses(base: CatalystStatusMap | null, storage?: Storage | null): CatalystStatusMap | null {
  if (!base) return null;
  let overrides: Record<string, Partial<CatalystStatusItem>> = {};
  try {
    const raw = storage?.getItem(CATALYST_OVERRIDE_KEY);
    if (raw) overrides = JSON.parse(raw) as Record<string, Partial<CatalystStatusItem>>;
  } catch { overrides = {}; }
  return { ...base, items: Object.fromEntries(Object.entries(base.items).map(([id, item]) => [id, { ...item, ...(overrides[id] ?? {}) }])) };
}

export function diffDays(dueDate: string | null, asofDate: string): number | null {
  if (!dueDate) return null;
  const due = Date.parse(`${dueDate}T00:00:00Z`);
  const asof = Date.parse(`${asofDate}T00:00:00Z`);
  if (!Number.isFinite(due) || !Number.isFinite(asof)) return null;
  return Math.round((due - asof) / 86400000);
}

export function isDueSoon(item: CatalystStatusItem | undefined, asofDate: string): boolean {
  const days = diffDays(item?.due_date ?? null, asofDate);
  return item?.status === 'upcoming' && days != null && days >= 0 && days <= 14;
}

export function overdueCount(statuses: CatalystStatusMap | null): number {
  return statuses ? Object.values(statuses.items).filter((item) => item.status === 'overdue_review').length : 0;
}

export function saveCatalystOverride(id: string, status: CatalystStatusValue, storage?: Storage | null): void {
  try {
    const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!target) return;
    const current = JSON.parse(target.getItem(CATALYST_OVERRIDE_KEY) ?? '{}') as Record<string, unknown>;
    target.setItem(CATALYST_OVERRIDE_KEY, JSON.stringify({ ...current, [id]: { status, updated_at: new Date().toISOString().slice(0, 10) } }));
  } catch { /* localStorage may be disabled in private/offline contexts */ }
}
