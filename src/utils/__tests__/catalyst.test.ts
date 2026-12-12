import { describe, expect, it } from 'vitest';
import type { CatalystStatusMap } from '../../types/c2c';
import { diffDays, isDueSoon, mergeCatalystStatuses, overdueCount, saveCatalystOverride } from '../catalyst';

const base: CatalystStatusMap = { _meta: { asof_date: '2026-12-12', note: '' }, items: {
  a: { status: 'upcoming', due_date: '2026-12-20', updated_at: '2026-12-12', note: '' },
  b: { status: 'overdue_review', due_date: '2026-10-01', updated_at: '2026-12-12', note: '' },
  c: { status: 'ongoing', due_date: null, updated_at: '2026-12-12', note: '' },
} };

describe('catalyst status utilities', () => {
  it('merges local overrides over the base JSON', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) } as unknown as Storage;
    saveCatalystOverride('a', 'realized', storage);
    expect(mergeCatalystStatuses(base, storage)?.items.a.status).toBe('realized');
  });
  it('identifies only upcoming due dates within the next 14 days', () => {
    expect(diffDays('2026-12-20', '2026-12-12')).toBe(8);
    expect(isDueSoon(base.items.a, '2026-12-12')).toBe(true);
    expect(isDueSoon(base.items.b, '2026-12-12')).toBe(false);
  });
  it('counts overdue review items and handles null dates', () => {
    expect(overdueCount(base)).toBe(1);
    expect(diffDays(null, '2026-12-12')).toBeNull();
    expect(isDueSoon(base.items.c, '2026-12-12')).toBe(false);
  });
});
