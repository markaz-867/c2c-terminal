import { describe, expect, it } from 'vitest';
import type { CatalystProposalItem, StockAnnouncementItem } from '../../types/c2c';
import { autoHandledCatalystProposals, groupAnnouncementsByCode, pendingCatalystProposals } from '../intel';

const announcement = (code: string, art_code: string): StockAnnouncementItem => ({
  code, name: '测试', risk_level: 'neutral', badge: '🔵 中性重要', notice_date: '2026-12-18',
  title: art_code, url: 'https://example.com', art_code, state: 'L',
});

const proposal = (status: CatalystProposalItem['status'], id: string, extra?: Partial<CatalystProposalItem>): CatalystProposalItem => ({
  id, title: id, sector: '算力产业链', layer: 'L2', due_date: '2026-12-20', window: '近期',
  source: 'test', url: 'https://example.com', rationale: 'test', status, created_at: '', reviewed_at: '',
  ...extra,
});

describe('intel utilities', () => {
  it('groups announcement radar items by stock code', () => {
    const grouped = groupAnnouncementsByCode([announcement('000001', 'a'), announcement('000001', 'b'), announcement('000002', 'c')]);
    expect(grouped.get('000001')?.map((x) => x.art_code)).toEqual(['a', 'b']);
    expect(grouped.get('000002')).toHaveLength(1);
  });

  it('keeps only proposals awaiting human review and tracks auto-handled items', () => {
    const items = [
      proposal('pending_review', 'p', { event_date: '2027-03-12', needs_user_review: true }),
      proposal('approved', 'a'),
      proposal('rejected', 'r'),
      proposal('rejected', 'auto', { auto_handled: true, auto_reason: '无精确单日' }),
    ];
    expect(pendingCatalystProposals(items).map((x) => x.id)).toEqual(['p']);
    expect(autoHandledCatalystProposals(items).map((x) => x.id)).toEqual(['auto']);
  });
});
