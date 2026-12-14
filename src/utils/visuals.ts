import type { LiveEquityRow } from '../types/c2c';

export const METAL_NAMES = ['镓', '锗', '铟', '铪', '钽', '钨', '钼', '锡', '锑', '银', '钪', '钌'] as const;
export const METAL_VALUE_CHAIN = ['资源禀赋', '高纯提纯', '靶材·前驱体·衬底', '器件封装'] as const;

export function displayModuleTitle(sector: string, title: string): string {
  if (sector === '先进封装' && title.includes('A 股 HBM')) return '⑦ A 股先进封装产业链标的估值';
  if (sector === '国产AI芯片' && title.includes('中国 HBM 自给率')) return '④ 中国国产 AI 芯片自给率爬坡曲线';
  return title;
}

export function uniqueRowsWithMetric(rows: LiveEquityRow[], metric: keyof LiveEquityRow): LiveEquityRow[] {
  return [...new Map(rows.filter((row) => row[metric] != null).map((row) => [row.code, row])).values()];
}
