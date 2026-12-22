import type { LiveEquityRow, SectorRegime } from '../types/c2c';
import { REGIME_META } from './screener';

function fmtSignedPct(val: number | null | undefined, digits = 1): string {
  if (val == null || Number.isNaN(val)) return '—';
  return `${val >= 0 ? '+' : ''}${val.toFixed(digits)}%`;
}

function median(nums: number[]): number | null {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** 基于当前快照成分股与赛道状态，实时生成 L2 赛道近期中文行情研判结论（方案 A）。 */
export function buildLiveSectorCommentary(
  sectorName: string,
  asofDate: string,
  rows: LiveEquityRow[],
  sectorRegime?: SectorRegime | null,
): string {
  if (!rows.length) {
    return `【${asofDate} 实时研判】${sectorName} 当前快照暂无可统计成分股。`;
  }
  const validChg = rows.map((r) => r.chg_pct).filter((v): v is number => v != null);
  const validYtd = rows.filter((r): r is LiveEquityRow & { ytd_pct: number } => r.ytd_pct != null);
  const validDd = rows.map((r) => r.dd_hi52_pct).filter((v): v is number => v != null);
  const validPe = rows.map((r) => r.pe_ttm).filter((v): v is number => v != null && v > 0 && v < 500);

  const avgChg = validChg.length ? validChg.reduce((a, b) => a + b, 0) / validChg.length : null;
  const sortedYtd = [...validYtd].sort((a, b) => b.ytd_pct - a.ytd_pct);
  const topYtd = sortedYtd[0];
  const botYtd = sortedYtd[sortedYtd.length - 1];
  const ddRange = validDd.length ? `${Math.min(...validDd).toFixed(1)}% ~ ${Math.max(...validDd).toFixed(1)}%` : '—';
  const medPe = median(validPe);

  const ytdPart = topYtd && botYtd && topYtd.code !== botYtd.code
    ? `年内（YTD）分化显著，${topYtd.name}（${fmtSignedPct(topYtd.ytd_pct)}）领跑，${botYtd.name}（${fmtSignedPct(botYtd.ytd_pct)}）相对承压`
    : topYtd
      ? `年内（YTD）代表标的 ${topYtd.name} 录得 ${fmtSignedPct(topYtd.ytd_pct)}`
      : '年内涨跌数据待补全';

  const pePart = medPe != null ? `中位 PE(TTM) 约 ${medPe.toFixed(1)}×` : '当前正盈利 PE 样本较少';
  const regimeCode = sectorRegime?.regime;
  const regimeMeta = regimeCode ? REGIME_META[regimeCode] : null;
  const regimePart = regimeCode && regimeMeta
    ? `赛道当前处于 ${regimeCode}（${regimeMeta.name}，建议：${regimeMeta.action}）`
    : '赛道状态随每日收盘更新';
  const crowdPart = sectorRegime?.crowd_pct != null
    ? `，近 250 日成交额拥挤度 ${sectorRegime.crowd_pct.toFixed(1)}%${sectorRegime.crowd_alert ? '（🔥 高拥挤警戒）' : ''}`
    : '';

  return `【${asofDate} 实时研判】${sectorName}共 ${rows.length} 只标的今日均涨跌 ${fmtSignedPct(avgChg)}；${ytdPart}。全组距 52 周高点回撤区间 ${ddRange}，${pePart}。${regimePart}${crowdPart}（[L] 实时前复权口径自动生成，仅供监测，不构成投资建议）。`;
}
