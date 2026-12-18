import { describe, expect, it } from 'vitest';
import type { CatalystProposalItem, StockAnnouncementItem } from '../../types/c2c';
import { groupAnnouncementsByCode, pendingCatalystProposals } from '../intel';

const announcement = (code: string, art_code: string): StockAnnouncementItem => ({
  code, name: '测试', risk_level: 'neutral', badge: '🔵 中性重要', notice_date: '2026-12-18',
  title: art_code, url: 'https://example.com', art_code, state: 'L',
});

const proposal = (status: CatalystProposalItem['status'], id: string): CatalystProposalItem => ({
  id, title: id, sector: '算力产业链', layer: 'L2', due_date: '2026-12-20', window: '近期',
  source: 'test', url: 'https://example.com', rationale: 'test', status, created_at: '', reviewed_at: '',
});

describe('intel utilities', () => {
  it('groups announcement radar items by stock code', () => {
    const grouped = groupAnnouncementsByCode([announcement('000001', 'a'), announcement('000001', 'b'), announcement('000002', 'c')]);
    expect(grouped.get('000001')?.map((x) => x.art_code)).toEqual(['a', 'b']);
    expect(grouped.get('000002')).toHaveLength(1);
  });

  it('keeps only proposals awaiting human review', () => {
    expect(pendingCatalystProposals([proposal('pending_review', 'p'), proposal('approved', 'a'), proposal('rejected', 'r')]).map((x) => x.id)).toEqual(['p']);
  });
});
