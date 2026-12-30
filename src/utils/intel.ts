import type { CatalystProposalItem, StockAnnouncementItem } from '../types/c2c';

/** 按股票代码聚合公告，保留源数据顺序，便于行内徽标与雷达清单复用。 */
export function groupAnnouncementsByCode(items: StockAnnouncementItem[]): Map<string, StockAnnouncementItem[]> {
  const grouped = new Map<string, StockAnnouncementItem[]>();
  items.forEach((item) => grouped.set(item.code, [...(grouped.get(item.code) ?? []), item]));
  return grouped;
}

export function pendingCatalystProposals(items: CatalystProposalItem[]): CatalystProposalItem[] {
  return items.filter((item) => item.status === 'pending_review');
}

export function autoHandledCatalystProposals(items: CatalystProposalItem[]): CatalystProposalItem[] {
  return items.filter((item) => item.status === 'rejected' && item.auto_handled === true);
}
